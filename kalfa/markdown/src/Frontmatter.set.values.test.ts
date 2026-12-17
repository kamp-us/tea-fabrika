// Ticket 1927: setting values in a Markdown file's frontmatter and keeping every other byte. Laws E2 and E3 for classes m to v, and E3 under typed Schemas, here.
//
// The laws run in five files by law group, so each group runs in its own worker (ticket 2813): Frontmatter.set.test.ts holds E1, E2 and E3
// for classes a to l, and E2 and E3 over the wide cases; Frontmatter.set.values.test.ts E2 and E3 for classes m to v, and E3 under S2, S3
// and S5; Frontmatter.set.body.test.ts E4, E7 and E8; Frontmatter.set.lines.test.ts E6; Frontmatter.set.written.test.ts E5 and E9. Their
// shared helpers are in Frontmatter.set.checks.test-support.ts.
//
// Each plant below is one wrong rule in Frontmatter.ts, run once by hand against a copy of the product and never kept.
import { it } from "@effect/vitest";
import { strictEqual } from "@effect/vitest/utils";
import { Effect } from "effect";

import {
  keepsBytes,
  labeled,
  PARTS,
  readsBack,
  runs,
} from "./Frontmatter.set.checks.test-support.ts";
import * as Support from "./Frontmatter.set.test-support.ts";
import * as Base from "./Frontmatter.test-support.ts";

// E2. Plants, each one wrong rule in Frontmatter.ts (run once, never kept): start a later-line value's text at the end of its key's `:`, so
// `  # note` goes, (h) red; end a value's text at yaml's node end, so ` # c` goes, (i) red; rebuild the frontmatter from the pairs' own texts, so
// comment and blank lines go, (j) red. The other classes' plants are E3's.
// Each group of classes is a law of its own with 300 runs (Support.CASE_GROUPS), so a law holds a third of a run's work.
for (const group of Support.CASE_GROUPS.slice(1)) {
  for (const part of PARTS) {
    it.effect.prop(
      `E2 every other byte kept: only each changed value's text is replaced and the new keys' lines are added at the end, for ${group.name}, part ${part} of ${PARTS.length}`,
      { run: Base.run },
      ({ run }) => keepsBytes(Support.groupCases(run, group), group.classes),
      runs(100),
    );
  }
}

// E3. Plants: end a value's text at its first space, (a) red; for a quoted value, end its text at its start plus its read text's length, (b) red;
// for a block scalar, end its text at the end of its header line, (c) red (the plan's wording, before its last line break, gives the same bytes
// in every place a block scalar's new text goes, so that plant stays green: see the report); for a flow collection, end its text at its first `]` or `}`, (d) red;
// write a new map at a compact list's column with no added indent, (e) red; end a block map's text at the end of its first line, (f) red; insert at
// an empty value's place with no space, (g) red; start a value's text after its tag or anchor, (k) red; find a key by its source text, not its read
// text, (l) red; put new keys at column 0, (m) red; append a new key as a new line in a flow top map, (n) red; take new keys' column from the first
// pair and fail when there is none (not for a flow map), (p) red; write a new text plain when the old value was plain `old`, (q) red; skip a key the file lacks, (u) red; apply
// the edits from the first offset to the last without moving later ones when two to five values change, (v) red.
for (const group of Support.CASE_GROUPS.slice(1)) {
  for (const part of PARTS) {
    it.effect.prop(
      `E3 it reads back: the answer reads as the old data with the set values over it, for ${group.name}, part ${part} of ${PARTS.length}`,
      { run: Base.run },
      ({ run }) => readsBack(Support.groupCases(run, group), group.classes),
      runs(100),
    );
  }
}
it.effect.prop(
  "E3 it reads back under S2, S3 and S5: the answer reads as the old data with the set values over it",
  { run: Base.run },
  ({ run }) =>
    Effect.gen(function* () {
      for (const schema of Support.schemaSets(run)) {
        const back = yield* labeled(schema.name, schema.check);

        strictEqual(back.same, true, `${schema.name}: ${back.detail}`);
        strictEqual(back.bodyKept, true, `${schema.name}: body`);
      }
    }),
  runs(300),
);
