// The Layout view: the plan as a flow diagram of building cards joined by belts and pipes.
//
// Kept light on purpose: plain SVG, no libraries, drawn once per plan change. Dragging a
// card moves that card and re-routes the lines (a few dozen paths) on the next animation
// frame; nothing else on the page is redrawn.

import { rate, percent, escapeHtml as h } from "./format.js";

export const NODE_W = 210;
export const NODE_H = 92;
const COL_GAP = 96; // room for line labels between columns
const ROW_GAP = 34; // room for a line or two to run between cards

// ---------------------------------------------------------------- the model

/**
 * Nodes and edges for a plan.
 * @param saved Map of node id -> [x, y] for cards the player has moved.
 */
export function computeLayout(data, plan, saved = new Map()) {
  const nodes = new Map();
  const edges = [];
  const add = (node) => nodes.set(node.id, node);

  const goalItems = new Set(plan.steps.filter((s) => s.isGoal).map((s) => s.item));
  for (const r of plan.rawInputs) {
    add({ id: `r:${r.item}`, kind: "raw", col: 0, item: r.item, raw: r });
  }
  for (const s of plan.steps) {
    add({ id: `s:${s.item}`, kind: "step", col: s.stage, item: s.item, step: s });
  }
  const lastCol = Math.max(0, ...[...nodes.values()].map((n) => n.col));
  if (plan.surplus.length) add({ id: "surplus", kind: "surplus", col: lastCol + 1, items: plan.surplus });

  // Who supplies an item: its own step, else the raw input, else a step that makes it on the side.
  const stepOf = new Map(plan.steps.map((s) => [s.item, s]));
  const sideMakers = (item) => plan.steps.filter((s) => s.item !== item && s.recipe.results.some((r) => r.item === item));
  const sourceOf = (item) => {
    if (stepOf.has(item)) return { id: `s:${item}`, side: false };
    if (nodes.has(`r:${item}`)) return { id: `r:${item}`, side: false };
    const maker = sideMakers(item)[0];
    return maker ? { id: `s:${maker.item}`, side: true } : null;
  };

  for (const s of plan.steps) {
    for (const input of s.inputs) {
      const src = sourceOf(input.item);
      if (!src || src.id === `s:${s.item}`) continue; // a step feeding itself (Biomass) has no line
      edges.push(edge(data, plan, src.id, `s:${s.item}`, input.item, input.perMinute, src.side));
    }
  }
  for (const sp of plan.surplus) {
    const maker = sideMakers(sp.item)[0] ?? stepOf.get(sp.item);
    if (maker) edges.push(edge(data, plan, `s:${maker.item}`, "surplus", sp.item, sp.perMinute, true));
  }

  arrange(nodes, edges);
  for (const [id, pos] of saved) {
    const n = nodes.get(id);
    if (n) [n.x, n.y] = pos;
  }
  for (const n of nodes.values()) n.isGoal = goalItems.has(n.item);
  return { nodes, edges };
}

function edge(data, plan, from, to, item, perMinute, side) {
  const fluid = data.items.get(item)?.isFluid ?? false;
  return {
    from,
    to,
    item,
    perMinute,
    kind: side ? "byproduct" : fluid ? "pipe" : "belt",
    beltShare: fluid ? null : perMinute / plan.belt.perMinute,
  };
}

// Columns by stage; within a column, order cards by the average position of their
// neighbours (a few up-and-down sweeps), which removes most line crossings.
function arrange(nodes, edges) {
  const cols = [];
  for (const n of nodes.values()) (cols[n.col] ??= []).push(n);
  const columns = cols.filter(Boolean);
  const preds = new Map();
  const succs = new Map();
  for (const e of edges) {
    (preds.get(e.to) ?? preds.set(e.to, []).get(e.to)).push(e.from);
    (succs.get(e.from) ?? succs.set(e.from, []).get(e.from)).push(e.to);
  }
  const index = new Map();
  const reindex = () => columns.forEach((c) => c.forEach((n, i) => index.set(n.id, i)));
  reindex();
  const sortBy = (col, links) => {
    const key = (n) => {
      const ids = links.get(n.id) ?? [];
      return ids.length ? ids.reduce((s, id) => s + (index.get(id) ?? 0), 0) / ids.length : index.get(n.id);
    };
    col.sort((a, b) => key(a) - key(b));
  };
  for (let sweep = 0; sweep < 4; sweep++) {
    for (let c = 1; c < columns.length; c++) sortBy(columns[c], preds), reindex();
    for (let c = columns.length - 2; c >= 0; c--) sortBy(columns[c], succs), reindex();
  }
  const tallest = Math.max(...columns.map((c) => c.length));
  columns.forEach((col, c) => {
    const offset = ((tallest - col.length) * (NODE_H + ROW_GAP)) / 2;
    col.forEach((n, i) => {
      n.x = c * (NODE_W + COL_GAP);
      n.y = offset + i * (NODE_H + ROW_GAP);
    });
  });
}

// ---------------------------------------------------------------- geometry

const CLEAR = 10; // space kept between a line and a card it passes
const LEAD = 18; // straight run out of or into a card before a line turns
const LANE = 6; // spacing of lines that share a gap
const CORNER = 10; // radius of a line's rounded corners

// Each card, grown by CLEAR, as an obstacle.
function obstacles(model) {
  return [...model.nodes.values()].map((n) => ({
    id: n.id,
    x0: n.x - CLEAR,
    y0: n.y - CLEAR,
    x1: n.x + NODE_W + CLEAR,
    y1: n.y + NODE_H + CLEAR,
  }));
}

const inside = (b, x, y) => x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1;
const hitsH = (b, y, xa, xb) => y > b.y0 && y < b.y1 && Math.max(xa, xb) > b.x0 && Math.min(xa, xb) < b.x1;
const hitsV = (b, x, ya, yb) => x > b.x0 && x < b.x1 && Math.max(ya, yb) > b.y0 && Math.min(ya, yb) < b.y1;

function bezierPoint([p0, p1, p2, p3], t) {
  const u = 1 - t;
  const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return [a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]];
}

// Points along a line, close enough together to tell whether it crosses a card.
export function linePoints(e) {
  const pts = [];
  if (e.route.type === "curve") {
    for (let i = 0; i <= 32; i++) pts.push(bezierPoint(e.route.pts, i / 32));
    return pts;
  }
  const p = e.route.pts;
  for (let i = 0; i + 1 < p.length; i++) {
    const steps = Math.max(1, Math.ceil(Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]) / 8));
    for (let s = 0; s < steps; s++) pts.push([p[i][0] + ((p[i + 1][0] - p[i][0]) * s) / steps, p[i][1] + ((p[i + 1][1] - p[i][1]) * s) / steps]);
  }
  pts.push(p.at(-1));
  return pts;
}

// A path through corner points, with the corners rounded off.
function roundedPath(points) {
  const p = [];
  for (const q of points) {
    const last = p.at(-1);
    if (last && Math.abs(last[0] - q[0]) < 0.5 && Math.abs(last[1] - q[1]) < 0.5) continue;
    // Drop a point that lies on the straight line through its neighbours.
    const prev = p.at(-2);
    if (prev && ((prev[0] === last[0] && last[0] === q[0]) || (prev[1] === last[1] && last[1] === q[1]))) p.pop();
    p.push(q);
  }
  const f = ([x, y]) => `${+x.toFixed(1)},${+y.toFixed(1)}`;
  let d = `M${f(p[0])}`;
  for (let i = 1; i < p.length - 1; i++) {
    const [a, b, c] = [p[i - 1], p[i], p[i + 1]];
    const r = Math.min(CORNER, Math.hypot(b[0] - a[0], b[1] - a[1]) / 2, Math.hypot(c[0] - b[0], c[1] - b[1]) / 2);
    const toward = (from, to) => {
      const len = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
      return [from[0] + ((to[0] - from[0]) * r) / len, from[1] + ((to[1] - from[1]) * r) / len];
    };
    d += ` L${f(toward(b, a))} Q${f(b)} ${f(toward(b, c))}`;
  }
  return { d: d + ` L${f(p.at(-1))}`, pts: p };
}

/**
 * Lays out every line. A line that can curve straight across to its card does; one that
 * would pass behind another card instead runs out into the gap beside its card, along a
 * clear lane between cards, and back in. Cheap enough to redo on every frame of a drag.
 */
export function routeEdges(model) {
  const outs = new Map();
  const ins = new Map();
  for (const e of model.edges) {
    (outs.get(e.from) ?? outs.set(e.from, []).get(e.from)).push(e);
    (ins.get(e.to) ?? ins.set(e.to, []).get(e.to)).push(e);
  }
  // Several lines on one side of a card are spread along it, in the order of the cards
  // at their other ends, so they don't sit on top of each other.
  const place = (list, end, lane, other) => {
    list.sort((a, b) => model.nodes.get(a[other]).y - model.nodes.get(b[other]).y);
    list.forEach((e, k) => {
      e[end] = (NODE_H * (k + 1)) / (list.length + 1);
      e[lane] = Math.min(k, list.length - 1 - k); // outer lines turn first
    });
  };
  for (const list of outs.values()) place(list, "y1off", "outLane", "to");
  for (const list of ins.values()) place(list, "y2off", "inLane", "from");

  const boxes = obstacles(model);
  const used = []; // horizontal runs already taken: [y, xa, xb]

  // Shorter lines first: they have the fewest ways round, so they get first pick of lanes.
  const order = [...model.edges].sort((a, b) => Math.abs(model.nodes.get(a.to).x - model.nodes.get(a.from).x) - Math.abs(model.nodes.get(b.to).x - model.nodes.get(b.from).x));
  for (const e of order) {
    const a = model.nodes.get(e.from);
    const b = model.nodes.get(e.to);
    const x1 = a.x + NODE_W;
    const y1 = a.y + e.y1off;
    const x2 = b.x;
    const y2 = b.y + e.y2off;
    const others = boxes.filter((o) => o.id !== e.from && o.id !== e.to);

    // A plain curve, when it misses every other card.
    if (x2 - x1 >= LEAD * 2) {
      const dx = Math.max(48, (x2 - x1) / 2);
      const pts = [[x1, y1], [x1 + dx, y1], [x2 - dx, y2], [x2, y2]];
      e.route = { type: "curve", pts };
      if (!linePoints(e).some(([x, y]) => others.some((o) => inside(o, x, y)))) {
        e.path = `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
        e.mid = [(x1 + x2) / 2, (y1 + y2) / 2];
        continue;
      }
    }

    // Otherwise: out to the gap, along a clear lane, back in.
    let xa = x1 + LEAD + Math.min(6, e.outLane) * LANE;
    let xb = x2 - LEAD - Math.min(6, e.inLane) * LANE;
    if (x2 - x1 >= LEAD * 2 && xa > xb) xa = xb = (x1 + x2) / 2;
    const cands = [y1, y2];
    for (const o of boxes) for (let j = 0; j < 3; j++) cands.push(o.y0 - j * LANE, o.y1 + j * LANE);
    // A line going back to an earlier card may also pass over or under its own two cards.
    const lane = x2 - x1 >= LEAD * 2 ? others : boxes;
    let best = null;
    for (const yc of cands) {
      let cost = Math.abs(yc - y1) + Math.abs(yc - y2);
      for (const o of lane) if (hitsH(o, yc, xa, xb)) cost += 10000;
      for (const o of others) {
        if (hitsV(o, xa, y1, yc)) cost += 10000;
        if (hitsV(o, xb, yc, y2)) cost += 10000;
      }
      for (const [uy, ua, ub] of used) if (Math.abs(uy - yc) < LANE - 1 && Math.max(ua, ub) > Math.min(xa, xb) && Math.min(ua, ub) < Math.max(xa, xb)) cost += 200;
      if (!best || cost < best.cost) best = { cost, yc };
    }
    const yc = best.yc;
    used.push([yc, xa, xb]);
    const { d, pts } = roundedPath([[x1, y1], [xa, y1], [xa, yc], [xb, yc], [xb, y2], [x2, y2]]);
    e.route = { type: "poly", pts };
    e.path = d;
    e.mid = Math.abs(xb - xa) > 40 ? [(xa + xb) / 2, yc] : [xa, (y1 + y2) / 2];
  }
}

/** Lines that pass behind a card other than their own two: [edge, nodeId] pairs. */
export function crossings(model) {
  const found = [];
  for (const e of model.edges) {
    for (const n of model.nodes.values()) {
      if (n.id === e.from || n.id === e.to) continue;
      const box = { x0: n.x, y0: n.y, x1: n.x + NODE_W, y1: n.y + NODE_H };
      if (linePoints(e).some(([x, y]) => inside(box, x, y))) found.push([e, n.id]);
    }
  }
  return found;
}

// ---------------------------------------------------------------- drawing

const TYPE_NAMES = { belt: "Conveyor belt", pipe: "Pipe (fluid)", byproduct: "Side output" };

function clip(text, max) {
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
}

function edgeLabel(e, unit) {
  const r = rate(e.perMinute, unit) + (e.kind === "pipe" ? " L" : "");
  if (e.beltShare === null || e.kind === "byproduct") return r;
  return e.beltShare > 1 ? `${r} · ${Math.ceil(e.beltShare)} belts` : `${r} · ${percent(e.beltShare)}`;
}

function iconSvg(data, item, x, y, size) {
  const it = data.items.get(item);
  if (!it) return "";
  const [col, row] = it.icon;
  const { width, height, hash } = data.sprites;
  return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="${col * 64} ${row * 64} 64 64" aria-hidden="true"><image href="images/sprite-sheet-${hash}.png" width="${width}" height="${height}"/></svg>`;
}

function nodeSvg(data, n, unit, per) {
  const name = (key) => data.items.get(key)?.name ?? key;
  let cls = `lnode ${n.kind}`;
  let body;
  if (n.kind === "surplus") {
    const lines = n.items
      .slice(0, 3)
      .map((s, k) => `<text x="14" y="${44 + k * 16}" class="ls">${h(clip(name(s.item), 22))}</text><text x="${NODE_W - 14}" y="${44 + k * 16}" class="ls end">${h(rate(s.perMinute, unit))}${data.items.get(s.item)?.isFluid ? " L" : ""}</text>`)
      .join("");
    body = `<text x="14" y="24" class="lt">Surplus</text>${lines}`;
  } else {
    const isRaw = n.kind === "raw";
    const made = isRaw ? n.raw.perMinute : n.step.made;
    const fluid = data.items.get(n.item)?.isFluid;
    const sub = `${rate(made, unit)} ${fluid ? "L" : ""}${per}${n.isGoal ? " · goal" : ""}`;
    const m = isRaw ? n.raw.miner : n.step.machine && { machine: n.step.machine, count: n.step.count, busy: n.step.busy };
    let machine;
    if (m) {
      const hot = m.busy >= 0.95;
      if (hot) cls += " hot";
      const w = NODE_W - 28;
      machine = `<text x="14" y="66" class="lm"><tspan class="lc">${m.count}</tspan> × ${h(clip(m.machine.name, 18))}</text>
        <text x="${NODE_W - 14}" y="66" class="lm end">${percent(m.busy)}</text>
        <rect x="14" y="75" width="${w}" height="5" rx="2.5" class="lbar"/><rect x="14" y="75" width="${(w * Math.min(1, m.busy)).toFixed(1)}" height="5" rx="2.5" class="lfill"/>`;
    } else {
      machine = `<text x="14" y="68" class="ls">${isRaw ? "Raw input" : "Machine count not modelled"}</text>`;
    }
    body = `${iconSvg(data, n.item, 12, 12, 30)}
      <text x="52" y="26" class="lt">${h(clip(name(n.item), 19))}</text>
      <text x="52" y="42" class="ls">${h(sub)}</text>${machine}`;
  }
  if (n.isGoal) cls += " goal";
  return `<g class="${cls}" data-id="${h(n.id)}" transform="translate(${n.x},${n.y})"><title>${h(n.kind === "surplus" ? "Surplus" : name(n.item))}</title><rect class="lbox" width="${NODE_W}" height="${NODE_H}" rx="10"/>${body}</g>`;
}

const LABEL_H = 18;

// Moves line labels that would cover each other apart, up or down, keeping each near its line.
export function spreadLabels(model, unit) {
  const placed = [];
  const order = [...model.edges].sort((a, b) => a.mid[1] - b.mid[1]);
  for (const e of order) {
    e.labelW ??= edgeLabel(e, unit).length * 6.4 + 12;
    let [x, y] = e.mid;
    const clash = (yy) => placed.find((p) => Math.abs(p.x - x) < (p.w + e.labelW) / 2 + 2 && Math.abs(p.y - yy) < LABEL_H + 2);
    for (let k = 1; clash(y) && k < 12; k++) y = e.mid[1] + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (LABEL_H + 3);
    e.at = [x, y];
    placed.push({ x, y, w: e.labelW });
  }
}

export function edgesSvg(model, unit) {
  spreadLabels(model, unit);
  const paths = model.edges.map((e, i) => `<path class="ledge ${e.kind}" data-edge="${i}" d="${e.path}"/>`).join("");
  const labels = model.edges
    .map((e, i) => {
      const text = edgeLabel(e, unit);
      const w = e.labelW;
      const warn = e.beltShare > 1 ? " warn" : "";
      return `<g class="llabel${warn}" data-label="${i}" transform="translate(${e.at[0]},${e.at[1]})"><rect x="${-w / 2}" y="-9" width="${w}" height="18" rx="9"/><text y="4">${h(text)}</text></g>`;
    })
    .join("");
  return { paths, labels };
}

export function layoutSvg(data, model, unit, per) {
  routeEdges(model);
  const { paths, labels } = edgesSvg(model, unit);
  const nodes = [...model.nodes.values()].map((n) => nodeSvg(data, n, unit, per)).join("");
  const kinds = [...new Set(model.edges.map((e) => e.kind))];
  return `
  <div class="layout-view">
    <div class="layout-tools">
      ${kinds.map((k) => `<span class="legend legend-${k}"><svg width="26" height="8" aria-hidden="true"><path d="M1,4 H25"/></svg>${TYPE_NAMES[k]}</span>`).join("")}
      <span class="grow"></span>
      <span class="muted small">Drag cards · drag the background to pan · scroll to zoom</span>
      <button class="button small" data-action="layout-fit">Fit</button>
      <button class="button small" data-action="layout-reset">Auto-arrange</button>
    </div>
    <svg class="layout-svg" role="img" aria-label="Flow diagram of the plan">
      <g class="viewport"><g class="edges">${paths}</g><g class="labels">${labels}</g><g class="nodes">${nodes}</g></g>
    </svg>
  </div>`;
}

// ---------------------------------------------------------------- interaction

// Pan and zoom survive re-renders, so changing a rate doesn't throw the view around.
const view = { k: 1, tx: 20, ty: 20, fitted: false };

export function fitView(svg, model) {
  const ns = [...model.nodes.values()];
  if (!ns.length) return;
  const minX = Math.min(...ns.map((n) => n.x));
  const minY = Math.min(...ns.map((n) => n.y));
  const maxX = Math.max(...ns.map((n) => n.x + NODE_W));
  const maxY = Math.max(...ns.map((n) => n.y + NODE_H));
  const { width, height } = svg.getBoundingClientRect();
  const pad = 24;
  view.k = Math.min(1.2, (width - pad * 2) / (maxX - minX), (height - pad * 2) / (maxY - minY));
  view.tx = (width - (maxX - minX) * view.k) / 2 - minX * view.k;
  view.ty = (height - (maxY - minY) * view.k) / 2 - minY * view.k;
  view.fitted = true;
}

/**
 * Wires up dragging, panning and zooming on a freshly drawn layout.
 * @param onMove called with (nodeId, [x, y]) when a card is dropped somewhere new
 * @param refit  fit the whole diagram into view first (a new plan)
 */
export function mountLayout(container, model, unit, onMove, refit) {
  const svg = container.querySelector(".layout-svg");
  const port = svg.querySelector(".viewport");
  if (refit || !view.fitted) fitView(svg, model);
  const apply = () => port.setAttribute("transform", `translate(${view.tx},${view.ty}) scale(${view.k})`);
  apply();

  const toWorld = (event) => {
    const r = svg.getBoundingClientRect();
    return [(event.clientX - r.left - view.tx) / view.k, (event.clientY - r.top - view.ty) / view.k];
  };

  let frame = 0;
  const redrawEdges = () => {
    frame = 0;
    routeEdges(model);
    spreadLabels(model, unit);
    model.edges.forEach((e, i) => {
      svg.querySelector(`[data-edge="${i}"]`)?.setAttribute("d", e.path);
      svg.querySelector(`[data-label="${i}"]`)?.setAttribute("transform", `translate(${e.at[0]},${e.at[1]})`);
    });
  };

  let drag = null;
  svg.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    const g = event.target.closest(".lnode");
    svg.setPointerCapture(event.pointerId);
    if (g) {
      const node = model.nodes.get(g.dataset.id);
      const [wx, wy] = toWorld(event);
      drag = { type: "node", g, node, dx: wx - node.x, dy: wy - node.y, moved: false };
      g.classList.add("dragging");
    } else {
      drag = { type: "pan", x: event.clientX - view.tx, y: event.clientY - view.ty };
      svg.classList.add("panning");
    }
  });
  svg.addEventListener("pointermove", (event) => {
    if (!drag) return;
    if (drag.type === "pan") {
      view.tx = event.clientX - drag.x;
      view.ty = event.clientY - drag.y;
      apply();
      return;
    }
    const [wx, wy] = toWorld(event);
    drag.node.x = Math.round(wx - drag.dx);
    drag.node.y = Math.round(wy - drag.dy);
    drag.moved = true;
    drag.g.setAttribute("transform", `translate(${drag.node.x},${drag.node.y})`);
    if (!frame) frame = requestAnimationFrame(redrawEdges);
  });
  const end = () => {
    if (drag?.type === "node") {
      drag.g.classList.remove("dragging");
      if (drag.moved) onMove(drag.node.id, [drag.node.x, drag.node.y]);
    }
    svg.classList.remove("panning");
    drag = null;
  };
  svg.addEventListener("pointerup", end);
  svg.addEventListener("pointercancel", end);
  svg.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const r = svg.getBoundingClientRect();
      const px = event.clientX - r.left;
      const py = event.clientY - r.top;
      const k = Math.min(2, Math.max(0.2, view.k * Math.exp(-event.deltaY * 0.0015)));
      view.tx = px - ((px - view.tx) * k) / view.k;
      view.ty = py - ((py - view.ty) * k) / view.k;
      view.k = k;
      apply();
    },
    { passive: false },
  );

  // Hovering a card lights up its lines.
  svg.addEventListener("pointerover", (event) => {
    const g = event.target.closest(".lnode");
    svg.querySelectorAll(".ledge.lit, .llabel.lit").forEach((el) => el.classList.remove("lit"));
    if (!g) return;
    model.edges.forEach((e, i) => {
      if (e.from === g.dataset.id || e.to === g.dataset.id) {
        svg.querySelector(`[data-edge="${i}"]`)?.classList.add("lit");
        svg.querySelector(`[data-label="${i}"]`)?.classList.add("lit");
      }
    });
  });

  return {
    fit() {
      fitView(svg, model);
      apply();
    },
  };
}
