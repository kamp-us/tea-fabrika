// How far apart are the ten name and flow colors? Distance in OKLab, times 100.
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lab = (hex) => { const h = hex.replace("#", ""); let [r, g, b] = [0, 2, 4].map((i) => lin(parseInt(h.slice(i, i + 2), 16) / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]; };
const d = (a, b) => { const A = lab(a), B = lab(b); return 100 * Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]); };
const SETS = {
  dark: { fixed: { done: "#71d083", running: "#ffca16", stuck: "#ff9592", turn: "#9eb1ff", text: "#edeef0", faint: "#b3b8be" },
    ten: { cyan: "#4ccce6", purple: "#d19dff", mint: "#58d5ba", bronze: "#d4b3a5", sky: "#75c7f0", pink: "#ff8dcc", teal: "#0bd8b6", violet: "#baa7ff", lime: "#bde56c", plum: "#e796f3" } },
  light: { fixed: { done: "#203c25", running: "#4f3422", stuck: "#641723", turn: "#395bc7", text: "#1c2024", faint: "#60646c" },
    ten: { cyan: "#107d98", purple: "#8145b5", mint: "#027864", bronze: "#7d5e54", sky: "#00749e", pink: "#c2298a", teal: "#0d3d38", violet: "#6550b9", lime: "#5c7c2f", plum: "#953ea3" } },
};
for (const [look, { fixed, ten }] of Object.entries(SETS)) {
  console.log(`== ${look}: closest pairs among the ten`);
  const names = Object.keys(ten), pairs = [];
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) pairs.push([d(ten[names[i]], ten[names[j]]), names[i], names[j]]);
  pairs.sort((a, b) => a[0] - b[0]);
  console.log(pairs.slice(0, 8).map((p) => `${p[1]}~${p[2]} ${p[0].toFixed(1)}`).join("  "));
  console.log("   nearest fixed color for each:");
  console.log("   " + names.map((n) => { const best = Object.entries(fixed).map(([k, v]) => [d(ten[n], v), k]).sort((a, b) => a[0] - b[0])[0]; return `${n}:${best[1]} ${best[0].toFixed(1)}`; }).join("  "));
  // greedy order: each next color is the one farthest from the fixed colors and the ones already picked
  const taken = Object.values(fixed), order = [], left = new Set(names);
  while (left.size) { let best = null;
    for (const n of left) { const m = Math.min(...taken.map((t) => d(ten[n], t))); if (!best || m > best[0]) best = [m, n]; }
    order.push(`${best[1]} ${best[0].toFixed(1)}`); taken.push(ten[best[1]]); left.delete(best[1]); }
  console.log("   greedy order (distance to nearest earlier color): " + order.join("  "));
}
