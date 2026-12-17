// Ticket 1927: setting values in a Markdown file's frontmatter and keeping every other byte. Laws E1, E2 and E3 for classes a to l here.
//
// The laws run in five files by law group, so each group runs in its own worker (ticket 2813): Frontmatter.set.test.ts holds E1, E2 and E3
// for classes a to l, and E2 and E3 over the wide cases; Frontmatter.set.values.test.ts E2 and E3 for classes m to v, and E3 under S2, S3
// and S5; Frontmatter.set.body.test.ts E4, E7 and E8; Frontmatter.set.lines.test.ts E6; Frontmatter.set.written.test.ts E5 and E9. Their
// shared helpers are in Frontmatter.set.checks.test-support.ts.
//
// Each plant below is one wrong rule in Frontmatter.ts, run once by hand against a copy of the product and never kept.
import { expect, it } from "@effect/vitest";
import { strictEqual } from "@effect/vitest/utils";
import { Arbitrary, Effect, Schema } from "effect";

import {
  keepsBytes,
  PARTS,
  readsBack,
  runs,
  tagOrReason,
} from "./Frontmatter.set.checks.test-support.ts";
import * as Support from "./Frontmatter.set.test-support.ts";
import * as Base from "./Frontmatter.test-support.ts";
import * as Frontmatter from "./Frontmatter.ts";

const OLD_AND_VALUES = [...Support.OLD_CLASSES, "m", "n", "o", "p", "q", "r", "s", "u", "v"];

// ---------------------------------------------------------------------------------------------------------------------

// E1. Plant: write the edited yaml Document with its own `toString`, so the folded block and `[one, two]` reflow, red.
it.effect(
  "scenario: E1 the ticket's file: only the one value changes, every other line is the same bytes",
  () =>
    Effect.gen(function* () {
      const Shape = Schema.Struct({
        number: Schema.Int,
        status: Schema.Literals(["proposed", "accepted"]),
        summary: Schema.String,
        tags: Schema.Array(Schema.String),
      });

      const lines = [
        "---",
        "number: 87",
        "status: proposed   # waits for a yes",
        "summary: >",
        "  Data on top",
        "  and free text below.",
        "tags: [one, two]",
        "---",
        "# A title",
        "",
      ];

      const text = lines.join("\n");
      const next = yield* Frontmatter.set(text, { status: "accepted" }, Shape);

      strictEqual(next, text.replace("proposed", "accepted"));
      strictEqual(
        next,
        "---\nnumber: 87\nstatus: accepted   # waits for a yes\nsummary: >\n  Data on top\n  and free text below.\ntags: [one, two]\n---\n# A title\n",
      );

      const tags = yield* Frontmatter.set(text, { tags: ["one", "two", "three"] }, Shape);

      strictEqual(tags, text.replace("[one, two]", "[one, two, three]"));

      const summary = yield* Frontmatter.set(text, { summary: "Short" }, Shape);

      strictEqual(
        summary,
        text.replace("summary: >\n  Data on top\n  and free text below.\n", "summary: Short\n"),
      );

      const refused = yield* Effect.flip(Frontmatter.set(text, { number: 1.5 }, Shape));

      strictEqual(tagOrReason(refused), "schema");
    }),
);

// E2. Plants, each one wrong rule in Frontmatter.ts (run once, never kept): start a later-line value's text at the end of its key's `:`, so
// `  # note` goes, (h) red; end a value's text at yaml's node end, so ` # c` goes, (i) red; rebuild the frontmatter from the pairs' own texts, so
// comment and blank lines go, (j) red. The other classes' plants are E3's.
// Each group of classes is a law of its own with 300 runs (Support.CASE_GROUPS), so a law holds a third of a run's work.
for (const group of Support.CASE_GROUPS.slice(0, 1)) {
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
for (const group of Support.CASE_GROUPS.slice(0, 1)) {
  for (const part of PARTS) {
    it.effect.prop(
      `E3 it reads back: the answer reads as the old data with the set values over it, for ${group.name}, part ${part} of ${PARTS.length}`,
      { run: Base.run },
      ({ run }) => readsBack(Support.groupCases(run, group), group.classes),
      runs(100),
    );
  }
}
// E2 and E3 on the wide cases. A run takes three of the collection grid's nine old forms, six of the mix's nineteen, and the scalar and key texts it
// draws; this run takes every one, with the first texts and keys every run draws alike (one key is 19,000 characters long). Plant (run once, restored):
// `set` returns the text as it was past 60 changed keys: the wide grid changes 180 and goes red, a run's 60 does not reach it.
it.effect(
  "pinned: E2 and E3 over the wide cases, the whole grid and the first texts and keys",
  () =>
    Effect.gen(function* () {
      const [run] = yield* Arbitrary.sampleEffect(Base.run, { count: 1, seed: 119120 });
      const cases = Support.typedSets(run ?? expect.unreachable("no run"), true);

      yield* keepsBytes(cases, OLD_AND_VALUES);
      yield* readsBack(cases, OLD_AND_VALUES);
    }),
);
