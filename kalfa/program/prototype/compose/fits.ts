// PROTOTYPE, throwaway, never merged. Does a value fit an input? Five ways to answer, one function each way:
//
//   S1 field names, shallow   Today's fabsh check: every field the input needs is there, by name, with the same rough
//                              kind (string, number, list, object). It never looks inside, at optional or at enums.
//   S2 nominal where named    Go's rule: a type that has a name (an Effect `identifier`, a `$defs` entry) fits only a
//                              type with the same name, trusted without a look inside. Unnamed parts compare as S3.
//   S3 structural, deep       TypeScript's and JSON Schema's rule: subtyping on the whole shape. Extra fields are fine
//                              unless the input is closed; optional, enums, union cases, lists and nesting are checked.
//   S4 S3 + mapping           S3, and the line may map fields by hand: `-> b.fix { head: sha }`. (The mapping is
//                              typed in check.ts; here S4 is S3.)
//   S5 S4 + meanings          S4, and a leaf's `format` is its meaning (git.commit, money.usd): two meanings that
//                              differ do not fit. A meaning only one side states is a warning, not an error.
//
// A mismatch has a kind, which says what the checker does with it:
//   shape       an error: some value the sender may send is one the receiver refuses
//   refine      a warning: a pattern, a range or integer-vs-number the checker does not compare across languages;
//               the receiver's decoder checks it when the message arrives, and blames the route (hybrid checking)
//   meaning     an error (S5): the value means something else
//   unchecked   a warning (S5): the receiver states a meaning the sender does not
//   name        an error (S2): two named types with different names
//   unreadable  an error: a schema outside the part the checker reads
import type { Ty } from "./ty.ts";
import { show } from "./ty.ts";

export type Strategy = "S1" | "S2" | "S3" | "S4" | "S5";
export const STRATEGIES: ReadonlyArray<Strategy> = ["S1", "S2", "S3", "S4", "S5"];

export type MismatchKind = "shape" | "refine" | "meaning" | "unchecked" | "name" | "unreadable";

export interface Mismatch {
  readonly kind: MismatchKind;
  /** Where, inside the value: `comments[].line`; empty for the value itself. */
  readonly path: string;
  readonly says: string;
}

export const isError = (m: Mismatch) => m.kind !== "refine" && m.kind !== "unchecked";

export const fits = (value: Ty, input: Ty, strategy: Strategy): Array<Mismatch> =>
  strategy === "S1" ? shallow(value, input) : deep(value, input, strategy, "");

// ── S1 ─────────────────────────────────────────────────────────────────────

const rough = (ty: Ty): string => {
  switch (ty.k) {
    case "array":
      return `${rough(ty.items)}[]`;
    case "number":
      return "number";
    default:
      return ty.k;
  }
};

const shallow = (value: Ty, input: Ty): Array<Mismatch> => {
  if (input.k !== "object" || value.k !== "object") {
    return rough(value) === rough(input) ? [] : [{ kind: "shape", path: "", says: `is ${rough(value)}, not ${rough(input)}` }];
  }
  const out: Array<Mismatch> = [];
  for (const [name, f] of Object.entries(input.fields)) {
    if (f.optional) continue;
    const v = value.fields[name];
    if (v === undefined) out.push({ kind: "shape", path: name, says: `has no ${name}` });
    else if (rough(v.ty) !== rough(f.ty)) out.push({ kind: "shape", path: name, says: `${name} is ${rough(v.ty)}, not ${rough(f.ty)}` });
  }
  return out;
};

// ── S2 to S5 ───────────────────────────────────────────────────────────────

const at = (path: string, more: string) => (path === "" ? more : more.startsWith("[") ? `${path}${more}` : `${path}.${more}`);
const where = (path: string) => (path === "" ? "it" : path);

const deep = (v: Ty, i: Ty, s: Strategy, path: string): Array<Mismatch> => {
  if (s === "S2" && (v.name !== undefined || i.name !== undefined)) {
    if (v.name === i.name) return []; // trusted by name, never looked inside
    return [
      {
        kind: "name",
        path,
        says: `${where(path)} is ${v.name ? `a ${v.name}` : "an unnamed type"}, and the input needs ${i.name ? `a ${i.name}` : "an unnamed type"}`,
      },
    ];
  }
  if (i.k === "opaque") return [{ kind: "unreadable", path, says: `the input's ${where(path)} cannot be read: ${i.why}` }];
  if (v.k === "opaque") return [{ kind: "unreadable", path, says: `the value's ${where(path)} cannot be read: ${v.why}` }];

  // a value that may be one of several types: each of them must fit
  if (v.k === "or") return v.of.flatMap((m) => deep(m, i, s, path));
  // an input that takes one of several types: the value must fit one of them
  if (i.k === "or") {
    const tries = i.of.map((m) => deep(v, m, s, path));
    const clean = tries.find((t) => t.every((m) => !isError(m)));
    if (clean) return clean;
    return [{ kind: "shape", path, says: `${where(path)} is ${show(v)}, which fits none of ${show(i)}` }];
  }

  if (v.k !== i.k && !(v.k === "number" && i.k === "number")) {
    return [{ kind: "shape", path, says: `${where(path)} is ${show(v)}, not ${show(i)}` }];
  }

  const meaning = (vm?: string, im?: string): Array<Mismatch> => {
    if (s !== "S5" || im === undefined) return [];
    if (vm === undefined) return [{ kind: "unchecked", path, says: `the input says ${where(path)} is a ${im}; the value does not say what it is` }];
    return vm === im ? [] : [{ kind: "meaning", path, says: `${where(path)} is a ${vm}, and the input needs a ${im}` }];
  };

  switch (i.k) {
    case "string": {
      if (v.k !== "string") break;
      const out = meaning(v.meaning, i.meaning);
      if (i.values) {
        const outside = v.values ? v.values.filter((x) => !i.values!.includes(x)) : undefined;
        if (outside === undefined) {
          out.push({ kind: "shape", path, says: `${where(path)} may be any string; the input takes only ${i.values.map((x) => JSON.stringify(x)).join(", ")}` });
        } else if (outside.length) {
          out.push({ kind: "shape", path, says: `${where(path)} may be ${outside.map((x) => JSON.stringify(x)).join(" or ")}, which the input does not take` });
        }
      }
      if (i.pattern !== undefined && v.pattern !== i.pattern) {
        const re = new RegExp(i.pattern);
        const misses = v.values?.filter((x) => !re.test(x));
        if (misses === undefined) {
          out.push({ kind: "refine", path, says: `the input checks ${where(path)} against /${i.pattern}/ on arrival; the value does not promise it` });
        } else if (misses.length) {
          out.push({ kind: "shape", path, says: `${where(path)} may be ${misses.map((x) => JSON.stringify(x)).join(" or ")}, which does not match /${i.pattern}/` });
        }
      }
      return out;
    }
    case "number": {
      if (v.k !== "number") break;
      const out = meaning(v.meaning, i.meaning);
      if (i.integer && !v.integer) out.push({ kind: "refine", path, says: `the input takes whole numbers only; ${where(path)} may have a fraction` });
      const below = i.min !== undefined && (v.min === undefined || v.min < i.min);
      const above = i.max !== undefined && (v.max === undefined || v.max > i.max);
      if (below || above) {
        out.push({ kind: "refine", path, says: `the input takes ${where(path)} in ${i.min ?? ""}..${i.max ?? ""}; the value does not promise it` });
      }
      return out;
    }
    case "boolean":
    case "null":
      return [];
    case "array":
      if (v.k !== "array") break;
      return deep(v.items, i.items, s, at(path, "[]"));
    case "map":
      if (v.k !== "map") break;
      return deep(v.values, i.values, s, at(path, "{}"));
    case "object": {
      if (v.k !== "object") break;
      const out: Array<Mismatch> = [];
      for (const [name, f] of Object.entries(i.fields)) {
        const vf = v.fields[name];
        const p = at(path, name);
        if (vf === undefined) {
          if (!f.optional) out.push({ kind: "shape", path: p, says: `the input needs ${p}, and the value has no ${p}` });
          continue;
        }
        if (vf.optional && !f.optional) out.push({ kind: "shape", path: p, says: `the input needs ${p}, and the value may leave it out` });
        out.push(...deep(vf.ty, f.ty, s, p));
      }
      if (i.closed) {
        for (const name of Object.keys(v.fields)) {
          if (!(name in i.fields)) out.push({ kind: "shape", path: at(path, name), says: `the input takes no other fields, and the value has ${at(path, name)}` });
        }
      }
      return out;
    }
    case "union": {
      if (v.k !== "union") break;
      if (v.tag !== i.tag) return [{ kind: "shape", path, says: `${where(path)} is tagged by \`${v.tag}\`, and the input reads \`${i.tag}\`` }];
      const out: Array<Mismatch> = [];
      for (const [kase, vc] of Object.entries(v.cases)) {
        const ic = i.cases[kase];
        if (ic === undefined) out.push({ kind: "shape", path, says: `${where(path)} may be \`${kase}\`, which the input does not take` });
        else out.push(...deep(vc, ic, s, at(path, `(${kase})`)));
      }
      return out;
    }
  }
  return [{ kind: "shape", path, says: `${where(path)} is ${show(v)}, not ${show(i)}` }];
};
