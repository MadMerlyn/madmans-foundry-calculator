// Loads one game data set and indexes it for the planner.

export const DATA_FILE = "data/vanilla-0.6.0.26518.json";
export const GAME_VERSION = "0.6.0.26518";

export async function loadGameData(url = DATA_FILE) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url}: ${response.status}`);
  return indexGameData(await response.json());
}

export function indexGameData(raw) {
  const name = (obj, key) => obj?.localized_name?.en ?? key;

  const items = new Map();
  for (const [key, item] of Object.entries(raw.items)) {
    items.set(key, {
      key,
      name: name(item, key),
      isFluid: item.type === "fluid",
      hidden: item.hidden,
      icon: [item.icon_col, item.icon_row],
    });
  }

  const recipes = new Map();
  for (const [key, r] of Object.entries(raw.recipes)) {
    recipes.set(key, {
      key,
      name: name(r, key),
      categories: r.category,
      seconds: r.energy_required,
      ingredients: r.ingredients.map(({ name, amount }) => ({ item: name, amount })),
      results: r.results.map(({ name, amount }) => ({ item: name, amount })),
    });
  }

  // Recipes listed under the item they mainly make (their first result).
  const recipesFor = new Map();
  for (const recipe of recipes.values()) {
    const main = recipe.results[0]?.item;
    if (!main) continue;
    if (!recipesFor.has(main)) recipesFor.set(main, []);
    recipesFor.get(main).push(recipe);
  }

  const machines = Object.values(raw.machine).map((m) => ({
    key: m.name,
    name: name(m, m.name),
    categories: m.crafting_categories,
    speed: m.crafting_speed,
    watts: m.energy_usage,
  }));
  machines.sort((a, b) => a.speed - b.speed || a.watts - b.watts);

  const belts = Object.values(raw.belts)
    .map((b) => ({ key: b.name, name: name(b, b.name), perMinute: b.speed }))
    .sort((a, b) => a.perMinute - b.perMinute);

  const miners = Object.entries(raw.miners).map(([key, m]) => ({
    key,
    name: name(m, key),
    categories: m.crafting_categories,
    watts: m.energy_usage,
  }));

  // Raw items that come out of the ground, and whether they're ore or fluid.
  const minable = new Map();
  for (const res of Object.values(raw.resource)) {
    for (const r of res.minable.results) minable.set(r.name, res.category);
  }

  const tiers = raw.tiers.map((t) => ({
    key: t.name,
    name: t.displayName,
    recipes: new Set(Object.keys(t.recipes)),
  }));

  return { items, recipes, recipesFor, machines, belts, miners, minable, tiers, sprites: raw.sprites };
}

export function machinesForRecipe(data, recipe) {
  return data.machines.filter((m) => m.categories.some((c) => recipe.categories.includes(c)));
}
