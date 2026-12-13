// Boots the planner: loads game data, keeps state in the URL hash and re-renders on change.

import { loadGameData } from "./data.js";
import { buildPlan } from "./plan.js";
import { readHash, writeHash } from "./state.js";
import { renderApp } from "./view.js";
import { PRESETS, presetSource } from "./presets.js";

const root = document.getElementById("app");
let data;
let state = readHash(location.hash);

function render() {
  let plan = null;
  let error = null;
  try {
    plan = buildPlan(data, state);
  } catch (e) {
    error = e.message;
  }
  root.innerHTML = renderApp(data, state, plan, error);
}

function update(change) {
  change(state);
  history.replaceState(null, "", writeHash(state) || location.pathname);
  render();
}

const toPerMinute = (value) => (state.unit === "sec" ? value * 60 : value);

function findItemByName(name) {
  const wanted = name.trim().toLowerCase();
  for (const item of data.items.values()) {
    if (!item.hidden && item.name.toLowerCase() === wanted) return item;
  }
  return null;
}

const clickActions = {
  unit: (el) => update((s) => (s.unit = el.dataset.value)),
  view: (el) => update((s) => (s.view = el.dataset.value)),
  tier: (el) => update((s) => (s.progress.tier = el.dataset.value)),
  "remove-goal": (el) => update((s) => s.goals.splice(Number(el.dataset.index), 1)),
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
    });
  },
  "copy-preset": async (el) => {
    await navigator.clipboard.writeText(presetSource(data, state));
    el.textContent = "Copied: paste it into js/presets.js";
    setTimeout(() => (el.textContent = "Copy goals as a preset"), 2500);
  },
  "copy-link": async (el) => {
    await navigator.clipboard.writeText(location.href);
    el.textContent = "Link copied";
    setTimeout(() => (el.textContent = "Copy share link"), 1500);
  },
};

const changeActions = {
  "goal-rate": (el) => update((s) => (s.goals[Number(el.dataset.index)].perMinute = toPerMinute(Number(el.value) || 0))),
  "add-goal": (el) => addGoalFromSearch(el),
  "advanced-steel": (el) => update((s) => (s.progress.advancedSteel = el.checked)),
  machine: (el) => update((s) => (s.machinePrefs[el.dataset.category] = el.value)),
  belt: (el) => update((s) => (s.belt = el.value)),
  miner: (el) => update((s) => (s.miner = el.value)),
  recipe: (el) => update((s) => (s.recipeOverrides[el.dataset.item] = el.value)),
  built: (el) =>
    update((s) => {
      if (el.checked) s.built.add(el.dataset.recipe);
      else s.built.delete(el.dataset.recipe);
    }),
};

// Adds the item named in the search box, then puts the cursor back for the next one.
function addGoalFromSearch(el) {
  const item = findItemByName(el.value);
  if (!item) return;
  update((s) => {
    if (!s.goals.some((g) => g.item === item.key)) s.goals.push({ item: item.key, perMinute: 10 });
  });
  document.getElementById("add-goal")?.focus();
}

// Picking a suggestion from the list adds it at once. Typing doesn't, so typing
// "Concrete" on the way to "Concrete Slab" won't add Concrete; Enter still adds
// a typed name (the change action). Browsers report a pick as an input event with
// inputType "insertReplacementText" (Chromium) or no inputType (Firefox).
const inputActions = {
  "add-goal": (el, event) => {
    if (!event.inputType || event.inputType === "insertReplacementText") addGoalFromSearch(el);
  },
};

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
  document.addEventListener("change", dispatch(changeActions));
  document.addEventListener("input", dispatch(inputActions));
  window.addEventListener("hashchange", () => {
    state = readHash(location.hash);
    render();
  });
  render();
}

start();
