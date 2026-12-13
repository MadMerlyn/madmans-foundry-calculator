// Works out how fast each recipe must run to meet the goals.
//
// Every item the plan makes gets one recipe. For each of those items, the sum
// over recipes of (crafts per minute x net amount of the item per craft) must
// equal the goal for that item (0 for intermediates). That is a square linear
// system, so cycles such as Biomass (which consumes some of its own output)
// and by-products are handled exactly. Items with no recipe are raw inputs.

import { chooseRecipe } from "./rules.js";

const EPS = 1e-9;

/**
 * @param data      indexed game data
 * @param goals     [{ item, perMinute }]
 * @param progress  { tier, advancedSteel }
 * @param overrides { [itemKey]: recipeKey }
 * @returns {{ rates: Map<recipeKey, crafts/min>, recipeOf: Map<itemKey, recipe>,
 *             raw: Map<itemKey, per min>, surplus: Map<itemKey, per min> }}
 */
export function solve(data, goals, progress, overrides = {}) {
  const goalRate = new Map();
  for (const g of goals) goalRate.set(g.item, (goalRate.get(g.item) ?? 0) + g.perMinute);

  // Items whose own recipe is turned off because by-products already cover them.
  const coveredByByproduct = new Set();

  for (let attempt = 0; attempt < 50; attempt++) {
    const recipeOf = collectRecipes(data, [...goalRate.keys()], progress, overrides, coveredByByproduct);
    const itemsMade = [...recipeOf.keys()];
    const recipeList = itemsMade.map((i) => recipeOf.get(i));
    const x = solveLinear(buildMatrix(itemsMade, recipeList), itemsMade.map((i) => goalRate.get(i) ?? 0));

    const negative = itemsMade.filter((item, n) => x[n] < -EPS);
    if (negative.length > 0) {
      negative.forEach((i) => coveredByByproduct.add(i));
      continue;
    }

    const rates = new Map();
    recipeList.forEach((r, n) => rates.set(r.key, Math.max(0, x[n])));
    const net = netFlows(recipeList, rates);
    // A goal no recipe touches (a raw item such as Crude Olumite) is all raw input.
    for (const item of goalRate.keys()) if (!net.has(item)) net.set(item, 0);
    const raw = new Map();
    const surplus = new Map();
    for (const [item, amount] of net) {
      const left = amount - (goalRate.get(item) ?? 0);
      if (left < -EPS) raw.set(item, -left);
      else if (left > EPS) surplus.set(item, left);
    }
    return { rates, recipeOf, raw, surplus };
  }
  throw new Error("The plan did not settle: too many by-product loops.");
}

function collectRecipes(data, startItems, progress, overrides, skip) {
  const recipeOf = new Map();
  const seen = new Set();
  const queue = [...startItems];
  while (queue.length) {
    const item = queue.shift();
    if (seen.has(item)) continue;
    seen.add(item);
    if (skip.has(item)) continue;
    const recipe = chooseRecipe(data, item, progress, overrides);
    if (!recipe) continue; // raw input
    recipeOf.set(item, recipe);
    for (const ing of recipe.ingredients) queue.push(ing.item);
  }
  return recipeOf;
}

// Row per made item, column per recipe: net amount of that item per craft.
function buildMatrix(items, recipes) {
  return items.map((item) =>
    recipes.map((r) => {
      const out = r.results.filter((x) => x.item === item).reduce((s, x) => s + x.amount, 0);
      const inn = r.ingredients.filter((x) => x.item === item).reduce((s, x) => s + x.amount, 0);
      return out - inn;
    }),
  );
}

function netFlows(recipes, rates) {
  const net = new Map();
  const add = (item, v) => net.set(item, (net.get(item) ?? 0) + v);
  for (const r of recipes) {
    const x = rates.get(r.key);
    for (const o of r.results) add(o.item, x * o.amount);
    for (const i of r.ingredients) add(i.item, -x * i.amount);
  }
  return net;
}

// Gaussian elimination with partial pivoting.
export function solveLinear(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    if (Math.abs(M[pivot][col]) < EPS) throw new Error("A recipe loop makes no net output, so it can't be planned.");
    [M[col], M[pivot]] = [M[pivot], M[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col] / M[col][col];
      if (f === 0) continue;
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}
