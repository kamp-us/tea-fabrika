// Which Radix scales can make a family of shades for one person? Distances are OKLab times 100.
import { createRequire } from "node:module";
const radix = createRequire(import.meta.url)(process.argv[2]);
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const rgb = (hex) => [0, 2, 4].map((i) => parseInt(hex.replace("#", "").slice(i, i + 2), 16) / 255);
const lab = (hex) => { const [r, g, b] = rgb(hex).map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]; };
const d = (a, b) => { const A = lab(a), B = lab(b); return 100 * Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]); };
const hue = (hex) => { const [, a, b] = lab(hex); return ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360; };
const lum = (hex) => { const [r, g, b] = rgb(hex).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const cr = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const LOOKS = { dark: { suffix: "Dark", grounds: ["#0c0d0e", "#111113", "#18191b"], fixed: { done: "#71d083", running: "#ffca16", stuck: "#ff9592", turn: "#9eb1ff" } },
  light: { suffix: "", grounds: ["#f9f9fb", "#fcfcfd"], fixed: { done: "#203c25", running: "#4f3422", stuck: "#641723", turn: "#395bc7" } } };
const SCALES = ["tomato", "ruby", "crimson", "pink", "plum", "purple", "violet", "iris", "blue", "cyan", "teal", "jade", "mint", "sky", "lime", "yellow", "orange", "brown", "bronze", "gold"];
const val = (look, scale, step) => radix[`${scale}${LOOKS[look].suffix}`][`${scale}${step}`];
for (const look of ["dark", "light"]) {
  const { grounds, fixed } = LOOKS[look];
  console.log(`== ${look}: step 11 of each scale: hue, worst contrast, nearest state color`);
  for (const s of SCALES) { const v = val(look, s, 11), near = Object.entries(fixed).map(([k, f]) => [d(v, f), k]).sort((a, b) => a[0] - b[0])[0];
    console.log(`${s.padEnd(8)} ${v}  hue ${hue(v).toFixed(0).padStart(3)}  ${Math.min(...grounds.map((g) => cr(v, g))).toFixed(2)}:1  ${near[1]} ${near[0].toFixed(1)}`); }
}
const FAMS = JSON.parse(process.argv[3] ?? "null") ?? [["pink", "plum", "purple", "violet"], ["cyan", "sky", "teal", "mint"], ["lime", "yellow"], ["bronze", "brown", "gold", "orange"]];
for (const look of ["dark", "light"]) {
  console.log(`== ${look}: inside each family, then the closest pair between families`);
  const v = (s) => val(look, s, 11);
  for (const f of FAMS) { const pairs = []; for (let i = 0; i < f.length; i++) for (let j = i + 1; j < f.length; j++) pairs.push(`${f[i]}~${f[j]} ${d(v(f[i]), v(f[j])).toFixed(1)}`); console.log("  " + pairs.join("  ")); }
  for (let a = 0; a < FAMS.length; a++) for (let b = a + 1; b < FAMS.length; b++) { const best = FAMS[a].flatMap((x) => FAMS[b].map((y) => [d(v(x), v(y)), `${x}~${y}`])).sort((p, q) => p[0] - q[0])[0]; console.log(`  family ${a + 1} and ${b + 1}: ${best[1]} ${best[0].toFixed(1)}`); }
}
