// L4 (ticket 3660): `compile` answers the code and a finding for each diagnostic the React Compiler reported, with its
// line counted in characters, and none for a view that compiles. `"use no memo"` does not hide a finding: the build
// fails on what the Compiler says, and nothing on top (ticket 3455). The views are fixed, one per Compiler case; the
// lines before a view are drawn, so the line count is checked past any text.
import { runsFor } from "@kampus/vitest";
import * as Arr from "effect/Array";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { compile } from "./compiler.ts";

const at = (text: string) =>
  Arr.map(compile("fabrika/a.tsx", text).findings, (f) => `${f.line} ${f.reason}`);

const CLEAN = Arr.join(
  [
    'import {useId} from "react";',
    "export const Tip = (props: {readonly text: string}) => {",
    "\tconst id = useId();",
    "\treturn <b id={id}>{props.text}</b>;",
    "};",
  ],
  "\n",
);

const REF_IN_RENDER = Arr.join(
  [
    'import {useRef} from "react";',
    "export const Tip = () => {",
    "\tconst r = useRef(1);",
    "\treturn <b>{r.current}</b>;",
    "};",
  ],
  "\n",
);

const NO_MEMO_REF_IN_RENDER = Arr.join(
  [
    'import {useRef} from "react";',
    "export const Tip = () => {",
    '\t"use no memo";',
    "\tconst r = useRef(1);",
    "\treturn <b>{r.current}</b>;",
    "};",
  ],
  "\n",
);

/** Comment lines of any text, none of which ends the comment or the line early. */
const prefix = fc.array(
  fc
    .string({ unit: "grapheme", maxLength: 40 })
    .filter((s) => !/[\n\r\u2028\u2029]/u.test(s))
    .map((s) => `// ${s}`),
  { maxLength: 6 },
);

const runs = { numRuns: runsFor({ fast: 30, full: 300 }) };

describe("L4: the compile step's findings", () => {
  it("scenario: a view that compiles has no finding, and its code", () => {
    const out = compile("fabrika/a.tsx", CLEAN);

    expect(out.findings).toEqual([]);
    expect(out.code).toContain("_c(");
  });

  it("scenario: a clock read in render is a finding at its line", () => {
    expect(at("export const Clock = () => <b>{Date.now()}</b>;")).toEqual([
      expect.stringMatching(/^1 Cannot call impure function during render/),
    ]);
  });

  it('a ref read in render is a finding at its line, past any text before it, with or without "use no memo"', () => {
    fc.assert(
      fc.property(
        prefix,
        fc.constantFrom([REF_IN_RENDER, 4] as const, [NO_MEMO_REF_IN_RENDER, 5] as const),
        (lines, [view, line]) => {
          expect(at(Arr.join([...lines, view], "\n"))).toEqual([
            `${lines.length + line} Cannot access refs during render`,
          ]);
        },
      ),
      { ...runs, examples: [[["// Görünüm: çok satırlı bir açıklama ✨"], [REF_IN_RENDER, 4]]] },
    );
  });

  it("scenario: compiles a dropped store value with no word, so one-store-hook must hold it", () => {
    const text = Arr.join(
      [
        "declare const useModel: (s: unknown) => number;",
        "declare const store: unknown;",
        "declare const shown: {readonly count: number};",
        "export const Frozen = () => {",
        "\tuseModel(store);",
        "\treturn <b>{shown.count}</b>;",
        "};",
      ],
      "\n",
    );

    expect(at(text)).toEqual([]);
  });
});
