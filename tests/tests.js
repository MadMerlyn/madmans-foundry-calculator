// Planner tests against the real game data. Open tests/ in a browser over HTTP,
// or run tools/test.ps1, which reads the result line from a headless Edge.

import { loadGameData } from "../js/data.js";
import { buildPlan } from "../js/plan.js";
import { solveLinear } from "../js/solver.js";
import { readHash, writeHash, defaultState } from "../js/state.js";
import { PRESETS, presetSource } from "../js/presets.js";
import { isPresetActive } from "../js/view.js";
import { matchItems } from "../js/search.js";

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

const failed = results.filter((r) => !r.ok);
const out = document.getElementById("out");
out.innerHTML = results
  .map((r) => `<span class="${r.ok ? "pass" : "fail"}">${r.ok ? "PASS" : "FAIL"} ${r.name}${r.ok ? "" : ": " + r.why}</span>`)
  .join("\n");
out.insertAdjacentHTML("beforeend", `\n\nRESULT: ${results.length - failed.length}/${results.length} passed`);
document.title = failed.length ? "FAIL" : "PASS";
