// Boots the planner: loads game data, keeps state in the URL hash and re-renders on change.

import { loadGameData } from "./data.js";
import { buildPlan } from "./plan.js";
import { readHash, writeHash } from "./state.js";
import { renderApp, suggestionsHtml } from "./view.js";
import { matchItems } from "./search.js";
import { mountLayout } from "./layout.js";
import { PRESETS, presetSource } from "./presets.js";
import { escapeHtml } from "./format.js";

const root = document.getElementById("app");
let data;
let state = readHash(location.hash);

let animTimer;
let layoutHandle = null;
let lastView = null;

// anim (optional): the plan just changed, so play the entry animation once.
function render(anim = null) {
  let plan = null;
  let error = null;
  try {
    plan = buildPlan(data, state);
  } catch (e) {
    error = e.message;
  }
  if (!anim) {
    // Any other redraw (a rate, a tick, a setting) must not replay the animation.
    clearTimeout(animTimer);
    root.classList.remove("enter");
  }
  layoutHandle = null;
  try {
    root.innerHTML = renderApp(data, state, plan, error, anim);
    if (plan?.layoutModel) {
      // Fit the diagram when it first appears or the plan itself changed.
      const refit = Boolean(anim) || lastView !== "layout";
      layoutHandle = mountLayout(root.querySelector(".layout-view"), plan.layoutModel, state.unit, saveCardPosition, refit);
    }
  } catch (e) {
    // Say what broke rather than leave the page blank or stuck.
    console.error(e);
    root.innerHTML = `<div class="notice error">Something went wrong drawing this plan: ${escapeHtml(e.message)}. Try reloading the page (Ctrl+F5).</div>`;
  }
  lastView = state.view;
  if (anim) {
    root.classList.remove("enter");
    void root.offsetWidth; // restart the animation if it's still running
    root.classList.add("enter");
    clearTimeout(animTimer);
    animTimer = setTimeout(() => root.classList.remove("enter"), 1500);
  }
}

// A card dropped in the Layout view: remember it in the share link without redrawing.
function saveCardPosition(id, pos) {
  state.layout.set(id, pos);
  history.replaceState(null, "", writeHash(state));
}

function update(change, anim = null) {
  change(state);
  history.replaceState(null, "", writeHash(state) || location.pathname);
  render(anim);
}

const toPerMinute = (value) => (state.unit === "sec" ? value * 60 : value);


const clickActions = {
  unit: (el) => update((s) => (s.unit = el.dataset.value)),
  view: (el) => update((s) => (s.view = el.dataset.value)),
  tier: (el) => update((s) => (s.progress.tier = el.dataset.value)),
  "remove-goal": (el) => update((s) => s.goals.splice(Number(el.dataset.index), 1), {}),
  "use-full": (el) =>
    update((s) => {
      const goal = s.goals.find((g) => g.item === el.dataset.item);
      if (goal) goal.perMinute = Math.round(Number(el.dataset.rate) * 1000) / 1000;
    }),
  preset: (el) => {
    const preset = PRESETS[Number(el.dataset.index)];
    if (!preset) return;
    update((s) => {
      s.goals = preset.goals.map(([item, perMinute]) => ({ item, perMinute }));
      if (preset.tier) s.progress.tier = preset.tier;
      s.built.clear(); // a new plan starts with nothing built
    }, {});
  },
  "copy-preset": async (el) => {
    await navigator.clipboard.writeText(presetSource(data, state));
    el.textContent = "Copied: paste it into js/presets.js";
    setTimeout(() => (el.textContent = "Copy goals as a preset"), 2500);
  },
  "pick-item": (el) => addGoal(el.dataset.item),
  "layout-fit": () => layoutHandle?.fit(),
  "layout-reset": () => update((s) => s.layout.clear(), {}),
  "copy-link": async (el) => {
    await navigator.clipboard.writeText(location.href);
    el.textContent = "Link copied";
    setTimeout(() => (el.textContent = "Copy share link"), 1500);
  },
};

const changeActions = {
  "goal-rate": (el) => update((s) => (s.goals[Number(el.dataset.index)].perMinute = toPerMinute(Number(el.value) || 0))),
  "advanced-steel": (el) => update((s) => (s.progress.advancedSteel = el.checked)),
  machine: (el) => update((s) => (s.machinePrefs[el.dataset.category] = el.value)),
  belt: (el) => update((s) => (s.belt = el.value)),
  sushi: (el) => update((s) => (s.sushi = el.checked)),
  miner: (el) => update((s) => (s.miner = el.value)),
  recipe: (el) => update((s) => (s.recipeOverrides[el.dataset.item] = el.value)),
  built: (el) =>
    update((s) => {
      if (el.checked) s.built.add(el.dataset.recipe);
      else s.built.delete(el.dataset.recipe);
    }),
};

// Adds a goal at 10/min, then puts the cursor back in the search box for the next one.
function addGoal(itemKey) {
  suggest.items = [];
  update((s) => {
    if (!s.goals.some((g) => g.item === itemKey)) s.goals.push({ item: itemKey, perMinute: 10 });
  }, { newGoal: itemKey });
  document.getElementById("add-goal")?.focus();
}

// The suggestion list under the search box. It is painted on its own, so typing
// never re-renders the page (which would lose the cursor).
const suggest = { items: [], active: 0 };

function paintSuggestions() {
  const input = document.getElementById("add-goal");
  const list = document.getElementById("suggest");
  if (!input || !list) return;
  const open = suggest.items.length > 0;
  list.hidden = !open;
  input.setAttribute("aria-expanded", String(open));
  list.innerHTML = open ? suggestionsHtml(data, suggest.items, suggest.active) : "";
  if (open) {
    input.setAttribute("aria-activedescendant", `suggest-${suggest.active}`);
    document.getElementById(`suggest-${suggest.active}`)?.scrollIntoView({ block: "nearest" });
  } else input.removeAttribute("aria-activedescendant");
}

function closeSuggestions() {
  suggest.items = [];
  paintSuggestions();
}

const inputActions = {
  "add-goal": (el) => {
    suggest.items = matchItems(data, el.value);
    suggest.active = 0;
    paintSuggestions();
  },
};

// Arrow keys move through the suggestions, Enter adds the highlighted one, Escape closes.
function onSearchKey(event) {
  if (event.target.id !== "add-goal") return;
  const n = suggest.items.length;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    if (!n) return;
    event.preventDefault();
    suggest.active = (suggest.active + (event.key === "ArrowDown" ? 1 : n - 1)) % n;
    paintSuggestions();
  } else if (event.key === "Enter" && n) {
    event.preventDefault();
    addGoal(suggest.items[suggest.active].key);
  } else if (event.key === "Escape") {
    closeSuggestions();
  }
}

function dispatch(actions) {
  return (event) => {
    const el = event.target.closest("[data-action]");
    const action = el && actions[el.dataset.action];
    if (action) action(el, event);
  };
}

async function start() {
  try {
    data = await loadGameData();
  } catch (e) {
    root.innerHTML = `<div class="notice error">${e.message}. Serve this folder over HTTP (see README), not from a file:// address.</div>`;
    return;
  }
  document.addEventListener("click", dispatch(clickActions));
  // A click anywhere outside the search box closes its suggestions.
  document.addEventListener("click", (e) => {
    if (suggest.items.length && !e.target.closest(".search")) closeSuggestions();
  });
  document.addEventListener("keydown", onSearchKey);
  document.addEventListener("change", dispatch(changeActions));
  document.addEventListener("input", dispatch(inputActions));
  window.addEventListener("hashchange", () => {
    state = readHash(location.hash);
    render();
  });
  render();
}

start();
