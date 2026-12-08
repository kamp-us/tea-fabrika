// PROTOTYPE, throwaway, never merged. The grader's notion of "the same flow" (D127, flow-normalform.md P2 and P3): flow
// data with its names taken out. Steps and gates are renamed by color refinement (a node's color comes from what it runs
// and what it is wired to), and the classes refinement cannot split are resolved by trying every order, so the result
// does not depend on the names a model chose or on the order it wrote statements, routes or sends in.
//
// What counts as the same: a plain `-> stopped` (no map, no cap, no key list) is dropped, since it only says out loud
// what an unrouted answer does. Sends to one step keep their written order. Everything else is kept, including which
// step is the first statement (`start`).
import { createHash } from "node:crypto";
import type { FlowData, Send } from "./check.ts";

/** RFC 8785 style: object keys sorted by UTF-16 code units. */
export const jcs = (x: unknown): string => {
  if (Array.isArray(x)) return `[${x.map(jcs).join(",")}]`;
  if (x && typeof x === "object") return `{${Object.keys(x).sort().map((k) => `${JSON.stringify(k)}:${jcs((x as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(x);
};
export const sha = (s: string): string => createHash("sha256").update(s, "utf8").digest("hex").slice(0, 12);

const stepOf = (to: string) => to.split(".")[0]!.replace(/\[.*$/, "");
const plainStopped = (s: Send) => s.to === "stopped" && s.map === undefined && s.max === undefined && s.each === undefined;
const sendsNorm = (ss: ReadonlyArray<Send>): Send[] =>
  ss.filter((s) => !plainStopped(s)).map((s, i) => [s, i] as const).sort(([a, i], [b, j]) => (stepOf(a.to) < stepOf(b.to) ? -1 : stepOf(a.to) > stepOf(b.to) ? 1 : i - j)).map(([s]) => s);
const onNorm = (on: Readonly<Record<string, ReadonlyArray<Send>>>) =>
  Object.fromEntries(Object.entries(on).map(([c, ss]) => [c, sendsNorm(ss)] as const).filter(([, ss]) => ss.length > 0));

/** Sorted, with plain `-> stopped` dropped. Names are still in. */
const normalize = (f: FlowData) => ({
  start: f.start,
  uses: f.uses,
  ...(f.args ? { args: f.args } : {}),
  steps: Object.fromEntries(Object.entries(f.steps).map(([n, s]) => [n, { ...s, on: onNorm(s.on) }])),
  gates: f.gates.map((g) => ({ ...g, of: [...g.of].sort(), on: onNorm(g.on) })).sort((a, b) => (a.name < b.name ? -1 : 1)),
  joins: f.joins.map((j) => ({ when: [...j.when].sort(), to: sendsNorm(j.to) })).sort((a, b) => (jcs(a) < jcs(b) ? -1 : 1)),
});

const renameTo = (to: string, m: Map<string, string>) => {
  const [h, ...t] = to.split(".");
  const base = h!.replace(/\[.*$/, "");
  const suf = h!.slice(base.length);
  return m.has(base) ? [m.get(base)! + suf, ...t].join(".") : to;
};
const renameOf = (o: string, m: Map<string, string>) => { const b = o.replace(/\[.*$/, ""); return m.has(b) ? m.get(b)! + o.slice(b.length) : o; };
const renameMap = (x: unknown, m: Map<string, string>): unknown =>
  Array.isArray(x) ? x.map((y) => renameMap(y, m))
    : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === "path" && Array.isArray(v) && typeof v[0] === "string" && m.has(v[0]) ? [m.get(v[0])!, ...v.slice(1)] : renameMap(v, m)]))
      : x;
const renameSend = (s: Send, m: Map<string, string>): Send => ({ ...s, to: renameTo(s.to, m), ...(s.map ? { map: renameMap(s.map, m) as Record<string, unknown> } : {}) });
const renameOn = (on: Readonly<Record<string, ReadonlyArray<Send>>>, m: Map<string, string>) =>
  Object.fromEntries(Object.entries(on).map(([c, ss]) => [c, ss.map((s) => renameSend(s, m))]));

const applyRename = (f: FlowData, m: Map<string, string>): FlowData => ({
  ...f,
  start: m.get(f.start) ?? f.start,
  steps: Object.fromEntries(Object.entries(f.steps).map(([n, s]) => [m.get(n) ?? n, { ...s, on: renameOn(s.on, m) }])),
  gates: f.gates.map((g) => ({ ...g, name: m.get(g.name) ?? g.name, of: g.of.map((o) => renameOf(o, m)), on: renameOn(g.on, m) })),
  joins: f.joins.map((j) => ({ ...j, when: j.when.map((w) => { const [s, ...c] = w.split("."); return [m.get(s!) ?? s, ...c].join("."); }), to: j.to.map((s) => renameSend(s, m)) })),
}) as FlowData;

/** Color of each step and gate: what it is, then what it sends to and what sends to it, repeated until it settles. */
const refine = (f: FlowData): { names: string[]; color: Map<string, string> } => {
  const names = [...Object.keys(f.steps), ...f.gates.map((g) => g.name)];
  const init = new Map<string, string>();
  for (const [n, s] of Object.entries(f.steps)) init.set(n, sha(jcs(["step", s.run, s.args, s.family ?? null, n === f.start])));
  for (const g of f.gates) init.set(g.name, sha(jcs(["gate", g.kind, g.n ?? null, g.answer ?? null, g.stopOpen])));
  const outs = (n: string) => {
    const on = f.steps[n]?.on ?? f.gates.find((g) => g.name === n)?.on ?? {};
    return Object.entries(on).flatMap(([c, ss]) => ss.filter((s) => !plainStopped(s)).map((s) => ({ c, dst: stepOf(s.to), input: s.to.split(".")[1] ?? "", map: s.map, max: s.max, each: s.each })));
  };
  const members = (g: string) => f.gates.find((x) => x.name === g)!.of.map((o) => stepOf(o));
  // joins have no name: a step that waits in one carries the sorted set of the others it waits with
  const joinOf = (n: string, color: Map<string, string>) =>
    f.joins.filter((j) => j.when.some((w) => w.split(".")[0] === n)).map((j) => jcs(j.when.map((w) => [color.get(w.split(".")[0]!) ?? w, w.split(".")[1]]).sort()));
  let color = init;
  for (let round = 0; round < names.length + 1; round++) {
    const next = new Map<string, string>();
    for (const n of names) {
      const o = outs(n).map((e) => jcs([e.c, e.input, e.map ?? null, e.max ?? null, e.each ?? null, color.get(e.dst) ?? e.dst]));
      const i: string[] = [];
      for (const m of names) for (const e of outs(m)) if (e.dst === n) i.push(jcs([e.c, e.input, e.map ?? null, e.max ?? null, color.get(m)]));
      const mem = f.gates.some((g) => g.name === n) ? members(n).map((x) => color.get(x)).sort() : [];
      const gin = f.gates.filter((g) => members(g.name).includes(n)).map((g) => color.get(g.name)!);
      next.set(n, sha(jcs([color.get(n), o.sort(), i.sort(), mem, gin.sort(), joinOf(n, color).sort()])));
    }
    color = next;
  }
  return { names, color };
};

const perms = <T,>(xs: T[]): T[][] => (xs.length <= 1 ? [xs] : xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p])));

/** The text two flows share exactly when they are the same flow up to step names and statement order. */
export const shape = (f: FlowData): string => {
  const { names, color } = refine(f);
  const groups = new Map<string, string[]>();
  for (const n of names) groups.set(color.get(n)!, [...(groups.get(color.get(n)!) ?? []), n]);
  const keys = [...groups.keys()].sort();
  let best: string | undefined;
  const rec = (i: number, acc: string[][]) => {
    if (i === keys.length) {
      const m = new Map<string, string>();
      let k = 0;
      for (const g of acc) for (const n of g) m.set(n, `n${k++}`);
      const s = jcs(normalize(applyRename(f, m)));
      if (best === undefined || s < best) best = s;
      return;
    }
    const g = groups.get(keys[i]!)!;
    for (const p of g.length > 6 ? [g] : perms(g)) rec(i + 1, [...acc, p]);
  };
  rec(0, []);
  return best!;
};
