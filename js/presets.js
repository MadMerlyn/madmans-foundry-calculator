// Common plans shown above the goal bar. Clicking one replaces the current goals.
//
// To add one: set up the goals on the page, click "Copy goals as a preset", and paste
// the result into this list. Each entry:
//   name   the button's label
//   note   optional short text after it, such as a rate
//   goals  [[itemKey, perMinute], ...]
//   tier   optional ore tier to switch to: "T1", "T2" or "T3"
// tests/tests.js checks that every preset's items exist and that it plans cleanly.

export const PRESETS = [
  {
    name: "Science Pack I",
    note: "16/min",
    goals: [["_base_science_pack_i", 16]],
  },
  {
    name: "Science Packs I + II",
    note: "10/min each",
    goals: [
      ["_base_science_pack_i", 10],
      ["_base_science_pack_ii", 10],
    ],
  },
];

// The JavaScript for a preset of the current goals, ready to paste into PRESETS.
export function presetSource(data, state) {
  const names = state.goals.map((g) => data.items.get(g.item)?.name ?? g.item);
  const lines = [
    "  {",
    `    name: ${JSON.stringify(names.join(" + "))},`,
    `    note: "",`,
    "    goals: [",
    ...state.goals.map((g) => `      [${JSON.stringify(g.item)}, ${g.perMinute}],`),
    "    ],",
  ];
  if (state.progress.tier !== "T1") lines.push(`    tier: ${JSON.stringify(state.progress.tier)},`);
  lines.push("  },");
  return lines.join("\n");
}
