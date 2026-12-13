// Which recipes and machines a player can use, given where they are in the game.

import { machinesForRecipe } from "./data.js";

// Recipes the planner never picks on its own.
const NEVER_DEFAULT_CATEGORIES = new Set(["base_station", "barrel_filler"]);
const STEEL_T1 = "_base_steel_t1";
const STEEL_T2 = "_base_steel_t2";

// Machines for a recipe category unless the player picks others.
export const DEFAULT_MACHINES = {
  assembler: "_base_assembler_ii",
  smelter: "_base_smelter_small_i",
};

// Miner output per minute, from the game's building templates (0.6.0.26518).
// Since Update 4 drone miners give a fixed rate, whatever the drones' travel.
// - Drone miners: droneMiner_miningSpeed_str is game ticks per ore, at 60 ticks
//   a second. Drone Miner I: 60 -> 60/min; Drone Miner II: 40 -> 90/min.
//   Both match the in-game miner panels (checked 2026-12-13).
// - Pumpjack I: pumpjack_amountPerSec_str 30 -> 1800/min, matching its in-game panel.
// The data file's own mining_speed values were typed in by hand and aren't used.
export const MINER_RATES = {
  drone_miner_i: 60,
  drone_miner_ii: 90,
  pump_jack: 1800,
};
export const DEFAULT_MINER = "drone_miner_i";

// Miners for a kind of deposit ("ore" or "fluid") with a known rate, slowest first.
export function minerOptions(data, kind = "ore") {
  return data.miners
    .filter((m) => m.categories.includes(`mining_${kind}`) && MINER_RATES[m.key])
    .map((m) => ({ ...m, perMinute: MINER_RATES[m.key] }))
    .sort((a, b) => a.perMinute - b.perMinute);
}

// The player's ore miner; fluids always use the (only) pumpjack.
export function chooseMiner(data, kind, minerPref) {
  const options = minerOptions(data, kind);
  return options.find((m) => m.key === minerPref) ?? options.find((m) => m.key === DEFAULT_MINER) ?? options[0] ?? null;
}

// Steel Beams (T2) needs Advanced Steelmaking (Science Pack IV) and crushed ore.
// Tier 1 has no crushed ore; everyone at Tier 3 has the research.
export function usesAdvancedSteel(progress) {
  return progress.tier === "T3" || (progress.advancedSteel && progress.tier !== "T1");
}

export function isRecipeAvailable(data, recipe, progress) {
  if (recipe.key === STEEL_T1) return !usesAdvancedSteel(progress);
  if (recipe.key === STEEL_T2) return usesAdvancedSteel(progress);
  const current = data.tiers.find((t) => t.key === progress.tier);
  const tierLocked = data.tiers.some((t) => t.recipes.has(recipe.key));
  if (tierLocked) return current?.recipes.has(recipe.key) ?? false;
  return true;
}

// Recipes the player could choose for an item, best first.
export function recipeOptions(data, itemKey, progress) {
  const all = data.recipesFor.get(itemKey) ?? [];
  const usable = all.filter(
    (r) =>
      isRecipeAvailable(data, r, progress) &&
      !r.categories.some((c) => NEVER_DEFAULT_CATEGORIES.has(c)) &&
      !r.key.includes("barrel"),
  );
  const score = (r) => (r.key === itemKey ? 0 : r.results.length === 1 ? 1 : 2);
  return usable.sort((a, b) => score(a) - score(b));
}

export function chooseRecipe(data, itemKey, progress, overrides = {}) {
  const options = recipeOptions(data, itemKey, progress);
  const override = options.find((r) => r.key === overrides[itemKey]);
  return override ?? options[0] ?? null;
}

// The machine for a recipe: the player's pick for its category, else a default,
// else the slowest machine that can make it. Null when no machine is modelled.
export function chooseMachine(data, recipe, machinePrefs = {}) {
  const options = machinesForRecipe(data, recipe);
  if (options.length === 0) return null;
  for (const category of recipe.categories) {
    const wanted = machinePrefs[category] ?? DEFAULT_MACHINES[category];
    const found = options.find((m) => m.key === wanted);
    if (found) return found;
  }
  return options[0];
}
