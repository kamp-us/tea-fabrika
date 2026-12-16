// Pick four shades for each of four families, from Radix steps that pass 4.5:1, as far apart as they can be.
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
const chroma = (hex) => { const [, a, b] = lab(hex); return 100 * Math.hypot(a, b); };
const LOOKS = { dark: { suffix: "Dark", grounds: ["#0c0d0e", "#111113", "#18191b"], fixed: { done: "#71d083", running: "#ffca16", stuck: "#ff9592", turn: "#9eb1ff", text: "#edeef0", faint: "#b3b8be" } },
  light: { suffix: "", grounds: ["#f9f9fb", "#fcfcfd"], fixed: { done: "#203c25", running: "#4f3422", stuck: "#641723", turn: "#395bc7", text: "#1c2024", faint: "#60646c" } } };
// the first scale of a family is the person's own, at step 11
const FAMS = { 1: ["pink", "plum", "purple", "violet", "crimson"], 2: ["sky", "cyan", "teal", "mint", "jade", "blue"], 3: ["orange", "brown", "bronze", "gold"], 4: ["lime", "yellow"] };
const STEPS = [9, 10, 11, 12], FLOOR = 4.5, AWAY = 5, MINC = 4; // AWAY: how far from a state color, your turn and plain text. MINC: enough hue left to read as a color
const out = {};
for (const look of ["dark", "light"]) {
  const { suffix, grounds, fixed } = LOOKS[look]; out[look] = {};
  console.log(`== ${look}`);
  for (const [n, scales] of Object.entries(FAMS)) {
    const cands = scales.flatMap((s) => STEPS.map((st) => ({ id: `${s}.${st}`, v: radix[`${s}${suffix}`][`${s}${st}`] })))
      .filter((c) => Math.min(...grounds.map((g) => cr(c.v, g))) >= FLOOR && Math.min(...Object.values(fixed).map((f) => d(c.v, f))) >= AWAY && chroma(c.v) >= MINC);
    const own = cands.find((c) => c.id === `${scales[0]}.11`); let best = null;
    const rest = cands.filter((c) => c !== own);
    for (let i = 0; i < rest.length; i++) for (let j = i + 1; j < rest.length; j++) for (let k = j + 1; k < rest.length; k++) {
      const set = [own, rest[i], rest[j], rest[k]]; let m = Infinity;
      for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) m = Math.min(m, d(set[a].v, set[b].v));
      if (!best || m > best.m) best = { m, set };
    }
    if (!own || !best) { console.log(`family ${n}: not enough colors pass (${cands.map((c) => c.id).join(" ")})`); continue; }
    out[look][n] = best.set;
    console.log(`family ${n}: ${best.set.map((c) => `${c.id} ${c.v}`).join("  ")}   closest two inside: ${best.m.toFixed(1)}   (${cands.length} passed)`);
  }
  const ns = Object.keys(out[look]);
  for (let a = 0; a < ns.length; a++) for (let b = a + 1; b < ns.length; b++) { const best = out[look][ns[a]].flatMap((x) => out[look][ns[b]].map((y) => [d(x.v, y.v), `${x.id}~${y.id}`])).sort((p, q) => p[0] - q[0])[0]; console.log(`  family ${ns[a]} and ${ns[b]}, closest: ${best[1]} ${best[0].toFixed(1)}`); }
}
console.log(JSON.stringify(Object.fromEntries(Object.entries(out).map(([look, f]) => [look, Object.fromEntries(Object.entries(f).map(([n, set]) => [n, set.map((c) => [c.id, c.v])]))]))));
