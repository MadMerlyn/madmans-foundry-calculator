// Turns solved recipe rates into a buildable plan: machines, power, stages and flows.

import { solve } from "./solver.js";
import { chooseMachine, chooseMiner, recipeOptions } from "./rules.js";
import { machinesForRecipe } from "./data.js";
import { beltLines } from "./belts.js";

export const BUSY_WARNING = 0.95;

export function buildPlan(data, state) {
  const goals = state.goals.filter((g) => g.perMinute > 0 && data.items.has(g.item));
  const { rates, recipeOf, raw, surplus } = solve(data, goals, state.progress, state.recipeOverrides);
  const goalItems = new Set(goals.map((g) => g.item));

  const steps = [];
  for (const [item, recipe] of recipeOf) {
    const crafts = rates.get(recipe.key) ?? 0;
    if (crafts <= 0) continue;
    const machine = chooseMachine(data, recipe, state.machinePrefs);
    const perMachine = machine ? (60 / recipe.seconds) * machine.speed : null;
    const exact = machine ? crafts / perMachine : null;
    const count = machine ? Math.ceil(exact - 1e-9) : null;
    const made = recipe.results.find((r) => r.item === item).amount * crafts;
    steps.push({
      item,
      recipe,
      machine,
      crafts,
      made,
      exact,
      count,
      busy: machine ? exact / count : null,
      watts: machine ? count * machine.watts : 0,
      isGoal: goalItems.has(item),
      goalRate: goals.filter((g) => g.item === item).reduce((s, g) => s + g.perMinute, 0),
      recipeChoices: recipeOptions(data, item, state.progress),
      machineChoices: machinesForRecipe(data, recipe),
      feeds: [],
      inputs: recipe.ingredients.map((i) => ({ item: i.item, perMinute: i.amount * crafts })),
    });
  }

  // Who uses each step's output.
  const byItem = new Map(steps.map((s) => [s.item, s]));
  for (const s of steps) {
    for (const input of s.inputs) {
      const from = byItem.get(input.item);
      if (from) from.feeds.push({ item: s.item, perMinute: input.perMinute });
    }
  }

  // Stage = 1 + the deepest stage among its inputs; raw inputs are stage 0.
  const stage = new Map();
  const visiting = new Set();
  const stageOf = (item) => {
    if (!byItem.has(item)) return 0;
    if (stage.has(item)) return stage.get(item);
    if (visiting.has(item)) return 0; // a loop such as Biomass
    visiting.add(item);
    const s = 1 + Math.max(0, ...byItem.get(item).inputs.map((i) => stageOf(i.item)));
    visiting.delete(item);
    stage.set(item, s);
    return s;
  };
  steps.forEach((s) => (s.stage = stageOf(s.item)));
  steps.sort((a, b) => a.stage - b.stage || b.made - a.made);

  const belt = data.belts.find((b) => b.key === state.belt) ?? data.belts[0];
  const miner = chooseMiner(data, "ore", state.miner);
  const pump = chooseMiner(data, "fluid");
  const rawInputs = [...raw].map(([item, perMinute]) => {
    const input = {
      item,
      perMinute,
      isFluid: data.items.get(item)?.isFluid ?? false,
      beltShare: perMinute / belt.perMinute,
      miner: null,
    };
    const kind = data.minable.get(item);
    const digger = kind === "ore" ? miner : kind === "fluid" ? pump : null;
    if (digger) {
      const exact = perMinute / digger.perMinute;
      const count = Math.ceil(exact - 1e-9);
      input.miner = { machine: digger, exact, count, busy: exact / count, watts: count * digger.watts };
    }
    return input;
  });
  rawInputs.sort((a, b) => b.perMinute - a.perMinute);
  const mining = rawInputs.filter((r) => r.miner);

  const buildings = new Map();
  const addBuildings = (machine, count) =>
    buildings.set(machine.key, { machine, count: (buildings.get(machine.key)?.count ?? 0) + count });
  for (const r of mining) addBuildings(r.miner.machine, r.miner.count);
  for (const s of steps) if (s.machine) addBuildings(s.machine, s.count);
  const minerCount = mining.reduce((n, r) => n + r.miner.count, 0);
  const minerWatts = mining.reduce((n, r) => n + r.miner.watts, 0);

  const surplusList = [...surplus].map(([item, perMinute]) => ({ item, perMinute }));
  // Belts into the block (raw inputs) and out of it (goals, then left-over by-products).
  const beltsIn = beltLines(data, rawInputs, belt, state.sushi);
  const beltsOut = beltLines(
    data,
    [...goals.map((g) => ({ item: g.item, perMinute: g.perMinute, kind: "goal" })), ...surplusList.map((s) => ({ ...s, kind: "surplus" }))],
    belt,
    state.sushi,
  );

  return {
    steps,
    rawInputs,
    beltsIn,
    beltsOut,
    surplus: surplusList,
    buildings: [...buildings.values()].map((b) => ({ ...b, watts: b.count * b.machine.watts })),
    mining,
    miner,
    totalBuildings: minerCount + steps.reduce((n, s) => n + (s.count ?? 0), 0),
    totalWatts: minerWatts + steps.reduce((n, s) => n + s.watts, 0),
    unmodelled: steps.filter((s) => !s.machine),
    warnings: steps.filter((s) => s.busy !== null && s.busy >= BUSY_WARNING),
    belt,
  };
}
