// Ticket 1926: reading and writing a Markdown file's frontmatter against a Schema. Law F1 under S2, S3 and S3 date, S4 and S5 here.
//
// The laws run in five files by law group, so each group runs in its own worker (ticket 2813): Frontmatter.test.ts holds F1 under S1
// over the data, F1 over the long fixed pieces, W1, F9 and F10; Frontmatter.split.test.ts F1 under S1 over the bodies, F3, F3 over the
// long fixed pieces, and F4; Frontmatter.shapes.test.ts F1 under S2 to S5; Frontmatter.form.test.ts F2 and F11, each also over the long
// fixed pieces, F12 and F2's anchor check; Frontmatter.refused.test.ts F5 and F6, each also over the long fixed pieces, F7, F8 and F13.
// Their shared helpers are in Frontmatter.checks.test-support.ts.
import { it } from "@effect/vitest";

import { inShape, runs, SHAPES } from "./Frontmatter.checks.test-support.ts";
import * as Support from "./Frontmatter.test-support.ts";

// F1. Plants, each one wrong rule in Frontmatter.ts (run once, never kept):
//  read under yaml-1.1: `yes` reads back true, (h) red; write under failsafe: 87 comes back as text, S2 red;
//  rebuild the body from lines split on a lone \r too, (c) and (u) red; take the last fence, not the next, (t) red;
//  trim the body, (a) and (b) red; replace lone surrogates before writing, (f) red; key the map by key.toLowerCase(), (m) red.
for (const shape of SHAPES) {
  it.effect.prop(
    `F1 write then read gives the same data and body, for every group of input under ${shape.name}`,
    { run: Support.run },
    ({ run }) => inShape(shape, run, false),
    runs(300),
  );
}
