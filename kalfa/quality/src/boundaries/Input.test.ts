import { readFileSync } from "node:fs";

import { expect, it } from "@effect/vitest";
import * as fc from "fast-check";

import { runsFor } from "../vitest/Depth.ts";
import { assemble } from "./Input.ts";

const root = {
  path: "boundary-rules.json",
  text: readFileSync(new URL("../../../../boundary-rules.json", import.meta.url), "utf8"),
};
const name = fc.stringMatching(/^[a-z][a-z0-9]{0,12}$/);

it("adds only the declared rows and keeps every root value", () => {
  const rules = JSON.parse(root.text);
  expect(Object.keys(rules.libraries).length).toBeGreaterThan(0);
  expect(assemble(root, [])).toEqual(rules);
  fc.assert(
    fc.property(name, name, (a, b) => {
      const first = { type: `first-${a}`, imports: [`second-${b}`], pure: false };
      const second = { type: `second-${b}`, imports: ["design"], pure: true };
      const aDir = `kalfa/first-${a}`;
      const bDir = `fabrika/packages/second-${b}`;
      const local = [
        { dir: aDir, path: `${aDir}/boundary-rules.json`, text: JSON.stringify(first) },
        { dir: bDir, path: `${bDir}/boundary-rules.json`, text: JSON.stringify(second) },
      ];
      const expected = {
        ...rules,
        libraries: { ...rules.libraries, [aDir]: first.type, [bDir]: second.type },
        libraryTypes: {
          ...rules.libraryTypes,
          [first.type]: { imports: first.imports, pure: first.pure },
          [second.type]: { imports: second.imports, pure: second.pure },
        },
      };
      expect(assemble(root, local)).toEqual(expected);
      expect(assemble(root, local.toReversed())).toEqual(expected);
    }),
    { numRuns: runsFor({ fast: 10, full: 50 }) },
  );
});

it("format: valid JSON uses JSON's whitespace and key spelling", () => {
  const text =
    '{\r"libraryRoots"\r:\r["kalfa"],"libraries":{},"libraryTypes":{},"other":[{"a\\/b":1,"a\\\\/b":2,"\\ud800":3,"\u2028":4}]}';
  expect(assemble({ ...root, text }, [])).toEqual(JSON.parse(text));
});

it("t3665 scratch: a library root holding a space is refused", () => {
  const rules = JSON.parse(root.text);
  const text = JSON.stringify({ ...rules, libraryRoots: ["has space"] });
  expect(() => assemble({ ...root, text }, [])).toThrow();
});
