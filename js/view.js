// Builds the page's HTML from the state and the plan. Interaction is wired in main.js
// through data-action attributes.

import { rate, power, percent, amount, escapeHtml as h } from "./format.js";
import { GAME_VERSION } from "./data.js";
import { BUSY_WARNING } from "./plan.js";
import { minerOptions } from "./rules.js";
import { PRESETS } from "./presets.js";
import { computeLayout, layoutSvg } from "./layout.js";

const ICON = 32; // shown size; the sheet's cells are 64 px

export function icon(data, itemKey) {
  const item = data.items.get(itemKey);
  if (!item) return `<span class="icon"></span>`;
  const [col, row] = item.icon;
  const { width, height, hash } = data.sprites;
  const style = `background-image:url(images/sprite-sheet-${hash}.png);background-size:${width / 2}px ${height / 2}px;background-position:-${col * ICON}px -${row * ICON}px`;
  return `<span class="icon" style="${style}" aria-hidden="true"></span>`;
}

const itemName = (data, key) => h(data.items.get(key)?.name ?? key);
const per = (unit) => (unit === "sec" ? "/sec" : "/min");
const isFluid = (data, key) => data.items.get(key)?.isFluid ?? false;
// A rate with its unit: fluids are in litres ("1,800 L"), items are a plain count.
const qty = (data, key, perMinute, unit) => rate(perMinute, unit) + (isFluid(data, key) ? " L" : "");
// The unit after a rate input: "L/min" for fluids, "/min" for items.
const perFor = (data, key, unit) => (isFluid(data, key) ? "L" : "") + per(unit);

// anim: set when the plan just changed, so the page plays its entry animation;
// anim.newGoal is the item just added, whose chip pops in.
export function renderApp(data, state, plan, error, anim = null) {
  return `
  ${header(state)}
  ${presetBar(state)}
  ${goalBar(data, state, anim?.newGoal)}
  <div class="layout${state.view === "layout" ? " wide" : ""}">
    ${sidebar(data, state, plan)}
    <main class="main">
      ${toolbar(data, state, plan)}
      ${error ? `<div class="notice error">${h(error)}</div>` : ""}
      ${!plan || plan.steps.length === 0 ? emptyState() : views[state.view](data, state, plan)}
    </main>
    ${summary(data, state, plan)}
  </div>`;
}

function header(state) {
  return `
  <header class="topbar">
    <div class="brand">
      <svg aria-hidden="true" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 21V10l5 3V10l5 3V6l8 5v10z"/></svg>
      <span>Madman's Foundry Calculator</span>
    </div>
    <span class="pill mono">Game ${GAME_VERSION}</span>
    <span class="grow"></span>
    <span class="label">Rates per</span>
    <div class="segmented">
      ${["min", "sec"].map((u) => `<button data-action="unit" data-value="${u}" aria-pressed="${state.unit === u}">${u === "min" ? "minute" : "second"}</button>`).join("")}
    </div>
    <button class="button" data-action="copy-link">Copy share link</button>
    <a class="button sponsor" href="https://github.com/sponsors/MadMerlyn" target="_blank" rel="noopener" title="Free to use. Donations are welcome but never needed.">♥ Sponsor</a>
  </header>`;
}

// True when the current goals are exactly this preset's.
export function isPresetActive(preset, state) {
  return (
    preset.goals.length === state.goals.length &&
    preset.goals.every(([item, rate], n) => state.goals[n].item === item && state.goals[n].perMinute === rate) &&
    (!preset.tier || preset.tier === state.progress.tier)
  );
}

function presetBar(state) {
  const buttons = PRESETS.map(
    (p, n) => `<button class="preset" data-action="preset" data-index="${n}" aria-pressed="${isPresetActive(p, state)}">${h(p.name)}${p.note ? ` <span class="muted">${h(p.note)}</span>` : ""}</button>`,
  ).join("");
  return `
  <section class="presetbar" aria-label="Common plans">
    <span class="label">Common plans</span>
    ${buttons}
    <span class="grow"></span>
    ${state.goals.length ? `<button class="link small" data-action="copy-preset">Copy goals as a preset</button>` : ""}
  </section>`;
}

function goalBar(data, state, newGoal) {
  const chips = state.goals
    .map(
      (g, n) => `
    <div class="goal${g.item === newGoal ? " new" : ""}">
      ${icon(data, g.item)}
      <span class="goal-name">${itemName(data, g.item)}</span>
      <label class="sr-only" for="goal-${n}">Rate for ${itemName(data, g.item)}</label>
      <input id="goal-${n}" class="mono" type="number" min="0" step="any" value="${amount(state.unit === "sec" ? g.perMinute / 60 : g.perMinute)}" data-action="goal-rate" data-index="${n}">
      <span class="muted">${perFor(data, g.item, state.unit)}</span>
      <button class="icon-button" aria-label="Remove ${itemName(data, g.item)}" data-action="remove-goal" data-index="${n}">×</button>
    </div>`,
    )
    .join("");
  return `
  <section class="goalbar">
    <h2>I want to make</h2>
    ${chips}
    <div class="search">
      <label class="add-goal">
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>
        <span class="sr-only">Add an item</span>
        <input id="add-goal" role="combobox" aria-expanded="false" aria-controls="suggest" aria-autocomplete="list"
          placeholder="Add an item…" autocomplete="off" spellcheck="false" data-action="add-goal">
      </label>
      <ul id="suggest" class="suggest" role="listbox" aria-label="Matching items" hidden></ul>
    </div>
  </section>`;
}

// The list under the "Add an item" box; "active" is the row the arrow keys are on.
export function suggestionsHtml(data, items, active) {
  return items
    .map(
      (item, n) => `<li id="suggest-${n}" role="option" aria-selected="${n === active}" data-action="pick-item" data-item="${h(item.key)}">
        ${icon(data, item.key)}<span>${h(item.name)}</span>${item.isFluid ? `<span class="muted small">fluid</span>` : ""}</li>`,
    )
    .join("");
}

function sidebar(data, state, plan) {
  const tier = state.progress.tier;
  const steelLocked = tier !== "T2";
  const categories = new Map();
  for (const s of plan?.steps ?? []) {
    if (s.machineChoices.length > 1) categories.set(s.recipe.categories[0], s);
  }
  const machineRows = [...categories]
    .map(([cat, s]) => {
      const opts = s.machineChoices
        .map((m) => `<option value="${h(m.key)}" ${m.key === s.machine.key ? "selected" : ""}>${h(m.name)}</option>`)
        .join("");
      return `<label class="row"><span>${h(prettyCategory(cat))}</span><select data-action="machine" data-category="${h(cat)}">${opts}</select></label>`;
    })
    .join("");
  const minerOpts = minerOptions(data, "ore")
    .map((m) => `<option value="${h(m.key)}" ${m.key === plan?.miner?.key ? "selected" : ""}>${h(m.name)} (${m.perMinute}/min)</option>`)
    .join("");
  const beltOpts = data.belts
    .map((b) => `<option value="${b.key}" ${b.key === plan?.belt.key ? "selected" : ""}>${h(b.name)}</option>`)
    .join("");
  return `
  <aside class="side">
    <div class="card">
      <span class="label">Where you are in the game</span>
      <div>
        <div class="small">Ore processing tier</div>
        <div class="segmented wide">
          ${data.tiers.map((t) => `<button data-action="tier" data-value="${t.key}" aria-pressed="${tier === t.key}">${h(t.name)}</button>`).join("")}
        </div>
      </div>
      <label class="check">
        <input type="checkbox" data-action="advanced-steel" ${state.progress.advancedSteel || tier === "T3" ? "checked" : ""} ${steelLocked ? "disabled" : ""}>
        <span>Advanced Steelmaking researched${tier === "T1" ? " <span class=\"muted\">(needs Tier 2)</span>" : tier === "T3" ? " <span class=\"muted\">(always at Tier 3)</span>" : ""}</span>
      </label>
    </div>
    <div class="card">
      <span class="label">Machines you build with</span>
      ${machineRows || `<span class="muted small">${plan?.steps.length ? "Each step here has only one machine." : "Add a goal to choose machines."}</span>`}
      <label class="row"><span>Miner</span><select data-action="miner">${minerOpts}</select></label>
      <label class="row"><span>Conveyor</span><select data-action="belt">${beltOpts}</select></label>
      <label class="check" title="Items under half a belt share belts, packed as full as they'll go.">
        <input type="checkbox" data-action="sushi" ${state.sushi ? "checked" : ""}>
        <span>Sushi belts for low-volume items <span class="muted">(under half a belt)</span></span>
      </label>
    </div>
  </aside>`;
}

function prettyCategory(cat) {
  return cat.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

function toolbar(data, state, plan) {
  const tabs = [
    ["line", "Production line"],
    ["table", "Table"],
    ["build", "Build checklist"],
    ["layout", "Layout"],
  ];
  const warning = plan?.warnings[0];
  return `
  <div class="toolbar">
    <div class="segmented" role="group" aria-label="View">
      ${tabs.map(([v, label]) => `<button data-action="view" data-value="${v}" aria-pressed="${state.view === v}">${label}</button>`).join("")}
    </div>
    <span class="grow"></span>
    ${
      warning
        ? `<div class="notice">
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/></svg>
        ${itemName(data, warning.item)}: ${warning.count} × ${h(warning.machine.name)} at ${percent(warning.busy)}, no room for a stall.${plan.warnings.length > 1 ? ` (+${plan.warnings.length - 1} more)` : ""}
      </div>`
        : ""
    }
  </div>`;
}

function emptyState() {
  return `<div class="empty"><p>Add something you want to make, or pick one of the common plans above.</p></div>`;
}

const views = {
  // The flow diagram; main.js wires up its dragging once it's on the page.
  layout(data, state, plan) {
    plan.layoutModel = computeLayout(data, plan, state.layout);
    return layoutSvg(data, plan.layoutModel, state.unit, per(state.unit));
  },

  line(data, state, plan) {
    const stages = [...new Set(plan.steps.map((s) => s.stage))].sort((a, b) => a - b);
    return `<div class="stages">${stages
      .map(
        (st) => `
      <div class="stage">
        <span class="label">Stage ${st}</span>
        ${plan.steps.filter((s) => s.stage === st).map((s) => card(data, state, s, plan.steps.indexOf(s))).join("")}
      </div>`,
      )
      .join("")}</div>`;
  },

  table(data, state, plan) {
    return `
    <div class="table-box"><table class="t">
      <thead><tr><th scope="col">Item</th><th scope="col">Recipe</th><th scope="col">Machine</th><th scope="col" class="num">Count</th><th scope="col" class="num">Busy</th><th scope="col" class="num">Rate ${per(state.unit)}</th><th scope="col" class="num">Power</th></tr></thead>
      <tbody>${plan.steps
        .map(
          (s) => `<tr>
        <th scope="row"><span class="item">${icon(data, s.item)}${itemName(data, s.item)}</span></th>
        <td>${h(s.recipe.name)}</td>
        <td>${s.machine ? h(s.machine.name) : `<span class="muted">not modelled</span>`}</td>
        <td class="num" title="${s.exact === null ? "" : amount(s.exact)}">${s.count ?? "–"}</td>
        <td class="num">${s.busy === null ? "–" : percent(s.busy)}</td>
        <td class="num">${qty(data, s.item, s.made, state.unit)}</td>
        <td class="num">${power(s.watts)}</td></tr>`,
        )
        .join("")}</tbody>
      <tfoot><tr><th scope="row">Total</th><td></td><td></td><td class="num">${plan.totalBuildings}</td><td></td><td></td><td class="num">${power(plan.totalWatts)}</td></tr></tfoot>
    </table></div>`;
  },

  build(data, state, plan) {
    // Miners first, then each production step; each row is ticked by its own key.
    const rows = [
      ...plan.mining.map((r) => ({
        key: `mine:${r.item}`, item: r.item, machine: r.miner.machine, count: r.miner.count, made: r.perMinute, watts: r.miner.watts,
      })),
      ...plan.steps
        .filter((s) => s.machine)
        .map((s) => ({ key: s.recipe.key, item: s.item, machine: s.machine, count: s.count, made: s.made, watts: s.watts })),
    ];
    const done = rows.filter((s) => state.built.has(s.key)).reduce((n, s) => n + s.count, 0);
    return `
    <div class="progress"><div class="bar"><div style="width:${plan.totalBuildings ? (done / plan.totalBuildings) * 100 : 0}%"></div></div>
      <span class="mono">${done} / ${plan.totalBuildings} built</span></div>
    <div class="table-box"><table class="t">
      <thead><tr><th scope="col">Built</th><th scope="col">Making</th><th scope="col">Building</th><th scope="col" class="num">Count</th><th scope="col" class="num">Rate ${per(state.unit)}</th><th scope="col" class="num">Power</th></tr></thead>
      <tbody>${rows
        .map(
          (s) => `<tr class="${state.built.has(s.key) ? "done" : ""}">
        <td><input type="checkbox" aria-label="${itemName(data, s.item)} built" data-action="built" data-recipe="${h(s.key)}" ${state.built.has(s.key) ? "checked" : ""}></td>
        <th scope="row"><span class="item">${icon(data, s.item)}${itemName(data, s.item)}</span></th>
        <td>${h(s.machine.name)}</td>
        <td class="num">${s.count}</td>
        <td class="num">${qty(data, s.item, s.made, state.unit)}</td>
        <td class="num">${power(s.watts)}</td></tr>`,
        )
        .join("")}</tbody>
    </table></div>
    <p class="muted small">Ticks are saved in the share link, so you can keep it open on a second screen while you build.</p>`;
  },
};

function card(data, state, s, order) {
  const recipeSelect =
    s.recipeChoices.length > 1
      ? `<label class="recipe-pick"><span class="muted small">Recipe</span><select class="pill-select" aria-label="Recipe for ${itemName(data, s.item)}" data-action="recipe" data-item="${h(s.item)}">${s.recipeChoices
          .map((r) => `<option value="${h(r.key)}" ${r.key === s.recipe.key ? "selected" : ""}>${h(recipeLabel(data, r))}</option>`)
          .join("")}</select></label>`
      : "";
  const feeds = s.feeds.length
    ? `Feeds ${s.feeds.map((f) => `${itemName(data, f.item)} ${qty(data, s.item, f.perMinute, state.unit)}`).join(" · ")}`
    : "";
  let body;
  if (!s.machine) {
    body = `<div class="muted small">No machine count: ${h(prettyCategory(s.recipe.categories[0]))} speed isn't modelled yet.</div>`;
  } else {
    const hot = s.busy >= BUSY_WARNING;
    const full = s.isGoal && s.busy < BUSY_WARNING ? s.made / s.busy : null;
    body = `
      <div class="machines"><span><span class="count mono">${s.count}</span> × ${h(s.machine.name)}</span><span class="mono ${hot ? "hot" : ""}">${percent(s.busy)}</span></div>
      <div class="bar"><div class="${hot ? "hot" : ""}" style="width:${percent(s.busy)}"></div></div>
      ${exactNote(s.exact, s.count)}
      ${full ? `<div class="muted small">${s.count} ${s.count === 1 ? "machine" : "machines"} could make ${rate(full, state.unit)} ${perFor(data, s.item, state.unit)}. <button class="link" data-action="use-full" data-item="${h(s.item)}" data-rate="${full}">Use the full ${rate(full, state.unit)}</button></div>` : ""}`;
  }
  return `
  <article class="card step ${s.isGoal ? "goal-step" : ""}" style="--i:${order}">
    <div class="step-head">
      ${icon(data, s.item)}
      <div class="grow"><div class="strong">${itemName(data, s.item)}</div><div class="mono muted small">${rate(s.made, state.unit)} ${perFor(data, s.item, state.unit)}${s.isGoal ? " · goal" : ""}</div></div>
    </div>
    ${recipeSelect}
    ${body}
    ${feeds ? `<div class="muted small">${feeds}</div>` : ""}
  </article>`;
}

// The exact number of machines the work needs, when it isn't a whole number.
function exactNote(exact, count) {
  if (Math.abs(exact - count) < 1e-6) return "";
  return `<div class="muted small">Needs ${amount(exact)} of ${count} ${count === 1 ? "machine" : "machines"}</div>`;
}

// Recipes for one item often share a name, so label them by tier or by what they use.
function recipeLabel(data, recipe) {
  const tier = recipe.name.match(/\((Tier \d)\)/);
  if (tier) return tier[1];
  const first = recipe.ingredients[0];
  return first ? `from ${data.items.get(first.item)?.name ?? first.item}` : recipe.name;
}

// "2 belts · 1 pipe"
function beltCount(group) {
  const parts = [];
  if (group.belts) parts.push(`${group.belts} ${group.belts === 1 ? "belt" : "belts"}`);
  if (group.pipes) parts.push(`${group.pipes} ${group.pipes === 1 ? "pipe" : "pipes"}`);
  return parts.join(" · ");
}

// One line of the Belts in / Belts out cards: the item, its miner, and its belts.
function beltLine(data, state, plan, l) {
  const left = l.kind === "surplus" ? "Left over · " : "";
  let carry;
  if (l.isFluid) carry = `<div class="muted small">${left}Fluid, by pipe</div>`;
  else if (l.sushi !== null) carry = `<div class="muted small">${left}On sushi belt ${l.sushi + 1} · ${percent(l.share)} of it</div>`;
  else {
    carry = `<div class="bar"><div class="neutral" style="width:${Math.min(100, l.share * 100)}%"></div></div>
      <div class="muted small">${left}${l.belts <= 1 ? `${percent(l.share)} of one ${h(plan.belt.name)}` : `<span class="warn-text">${l.belts} × ${h(plan.belt.name)}</span>`}${
        l.hint ? ` <span class="hint">or ${l.hint.count} × ${h(l.hint.belt.name)}</span>` : ""
      }</div>`;
  }
  return `
    <div>
      <div class="row"><span class="item">${icon(data, l.item)}${itemName(data, l.item)}</span><span class="mono">${qty(data, l.item, l.perMinute, state.unit)}</span></div>
      ${l.miner ? `<div class="row small"><span title="${amount(l.miner.exact)} machines">${l.miner.count} × ${h(l.miner.machine.name)}</span><span class="mono muted">${percent(l.miner.busy)}</span></div>` : ""}
      ${carry}
    </div>`;
}

// A Belts in or Belts out card, with its sushi belts listed after the lines.
function beltCard(data, state, plan, title, group) {
  if (!group.lines.length) return "";
  const sushi = group.groups
    .map(
      (g, n) => `
    <div class="sushi">
      <div class="row small"><span class="strong">Sushi belt ${n + 1}</span><span class="mono">${percent(g.share)}</span></div>
      <div class="bar"><div class="neutral" style="width:${Math.min(100, g.share * 100)}%"></div></div>
      <div class="muted small">${g.lines.map((l) => itemName(data, l.item)).join(" + ")}</div>
    </div>`,
    )
    .join("");
  return `
    <div class="card belts">
      <div class="row"><span class="label">${title} ${per(state.unit)}</span><span class="mono small">${beltCount(group)}</span></div>
      ${group.lines.map((l) => beltLine(data, state, plan, l)).join("")}
      ${sushi}
    </div>`;
}

function summary(data, state, plan) {
  if (!plan) return `<aside class="side"></aside>`;
  const unmodelled = plan.unmodelled.length
    ? `<div class="card dashed"><span class="label">Not modelled yet</span><div class="muted small">${plan.unmodelled
        .map((s) => itemName(data, s.item))
        .join(", ")}: these steps show materials but no machine count.</div></div>`
    : "";
  return `
  <aside class="side summary">
    <div class="card">
      <span class="label">This plan needs</span>
      <div class="stats">
        <div><div class="big mono">${plan.totalBuildings}</div><div class="muted small">buildings</div></div>
        <div><div class="big mono">${power(plan.totalWatts)}</div><div class="muted small">power</div></div>
      </div>
      ${plan.buildings.map((b) => `<div class="row small"><span>${b.count} × ${h(b.machine.name)}</span><span class="mono">${power(b.watts)}</span></div>`).join("")}
    </div>
    ${beltCard(data, state, plan, "Belts in", plan.beltsIn)}
    ${beltCard(data, state, plan, "Belts out", plan.beltsOut)}
    ${unmodelled}
  </aside>`;
}
