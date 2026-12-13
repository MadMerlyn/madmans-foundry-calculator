// Planner tests against the real game data. Open tests/ in a browser over HTTP,
// or run tools/test.ps1, which reads the result line from a headless Edge.

import { loadGameData } from "../js/data.js";
import { buildPlan } from "../js/plan.js";
import { solveLinear } from "../js/solver.js";
import { readHash, writeHash, defaultState } from "../js/state.js";
import { PRESETS, presetSource } from "../js/presets.js";
import { isPresetActive } from "../js/view.js";
import { matchItems } from "../js/search.js";
import { beltLines, tierHint } from "../js/belts.js";
import { computeLayout, routeEdges, crossings, NODE_W, NODE_H } from "../js/layout.js";

const results = [];
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;

function test(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
  } catch (e) {
    results.push({ name, ok: false, why: e.message });
  }
}
function expect(cond, message) {
  if (!cond) throw new Error(message);
}

const data = await loadGameData("../data/vanilla-0.6.0.26518.json");
const plan = (goals, tweak = () => {}) => {
  const s = defaultState();
  s.goals = goals.map(([item, perMinute]) => ({ item, perMinute }));
  tweak(s);
  return buildPlan(data, s);
};
const step = (p, item) => p.steps.find((s) => s.item === item);
const raw = (p, item) => p.rawInputs.find((r) => r.item === item)?.perMinute ?? 0;

test("solveLinear solves a 2x2 system", () => {
  const x = solveLinear([[2, 1], [1, 3]], [5, 10]);
  expect(near(x[0], 1) && near(x[1], 3), `got ${x}`);
});

test("Science Pack I + II at 10/min, Tier 1, Assembler II", () => {
  const p = plan([["_base_science_pack_i", 10], ["_base_science_pack_ii", 10]]);
  expect(near(raw(p, "_base_rubble_xenoferrite"), 98), `xenoferrite rubble ${raw(p, "_base_rubble_xenoferrite")}`);
  expect(near(raw(p, "_base_rubble_technum"), 52), `technum rubble ${raw(p, "_base_rubble_technum")}`);
  const counts = Object.fromEntries(p.steps.map((s) => [s.item, s.count]));
  const want = {
    _base_science_pack_i: 4, _base_science_pack_ii: 4, _base_conveyor_i: 1, _base_building_part: 1,
    _base_mic_i: 2, _base_technum_rods: 3, _base_xenoferrite_plates: 5,
  };
  for (const [item, n] of Object.entries(want)) expect(counts[item] === n, `${item}: ${counts[item]} machines, want ${n}`);
  // 20 production buildings plus 3 Drone Miner I (98/60 -> 2, 52/60 -> 1) at 50 kW each.
  expect(p.totalBuildings === 23, `buildings ${p.totalBuildings}`);
  expect(near(p.totalWatts, 2.45e6), `power ${p.totalWatts}`);
  expect(step(p, "_base_xenoferrite_plates").machine.key === "_base_smelter_small_i", "smelter");
  expect(p.warnings.some((w) => w.item === "_base_xenoferrite_plates"), "xenoferrite plates at 98% should warn");
});

const miners = (p, item) => p.rawInputs.find((r) => r.item === item)?.miner;

test("Drone miners: 60/min (I) and 90/min (II) from the game templates", () => {
  const goals = [["_base_science_pack_i", 10], ["_base_science_pack_ii", 10]];
  const one = plan(goals);
  expect(miners(one, "_base_rubble_xenoferrite").machine.key === "drone_miner_i", "Drone Miner I by default");
  expect(miners(one, "_base_rubble_xenoferrite").count === 2, "98/min needs 2 × Drone Miner I");
  const two = plan(goals, (s) => (s.miner = "drone_miner_ii"));
  expect(near(miners(two, "_base_rubble_xenoferrite").exact, 98 / 90), `exact ${miners(two, "_base_rubble_xenoferrite").exact}`);
  expect(miners(two, "_base_rubble_technum").count === 1, "52/min needs 1 × Drone Miner II");
});

test("Crude Olumite comes from pumpjacks at 1800/min", () => {
  const p = plan([["_base_olumite", 4000]]);
  const m = miners(p, "_base_olumite");
  expect(m && m.machine.key === "pump_jack" && m.count === 3, `pumpjacks ${m?.count}`);
});

test("Tier 2 plates go through the crusher", () => {
  const p = plan([["_base_xenoferrite_plates", 30]], (s) => (s.progress.tier = "T2"));
  expect(step(p, "_base_xenoferrite_plates").recipe.key === "_base_xf_plates_t2", "plate recipe");
  expect(step(p, "_base_ore_xenoferrite"), "crushing step");
  expect(near(raw(p, "_base_rubble_xenoferrite"), 20), `rubble ${raw(p, "_base_rubble_xenoferrite")}`);
});

test("Steel Beams follow Advanced Steelmaking", () => {
  const recipeAt = (tier, as) =>
    step(plan([["_base_xf_steel_beams", 10]], (s) => Object.assign(s.progress, { tier, advancedSteel: as })), "_base_xf_steel_beams").recipe.key;
  expect(recipeAt("T1", true) === "_base_steel_t1", "T1 ignores the research");
  expect(recipeAt("T2", false) === "_base_steel_t1", "T2 without research");
  expect(recipeAt("T2", true) === "_base_steel_t2", "T2 with research");
  expect(recipeAt("T3", false) === "_base_steel_t2", "T3 always");
});

test("Biomass consumes part of its own output", () => {
  const p = plan([["_base_biomass", 10]]);
  const s = step(p, "_base_biomass");
  expect(near(s.crafts, 10), `crafts ${s.crafts}`);
  expect(near(raw(p, "_base_water"), 2500), `water ${raw(p, "_base_water")}`);
  expect(s.count === 10, `greenhouses ${s.count}`);
});

test("Blast furnace steps show materials but no machine count", () => {
  const p = plan([["_base_xenoferrite_plates", 50]], (s) => (s.progress.tier = "T3"));
  const furnace = step(p, "_base_molten_xf");
  expect(furnace && furnace.machine === null, "molten xenoferrite step without a machine");
  expect(p.unmodelled.length >= 1, "listed as not modelled");
  expect(p.surplus.some((s) => s.item === "_base_bf_slag"), "slag is a by-product");
});

test("State survives the URL hash", () => {
  const s = defaultState();
  s.goals = [{ item: "_base_science_pack_i", perMinute: 12.5 }];
  s.progress = { tier: "T2", advancedSteel: true };
  s.machinePrefs = { assembler: "_base_assembler_iii" };
  s.recipeOverrides = { _base_xenoferrite_plates: "_base_xf_plates_t2" };
  s.built = new Set(["_base_mic_i"]);
  s.unit = "sec";
  s.miner = "drone_miner_ii";
  const back = readHash(writeHash(s));
  expect(JSON.stringify({ ...back, built: [...back.built] }) === JSON.stringify({ ...s, built: [...s.built] }), writeHash(s));
});

test("Search puts names that start with the text first", () => {
  const names = matchItems(data, "technum").map((i) => i.name);
  expect(names[0].toLowerCase().startsWith("technum"), names.join(", "));
  expect(matchItems(data, "olumite").some((i) => i.key === "_base_olumite"), "raw Crude Olumite can be a goal");
  expect(matchItems(data, "   ").length === 0, "blank search finds nothing");
});

test("Layout: one card per step and raw input, lines for every input", () => {
  const p = plan([["_base_science_pack_i", 10], ["_base_science_pack_ii", 10]]);
  const model = computeLayout(data, p);
  expect(model.nodes.size === p.steps.length + p.rawInputs.length, `cards ${model.nodes.size}`);
  const inputs = p.steps.reduce((n, s) => n + s.inputs.length, 0);
  expect(model.edges.length === inputs, `lines ${model.edges.length}, inputs ${inputs}`);
  for (const e of model.edges) expect(model.nodes.has(e.from) && model.nodes.has(e.to), `${e.from} -> ${e.to}`);
  const ore = model.edges.find((e) => e.from === "r:_base_rubble_xenoferrite");
  expect(ore.kind === "belt" && near(ore.beltShare, 98 / 160), `ore line ${ore.kind} ${ore.beltShare}`);
  // No two cards overlap.
  const ns = [...model.nodes.values()];
  for (const a of ns) for (const b of ns) {
    if (a === b) continue;
    const apart = a.x + NODE_W <= b.x || b.x + NODE_W <= a.x || a.y + NODE_H <= b.y || b.y + NODE_H <= a.y;
    expect(apart, `${a.id} overlaps ${b.id}`);
  }
  routeEdges(model);
  expect(model.edges.every((e) => e.path.startsWith("M")), "every line has a path");
});

test("Layout: pipes, side outputs, surplus card and saved positions", () => {
  const s = (t) => (t.progress.tier = "T3");
  const p = plan([["_base_xenoferrite_plates", 50], ["_base_ldo", 600]], s);
  const model = computeLayout(data, p, new Map([["s:_base_ldo", [999, 111]]]));
  expect(model.nodes.has("surplus"), "a surplus card for slag and waste gas");
  expect(model.edges.some((e) => e.kind === "pipe"), "fluid lines are pipes");
  expect(model.edges.some((e) => e.kind === "byproduct" && e.to === "surplus"), "by-products go to the surplus card");
  const moved = model.nodes.get("s:_base_ldo");
  expect(moved.x === 999 && moved.y === 111, "a moved card keeps its place");
});

test("Layout: lines go round cards, not behind them", () => {
  const plans = [
    plan([["_base_science_pack_i", 10], ["_base_science_pack_ii", 10]]),
    plan([["_base_xenoferrite_plates", 50], ["_base_ldo", 600]], (t) => (t.progress.tier = "T3")),
    ...PRESETS.map((pr) => plan(pr.goals, (t) => pr.tier && (t.progress.tier = pr.tier))),
  ];
  for (const p of plans) {
    const model = computeLayout(data, p);
    routeEdges(model);
    const hits = crossings(model).map(([e, id]) => `${e.from}->${e.to} behind ${id}`);
    expect(hits.length === 0, hits.join("; "));
  }
  // Drop a card right on top of a line between two others: the line must go round it.
  const p = plans[0];
  const model = computeLayout(data, p);
  routeEdges(model);
  const colStep = (() => {
    const xs = [...new Set([...model.nodes.values()].map((n) => n.x))].sort((m, n) => m - n);
    return xs[1] - xs[0];
  })();
  const e = model.edges.find((x) => model.nodes.get(x.to).x - model.nodes.get(x.from).x >= 2 * colStep);
  expect(e, "a line that skips a column");
  const a = model.nodes.get(e.from);
  const b = model.nodes.get(e.to);
  const third = [...model.nodes.values()].find((n) => n !== a && n !== b);
  third.x = a.x + colStep; // in the column the line passes through
  third.y = (a.y + b.y) / 2;
  routeEdges(model);
  const hits = crossings(model).filter(([x, id]) => x === e && id === third.id);
  expect(hits.length === 0, `${e.from}->${e.to} still runs behind ${third.id}`);
});

test("Belts in and out: counts, tier hints and sushi belts", () => {
  const p = plan([["_base_science_pack_i", 10], ["_base_science_pack_ii", 10]]);
  expect(p.beltsIn.belts === 2 && p.beltsIn.pipes === 0, `belts in ${p.beltsIn.belts}`);
  expect(p.beltsOut.belts === 2, `belts out ${p.beltsOut.belts}`);
  expect(p.beltsOut.lines.every((l) => l.kind === "goal"), "goals go out");

  // 400/min is 3 Conveyor I belts, or one Conveyor III (640); Conveyor II (320) would still need 2.
  const c1 = data.belts.find((b) => b.key === "_base_conveyor_i");
  const hint = tierHint(data, c1, 400);
  expect(hint && hint.belt.key === "_base_conveyor_iii" && hint.count === 1, JSON.stringify(hint));
  expect(tierHint(data, c1, 150) === null, "no hint when one belt will do");
  const fastest = data.belts.at(-1);
  expect(tierHint(data, fastest, 5000) === null, "no hint past the fastest belt");

  // Three small ore lines share one sushi belt; a busy line keeps its own.
  const lines = [
    { item: "_base_rubble_xenoferrite", perMinute: 120 },
    { item: "_base_rubble_technum", perMinute: 40 },
    { item: "_base_rubble_ignium", perMinute: 30 },
    { item: "_base_ore_mineral_rock", perMinute: 20 },
  ];
  const plain = beltLines(data, lines, c1, false);
  expect(plain.belts === 4 && plain.groups.length === 0, `plain ${plain.belts}`);
  const sushi = beltLines(data, lines, c1, true);
  expect(sushi.belts === 2 && sushi.groups.length === 1, `sushi ${sushi.belts}`);
  expect(sushi.groups[0].lines.length === 3 && near(sushi.groups[0].share, 90 / 160), "the three small lines share");
  expect(sushi.lines[0].sushi === null, "the busy line keeps its own belt");

  // The setting reaches the plan and the share link.
  const t3 = plan([["_base_xenoferrite_plates", 50], ["_base_ldo", 600]], (t) => ((t.progress.tier = "T3"), (t.sushi = true)));
  expect(t3.beltsIn.pipes === 1 && t3.beltsIn.belts === 1, `T3 sushi in: ${t3.beltsIn.belts} belts, ${t3.beltsIn.pipes} pipes`);
  expect(t3.beltsOut.lines.some((l) => l.kind === "surplus"), "by-products go out too");
  const st = defaultState();
  st.sushi = true;
  expect(readHash(writeHash(st)).sushi === true && readHash("").sushi === false, "sushi survives the link");
});

test("Every common plan names real items and plans cleanly", () => {
  for (const preset of PRESETS) {
    for (const [item] of preset.goals) expect(data.items.has(item), `${preset.name}: unknown item ${item}`);
    const p = plan(preset.goals, (s) => preset.tier && (s.progress.tier = preset.tier));
    expect(p.steps.length > 0, `${preset.name}: empty plan`);
  }
});

test("Copy goals as a preset gives a preset that matches the goals", () => {
  const s = defaultState();
  s.goals = [{ item: "_base_science_pack_i", perMinute: 16 }];
  s.progress.tier = "T2";
  const preset = Function(`return ${presetSource(data, s).replace(/,\s*$/, "")}`)();
  expect(preset.name === "Science Pack I", `name ${preset.name}`);
  expect(isPresetActive(preset, s), JSON.stringify(preset));
});

// UI: drives the real page in a frame.
async function uiTest(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (e) {
    results.push({ name, ok: false, why: e.message });
  }
}

const frame = document.createElement("iframe");
frame.style.cssText = "width:1400px;height:900px;border:0;position:absolute;left:-9999px";
frame.src = "../index.html";
document.body.append(frame);
const waitFor = async (check, what) => {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`timed out waiting for ${what}`);
};
await waitFor(() => frame.contentDocument?.getElementById("add-goal"), "the page to load");
const doc = frame.contentDocument;
const win = frame.contentWindow;
const goalNames = () => [...doc.querySelectorAll(".goal-name")].map((e) => e.textContent);
const typeIntoSearch = (text) => {
  const box = doc.getElementById("add-goal");
  box.focus();
  box.value = text;
  box.dispatchEvent(new win.InputEvent("input", { bubbles: true, inputType: "insertText" }));
};
const pressKey = (key) =>
  doc.getElementById("add-goal").dispatchEvent(new win.KeyboardEvent("keydown", { key, bubbles: true }));
const suggestionNames = () => [...doc.querySelectorAll("#suggest li")].map((li) => li.textContent.trim());

await uiTest("Typing shows suggestions without adding; one click adds", async () => {
  typeIntoSearch("science pack i"); // on the way to "Science Pack II"
  expect(goalNames().length === 0, `added while typing: ${goalNames()}`);
  expect(!doc.getElementById("suggest").hidden, "suggestions are showing");
  expect(suggestionNames()[0] === "Science Pack I", `first suggestion ${suggestionNames()[0]}`);
  doc.querySelector("#suggest li").click();
  expect(goalNames().join() === "Science Pack I", `goals ${goalNames()}`);
  expect(doc.activeElement?.id === "add-goal", "the search box keeps the cursor");
  expect(doc.getElementById("suggest").hidden, "the list closes after adding");
  expect(doc.getElementById("app").classList.contains("enter"), "adding plays the entry animation");
  expect(doc.querySelector(".goal.new .goal-name")?.textContent === "Science Pack I", "the new goal chip is marked to pop in");
});

await uiTest("Arrow keys and Enter add the highlighted suggestion", async () => {
  typeIntoSearch("science pack");
  const second = suggestionNames()[1];
  pressKey("ArrowDown");
  expect(doc.querySelector('#suggest li[aria-selected="true"]').textContent.trim() === second, "second row highlighted");
  pressKey("Enter");
  expect(goalNames().includes(second), `goals ${goalNames()}, wanted ${second}`);
  typeIntoSearch("rod");
  pressKey("Escape");
  expect(doc.getElementById("suggest").hidden, "Escape closes the list");
});

await uiTest("Clicking a common plan loads its goals", async () => {
  const button = doc.querySelector('[data-action="preset"][data-index="1"]');
  button.click();
  expect(goalNames().join() === "Science Pack I,Science Pack II", `goals ${goalNames()}`);
  const pressed = doc.querySelector('[data-action="preset"][data-index="1"]').getAttribute("aria-pressed");
  expect(pressed === "true", "the loaded plan's button shows as active");
});

await uiTest("Layout view: dragging a card saves its place in the link", async () => {
  doc.querySelector('[data-action="view"][data-value="layout"]').click();
  const svg = doc.querySelector(".layout-svg");
  expect(svg && doc.querySelectorAll(".lnode").length > 0, "the diagram is drawn");
  const card = doc.querySelector('.lnode[data-id^="s:"]');
  const box = card.getBoundingClientRect();
  const at = (x, y) => ({ bubbles: true, pointerId: 1, button: 0, clientX: x, clientY: y });
  card.dispatchEvent(new win.PointerEvent("pointerdown", at(box.x + 20, box.y + 20)));
  svg.dispatchEvent(new win.PointerEvent("pointermove", at(box.x + 120, box.y + 80)));
  svg.dispatchEvent(new win.PointerEvent("pointerup", at(box.x + 120, box.y + 80)));
  expect(win.location.hash.includes("lay=" + card.dataset.id), `hash ${win.location.hash}`);
  doc.querySelector('[data-action="layout-reset"]').click();
  expect(!win.location.hash.includes("lay="), "Auto-arrange forgets moved cards");
});

const failed = results.filter((r) => !r.ok);
const out = document.getElementById("out");
out.innerHTML = results
  .map((r) => `<span class="${r.ok ? "pass" : "fail"}">${r.ok ? "PASS" : "FAIL"} ${r.name}${r.ok ? "" : ": " + r.why}</span>`)
  .join("\n");
out.insertAdjacentHTML("beforeend", `\n\nRESULT: ${results.length - failed.length}/${results.length} passed`);
document.title = failed.length ? "FAIL" : "PASS";
