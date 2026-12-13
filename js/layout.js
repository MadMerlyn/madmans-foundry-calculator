// The Layout view: the plan as a flow diagram of building cards joined by belts and pipes.
//
// Kept light on purpose: plain SVG, no libraries, drawn once per plan change. Dragging a
// card moves that card and re-routes the lines (a few dozen paths) on the next animation
// frame; nothing else on the page is redrawn.

import { rate, percent, escapeHtml as h } from "./format.js";

export const NODE_W = 210;
export const NODE_H = 92;
const COL_GAP = 96; // room for line labels between columns
const ROW_GAP = 22;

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

// Line end points. Several lines on one side of a card are spread along it, in the
// order of the cards at their other ends, so they don't sit on top of each other.
export function routeEdges(model) {
  const outs = new Map();
  const ins = new Map();
  for (const e of model.edges) {
    (outs.get(e.from) ?? outs.set(e.from, []).get(e.from)).push(e);
    (ins.get(e.to) ?? ins.set(e.to, []).get(e.to)).push(e);
  }
  const place = (list, end, other) => {
    list.sort((a, b) => model.nodes.get(a[other]).y - model.nodes.get(b[other]).y);
    list.forEach((e, k) => (e[end] = (NODE_H * (k + 1)) / (list.length + 1)));
  };
  for (const list of outs.values()) place(list, "y1off", "to");
  for (const list of ins.values()) place(list, "y2off", "from");
  for (const e of model.edges) {
    const a = model.nodes.get(e.from);
    const b = model.nodes.get(e.to);
    const x1 = a.x + NODE_W;
    const y1 = a.y + e.y1off;
    const x2 = b.x;
    const y2 = b.y + e.y2off;
    const dx = Math.max(48, Math.abs(x2 - x1) / 2);
    e.path = `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
    e.mid = [(x1 + x2) / 2, (y1 + y2) / 2];
  }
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

export function edgesSvg(model, unit) {
  const paths = model.edges.map((e, i) => `<path class="ledge ${e.kind}" data-edge="${i}" d="${e.path}"/>`).join("");
  const labels = model.edges
    .map((e, i) => {
      const text = edgeLabel(e, unit);
      const w = text.length * 6.4 + 12;
      const warn = e.beltShare > 1 ? " warn" : "";
      return `<g class="llabel${warn}" data-label="${i}" transform="translate(${e.mid[0]},${e.mid[1]})"><rect x="${-w / 2}" y="-9" width="${w}" height="18" rx="9"/><text y="4">${h(text)}</text></g>`;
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
    model.edges.forEach((e, i) => {
      svg.querySelector(`[data-edge="${i}"]`)?.setAttribute("d", e.path);
      svg.querySelector(`[data-label="${i}"]`)?.setAttribute("transform", `translate(${e.mid[0]},${e.mid[1]})`);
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
