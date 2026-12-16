// Check the picked families: contrast, how far apart inside a family, between families, and from the state colors.
import { createRequire } from "node:module";
const radix = createRequire(import.meta.url)(process.argv[2]);
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const rgb = (hex) => [0, 2, 4].map((i) => parseInt(hex.replace("#", "").slice(i, i + 2), 16) / 255);
const lab = (hex) => { const [r, g, b] = rgb(hex).map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]; };
const d = (a, b) => { const A = lab(a), B = lab(b); return 100 * Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]); };
const lum = (hex) => { const [r, g, b] = rgb(hex).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const cr = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const LOOKS = { dark: { suffix: "Dark", grounds: ["#0c0d0e", "#111113", "#18191b"], fixed: { done: "#71d083", running: "#ffca16", stuck: "#ff9592", turn: "#9eb1ff", text: "#edeef0", faint: "#b3b8be" } },
  light: { suffix: "", grounds: ["#f9f9fb", "#fcfcfd"], fixed: { done: "#203c25", running: "#4f3422", stuck: "#641723", turn: "#395bc7", text: "#1c2024", faint: "#60646c" } } };
// own, deeper, paler, a neighbor
const PICK = {
  dark: [["pink.11", "pink.10", "pink.12", "purple.11"], ["sky.11", "blue.9", "sky.12", "teal.9"], ["orange.11", "orange.9", "orange.12", "brown.9"], ["lime.11", "yellow.9", "lime.12", "lime.10"]],
  light: [["pink.11", "pink.12", "purple.9", "violet.12"], ["sky.11", "sky.12", "mint.11", "blue.11"], ["brown.11", "bronze.11", "gold.11", "brown.11"], ["lime.11", "lime.11", "lime.11", "lime.11"]],
};
const res = {};
for (const look of ["dark", "light"]) {
  const { suffix, grounds, fixed } = LOOKS[look], v = (id) => { const [s, st] = id.split("."); return radix[`${s}${suffix}`][`${s}${st}`]; };
  console.log(`== ${look}`); res[look] = PICK[look].map((f) => f.map(v));
  PICK[look].forEach((f, n) => {
    const inner = []; for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) if (f[a] !== f[b]) inner.push(d(v(f[a]), v(f[b])));
    const worst = Math.min(...f.flatMap((id) => grounds.map((g) => cr(v(id), g)))), near = f.flatMap((id) => Object.entries(fixed).map(([k, x]) => [d(v(id), x), `${id}~${k}`])).sort((p, q) => p[0] - q[0])[0];
    console.log(`family ${n + 1}: ${f.map((id) => `${id} ${v(id)}`).join("  ")} | worst contrast ${worst.toFixed(2)} | closest inside ${inner.length ? Math.min(...inner).toFixed(1) : "one shade"} | nearest fixed ${near[1]} ${near[0].toFixed(1)}`);
  });
  for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) { const best = PICK[look][a].flatMap((x) => PICK[look][b].map((y) => [d(v(x), v(y)), `${x}~${y}`])).sort((p, q) => p[0] - q[0])[0]; console.log(`  family ${a + 1} and ${b + 1}, closest: ${best[1]} ${best[0].toFixed(1)}`); }
}
console.log(JSON.stringify({ pick: PICK, hex: res }));
