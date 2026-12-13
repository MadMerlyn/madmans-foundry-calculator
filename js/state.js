// Planner state, kept in the URL hash so a plan can be shared or bookmarked.
//
// #g=item*rate,item*rate&t=T1&as=1&m=category:machine,...&r=item:recipe,...
//  &belt=key&su=1&mi=miner&u=min|sec&v=line|table|build|layout&b=recipe,recipe
//  &lay=nodeId*x*y,...   (cards moved by hand in the Layout view)

export function defaultState() {
  return {
    goals: [],
    progress: { tier: "T1", advancedSteel: false },
    machinePrefs: {},
    recipeOverrides: {},
    belt: "_base_conveyor_i",
    sushi: false, // put low-volume lines together on shared belts
    miner: "drone_miner_i",
    unit: "min",
    view: "line",
    built: new Set(),
    layout: new Map(), // node id -> [x, y]
  };
}

const pairs = (text, sep) =>
  (text ?? "")
    .split(",")
    .filter(Boolean)
    .map((p) => p.split(sep));

export function readHash(hash) {
  const s = defaultState();
  const q = new URLSearchParams(hash.replace(/^#/, ""));
  s.goals = pairs(q.get("g"), "*")
    .map(([item, rate]) => ({ item, perMinute: Number(rate) }))
    .filter((g) => g.item && Number.isFinite(g.perMinute));
  if (q.get("t")) s.progress.tier = q.get("t");
  s.progress.advancedSteel = q.get("as") === "1";
  s.machinePrefs = Object.fromEntries(pairs(q.get("m"), ":"));
  s.recipeOverrides = Object.fromEntries(pairs(q.get("r"), ":"));
  if (q.get("belt")) s.belt = q.get("belt");
  s.sushi = q.get("su") === "1";
  if (q.get("mi")) s.miner = q.get("mi");
  if (q.get("u") === "sec") s.unit = "sec";
  if (["line", "table", "build", "layout"].includes(q.get("v"))) s.view = q.get("v");
  s.built = new Set((q.get("b") ?? "").split(",").filter(Boolean));
  for (const [id, x, y] of pairs(q.get("lay"), "*")) {
    if (id && Number.isFinite(Number(x)) && Number.isFinite(Number(y))) s.layout.set(id, [Number(x), Number(y)]);
  }
  return s;
}

export function writeHash(s) {
  const d = defaultState();
  const q = new URLSearchParams();
  if (s.goals.length) q.set("g", s.goals.map((g) => `${g.item}*${g.perMinute}`).join(","));
  if (s.progress.tier !== d.progress.tier) q.set("t", s.progress.tier);
  if (s.progress.advancedSteel) q.set("as", "1");
  const m = Object.entries(s.machinePrefs);
  if (m.length) q.set("m", m.map((p) => p.join(":")).join(","));
  const r = Object.entries(s.recipeOverrides);
  if (r.length) q.set("r", r.map((p) => p.join(":")).join(","));
  if (s.belt !== d.belt) q.set("belt", s.belt);
  if (s.sushi) q.set("su", "1");
  if (s.miner !== d.miner) q.set("mi", s.miner);
  if (s.unit !== d.unit) q.set("u", s.unit);
  if (s.view !== d.view) q.set("v", s.view);
  if (s.built.size) q.set("b", [...s.built].join(","));
  if (s.layout.size) q.set("lay", [...s.layout].map(([id, [x, y]]) => `${id}*${Math.round(x)}*${Math.round(y)}`).join(","));
  // Keep commas, colons and asterisks readable in the address bar.
  return "#" + q.toString().replace(/%2C/g, ",").replace(/%3A/g, ":").replace(/%2A/g, "*");
}
