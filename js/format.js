// Number and text formatting for the page.

export function rate(perMinute, unit) {
  const v = unit === "sec" ? perMinute / 60 : perMinute;
  return amount(v);
}

export function amount(v) {
  if (v === 0) return "0";
  const abs = Math.abs(v);
  const digits = abs >= 100 ? 0 : abs >= 10 ? 1 : abs >= 1 ? 2 : 3;
  return Number(v.toFixed(digits)).toLocaleString("en-US");
}

export function power(watts) {
  if (watts >= 1e6) return `${amount(watts / 1e6)} MW`;
  if (watts >= 1e3) return `${amount(watts / 1e3)} kW`;
  return `${amount(watts)} W`;
}

export function percent(share) {
  return `${Math.round(share * 100)}%`;
}

export function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
