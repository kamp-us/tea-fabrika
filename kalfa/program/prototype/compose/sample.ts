// PROTOTYPE, throwaway, never merged. The ground truth for a route, found by running it, not by reading types: make
// small values the sender's declaration allows (every case, each optional field there and not, each enum value, the
// ends of each range), apply the line's mapping, and hand each to the receiver. A TypeScript receiver decodes with
// Effect's own decoder; a Python receiver, which we cannot run here, with `validate` on its JSON Schema.
// The small-scope idea: most mismatches show on small values (Jackson, Software Abstractions, 2006).
import { Exit, Schema } from "effect";
import type { Expr, Mapping, Word } from "../fabsh/parse.ts";
import type { Resolved } from "./check.ts";
import type { Ty } from "./ty.ts";

const KNOWN_PATTERNS: Readonly<Record<string, string>> = { "^[0-9a-f]{40}$": "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2" };

/** Small values a type allows. Each field varies alone around a base value, so the count stays linear. */
export const samples = (ty: Ty): Array<unknown> => {
  switch (ty.k) {
    case "string":
      if (ty.values) return [...ty.values];
      if (ty.pattern) return [KNOWN_PATTERNS[ty.pattern] ?? "x"];
      return ["x"];
    case "number": {
      const base = ty.integer ? [0, 7, -1] : [0, 1.5, -1];
      const inRange = base.filter((n) => (ty.min === undefined || n >= ty.min) && (ty.max === undefined || n <= ty.max));
      const ends = [ty.min, ty.max].filter((n): n is number => n !== undefined);
      return [...new Set([...inRange, ...ends])];
    }
    case "boolean":
      return [true, false];
    case "null":
      return [null];
    case "array":
      return [[], ...samples(ty.items).slice(0, 3).map((x) => [x])];
    case "map":
      return [{}, ...samples(ty.values).slice(0, 2).map((x) => ({ k: x }))];
    case "or":
      return ty.of.flatMap(samples);
    case "union":
      return Object.entries(ty.cases).flatMap(([k, c]) => samples(c).map((v) => ({ [ty.tag]: k, ...(v as object) })));
    case "opaque":
      return [];
    case "object": {
      const entries = Object.entries(ty.fields);
      const base: Record<string, unknown> = {};
      for (const [k, f] of entries) {
        const s = samples(f.ty);
        if (s.length) base[k] = s[0];
      }
      const out: Array<Record<string, unknown>> = [base];
      for (const [k, f] of entries) {
        for (const s of samples(f.ty).slice(1)) out.push({ ...base, [k]: s });
        if (f.optional) {
          const { [k]: _, ...without } = base;
          out.push(without);
        }
      }
      return out;
    }
  }
};

export type Failure = { readonly kind: "shape" | "refine"; readonly path: string; readonly why: string };

/** Does a value fit a type? A refine failure is a pattern, a range or a fraction; anything else is shape. */
export const validate = (ty: Ty, v: unknown, path = "it"): Failure | undefined => {
  const shape = (why: string): Failure => ({ kind: "shape", path, why });
  switch (ty.k) {
    case "string":
      if (typeof v !== "string") return shape("not a string");
      if (ty.values && !ty.values.includes(v)) return shape(`${JSON.stringify(v)} is not one of ${ty.values.join(", ")}`);
      if (ty.pattern && !new RegExp(ty.pattern).test(v)) return { kind: "refine", path, why: `${JSON.stringify(v)} does not match /${ty.pattern}/` };
      return undefined;
    case "number":
      if (typeof v !== "number") return shape("not a number");
      if (ty.integer && !Number.isInteger(v)) return { kind: "refine", path, why: `${v} is not whole` };
      if ((ty.min !== undefined && v < ty.min) || (ty.max !== undefined && v > ty.max)) return { kind: "refine", path, why: `${v} is out of range` };
      return undefined;
    case "boolean":
      return typeof v === "boolean" ? undefined : shape("not a boolean");
    case "null":
      return v === null ? undefined : shape("not null");
    case "array":
      if (!Array.isArray(v)) return shape("not a list");
      for (const [i, x] of v.entries()) {
        const f = validate(ty.items, x, `${path}[${i}]`);
        if (f) return f;
      }
      return undefined;
    case "map":
      if (typeof v !== "object" || v === null) return shape("not an object");
      for (const [k, x] of Object.entries(v)) {
        const f = validate(ty.values, x, `${path}.${k}`);
        if (f) return f;
      }
      return undefined;
    case "or": {
      const fails = ty.of.map((t) => validate(t, v, path));
      return fails.some((f) => f === undefined) ? undefined : (fails.find((f) => f?.kind === "refine") ?? fails[0]);
    }
    case "union": {
      if (typeof v !== "object" || v === null) return shape("not an object");
      const tag = (v as Record<string, unknown>)[ty.tag];
      const c = typeof tag === "string" ? ty.cases[tag] : undefined;
      if (c === undefined) return shape(`case ${String(tag)} is not taken`);
      const { [ty.tag]: _, ...rest } = v as Record<string, unknown>;
      return validate(c, rest, `${path}(${tag})`);
    }
    case "opaque":
      return undefined;
    case "object": {
      if (typeof v !== "object" || v === null || Array.isArray(v)) return shape("not an object");
      const o = v as Record<string, unknown>;
      for (const [k, f] of Object.entries(ty.fields)) {
        if (!(k in o)) {
          if (f.optional) continue;
          return shape(`${k} is missing`);
        }
        const r = validate(f.ty, o[k], path === "it" ? k : `${path}.${k}`);
        if (r) return r;
      }
      if (ty.closed) {
        const extra = Object.keys(o).filter((k) => k !== "_tag" && !(k in ty.fields));
        if (extra.length) return shape(`it has ${extra.join(", ")}, and takes no other fields`);
      }
      return undefined;
    }
  }
};

// ── a mapping, run on a value ──────────────────────────────────────────────

const evaluate = (e: Expr, scope: Record<string, unknown>, join: boolean, vars: Readonly<Record<string, unknown>>): unknown => {
  switch (e._tag) {
    case "text":
      return e.word.text;
    case "number":
      return Number(e.word.text);
    case "var":
      return vars[e.name.text];
    case "list":
      return e.items.map((x) => evaluate(x, scope, join, vars));
    case "record":
      return build(e.map, scope, join);
    case "path": {
      const parts = join ? e.parts.slice(1) : e.parts;
      const start = join ? scope[(e.parts[0] as Word).text] : scope;
      const walk = (cur: unknown, rest: ReadonlyArray<Word | { readonly each: unknown }>): unknown => {
        if (rest.length === 0) return cur;
        const [p, ...more] = rest;
        if ("each" in p!) return Array.isArray(cur) ? cur.map((x) => walk(x, more)) : undefined;
        return walk((cur as Record<string, unknown> | undefined)?.[p!.text], more);
      };
      return walk(start, parts);
    }
  }
};

const build = (map: Mapping, scope: Record<string, unknown>, join: boolean): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const { name, expr } of map.fields) {
    const v = evaluate(expr, scope, join, {});
    if (v !== undefined) out[name.text] = v;
  }
  return out;
};

const apply = (map: Mapping | undefined, scope: Record<string, unknown>, join: boolean): Record<string, unknown> => {
  if (map === undefined) {
    const { _tag, ...rest } = (join ? Object.values(scope)[0] : scope) as Record<string, unknown>;
    return rest;
  }
  return build(map, scope, join);
};

// ── the truth of one route ─────────────────────────────────────────────────

export interface RouteTruth {
  readonly worst: "ok" | "refine" | "shape";
  readonly tried: number;
  readonly failure?: Failure & { readonly sent: unknown };
  /** For a TypeScript receiver: how often Effect's decoder and `validate` disagreed. Should be 0. */
  readonly disagreements: number;
}

export const truthOf = (route: Resolved): RouteTruth => {
  if (route.to._tag !== "input") return { worst: "ok", tried: 0, disagreements: 0 };
  const { ty, input, program } = route.to;
  const effect = program.effectInputs?.[input];
  // one scope per sample: for a join, the arms' samples side by side
  const perArm = route.from.map((a) => samples(a.ty));
  const count = Math.max(...perArm.map((s) => s.length));
  let worst: RouteTruth["worst"] = "ok";
  let failure: RouteTruth["failure"];
  let disagreements = 0;
  for (let i = 0; i < count; i++) {
    const scope: Record<string, unknown> = route.join
      ? Object.fromEntries(route.from.map((a, j) => [a.step, perArm[j]![i % perArm[j]!.length]]))
      : (perArm[0]![i] as Record<string, unknown>);
    const sent = apply(route.map, scope, route.join);
    const f = validate(ty, sent);
    if (effect) {
      const decoded = Schema.decodeUnknownExit(effect as Schema.Codec<unknown, unknown>)({ ...sent, _tag: input });
      if (Exit.isSuccess(decoded) !== (f === undefined)) disagreements++;
    }
    if (f && (worst === "ok" || (worst === "refine" && f.kind === "shape"))) {
      worst = f.kind;
      failure = { ...f, sent };
    }
  }
  return { worst, tried: count, ...(failure ? { failure } : {}), disagreements };
};
