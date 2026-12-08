// PROTOTYPE, throwaway, never merged. A script is a program: its declaration is made from its line. Its args are the
// `$names` it uses, each typed by where it goes; it takes no inputs; it answers `done` and `stopped`, each with the one
// shape its routes send there, plus the answers every step has. A friend's line uses it like any other program, and a
// checker in any language reads its declaration, since it is the same JSON.
import { check, type Checked, type Options } from "./check.ts";
import type { Strategy } from "../fits.ts";
import { type Loaded, load, type Published } from "../published.ts";
import { type Ty, write } from "../ty.ts";

const doc = (ty: Ty) => ({ schema: write(ty), defs: {} });

export const synthesize = (
  name: string,
  text: string,
  programs: ReadonlyMap<string, Loaded>,
  meta: { readonly by: string; readonly version: string },
  strategy: Strategy = "S5",
  opts: Partial<Options> = {},
): { readonly checked: Checked; readonly pub: Published; readonly loaded: Loaded } => {
  const checked = check(text, programs, { strategy, script: true, ...opts });
  const args: Ty = {
    k: "object",
    closed: true,
    fields: Object.fromEntries(Object.entries(checked.vars).map(([k, ty]) => [k, { ty, optional: false }])),
  };
  const end = (which: "done" | "stopped"): Ty => checked.ends[which][0]?.ty ?? { k: "object", fields: {}, closed: false };
  const pub: Published = {
    program: name,
    by: meta.by,
    version: meta.version,
    host: "fabsh",
    args: doc(args),
    inputs: {},
    outputs: { end: { cases: { done: doc(end("done")), stopped: doc(end("stopped")) }, answers: ["done", "stopped"] } },
  };
  return { checked, pub, loaded: load(pub) };
};
