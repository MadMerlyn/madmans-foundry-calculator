// Finds items for the "Add an item" box.

// Items a player can set as a goal: anything with a recipe, plus things dug from the ground.
function candidates(data) {
  if (!data._searchable) {
    data._searchable = [...data.items.values()]
      .filter((i) => !i.hidden && (data.recipesFor.has(i.key) || data.minable.has(i.key)))
      .map((i) => ({ item: i, lower: i.name.toLowerCase() }));
  }
  return data._searchable;
}

// Best matches first: names that start with the text, then a word that does,
// then names that merely contain it; shorter names before longer ones.
export function matchItems(data, query, limit = 12) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const scored = [];
  for (const c of candidates(data)) {
    let score;
    if (c.lower.startsWith(q)) score = 0;
    else if (c.lower.includes(" " + q) || c.lower.includes("-" + q)) score = 1;
    else if (c.lower.includes(q)) score = 2;
    else continue;
    scored.push({ score, c });
  }
  scored.sort((a, b) => a.score - b.score || a.c.lower.length - b.c.lower.length || a.c.lower.localeCompare(b.c.lower));
  return scored.slice(0, limit).map((s) => s.c.item);
}
