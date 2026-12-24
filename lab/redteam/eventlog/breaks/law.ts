/**
 * How a counterexample is written here. `broken` states what was observed and what the law asks for.
 * By default the test passes while the prototype shows the wrong result, so the suite says "still broken as reported".
 * With RED=1 it asserts the law instead, so a third person sees the failure:
 *
 *   cd lab && RED=1 npx vitest run redteam/eventlog/breaks
 */
import { expect } from "vitest";

export const broken = <A>(actual: A, { law, observed }: { readonly law: A; readonly observed: A }): void => {
  expect(observed).not.toEqual(law);
  expect(actual).toEqual(process.env["RED"] === "1" ? law : observed);
};
