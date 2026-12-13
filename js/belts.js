// Belts in and out of a plan: how many belts each line needs, a faster belt that would
// need fewer, and optional sushi belts that carry several low-volume items together.

// Only a line under this share of one belt is put on a sushi belt; anything busier
// keeps belts of its own.
export const SUSHI_MAX_SHARE = 0.5;

const EPS = 1e-9;

/**
 * A faster belt that carries perMinute on fewer belts than `belt` does, or null.
 * Prefers the slowest belt that does it on one; failing that, the fastest belt.
 */
export function tierHint(data, belt, perMinute) {
  const need = Math.ceil(perMinute / belt.perMinute - EPS);
  if (need <= 1) return null;
  const faster = data.belts.filter((b) => b.perMinute > belt.perMinute);
  if (!faster.length) return null;
  const pick = faster.find((b) => b.perMinute >= perMinute - EPS) ?? faster.at(-1);
  const count = Math.ceil(perMinute / pick.perMinute - EPS);
  return count < need ? { belt: pick, count } : null;
}

/**
 * Belts for a list of lines ({item, perMinute, ...}). Each line gets isFluid, share
 * (of one belt), belts (whole belts of its own), hint (tierHint) and sushi (the index
 * of its sushi belt, or null). With sushi on, lines under SUSHI_MAX_SHARE are packed
 * onto shared belts, biggest first; a sushi belt left with one item is just that
 * item's own belt again.
 */
export function beltLines(data, lines, belt, sushi = false) {
  const out = lines.map((l) => {
    const isFluid = data.items.get(l.item)?.isFluid ?? false;
    const share = l.perMinute / belt.perMinute;
    return {
      ...l,
      isFluid,
      share: isFluid ? null : share,
      belts: isFluid ? 0 : Math.ceil(share - EPS),
      hint: isFluid ? null : tierHint(data, belt, l.perMinute),
      sushi: null,
    };
  });

  let groups = [];
  if (sushi) {
    const small = out.filter((l) => !l.isFluid && l.share < SUSHI_MAX_SHARE).sort((a, b) => b.share - a.share);
    for (const l of small) {
      const g = groups.find((x) => x.share + l.share <= 1 + EPS);
      if (g) {
        g.lines.push(l);
        g.share += l.share;
      } else groups.push({ lines: [l], share: l.share });
    }
    groups = groups.filter((g) => g.lines.length > 1);
    groups.forEach((g, n) => g.lines.forEach((l) => (l.sushi = n)));
  }

  const own = out.filter((l) => l.sushi === null);
  return {
    lines: out,
    groups,
    belts: own.reduce((n, l) => n + l.belts, 0) + groups.length,
    pipes: out.filter((l) => l.isFluid).length,
  };
}
