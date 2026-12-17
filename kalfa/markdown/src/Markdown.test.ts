// Ticket 1928: reading a body into a document. Laws M1, M2, M3 for classes e and f, and M7 here.
//
// The laws run in three files by law group, so each group runs in its own worker (ticket 2813): Markdown.test.ts holds M1, M2, M3 for classes
// e and f, and M7; Markdown.blocks.test.ts M3 for classes g and h, M4 and M5; Markdown.places.test.ts M6.
//
// Every property law takes one `run` (see Markdown.test-support.ts) and checks it once per class of input, so each class is reached in every
// run. A law keeps the class ids it checked and fails when one of its classes is not all there, or when a body does not hold what its class says.
// Each plant below is one wrong rule in Markdown.ts, run once by hand against a copy of the product and never kept.
import { expect, it } from "@effect/vitest";
import { deepStrictEqual, strictEqual } from "@effect/vitest/utils";

import * as Frontmatter from "./Frontmatter.ts";
import * as Support from "./Markdown.test-support.ts";
import { firstTitle, runs, short } from "./Markdown.test-support.ts";
import * as Markdown from "./Markdown.ts";

// The types of a document's parts, in order, every one of them.
const partTypes = (document: Markdown.Document): ReadonlySet<string> =>
  new Set(Support.walk(document).map(({ node }) => node.type));

// M1. Plants: throw on U+0000 or a lone surrogate before reading, (a) red; drop the `tasklistCheck` line, so the development build throws and
// the default one puts `checked` on the root and loses `[ ]`, (b) red; give a part with no position its parent's, so siblings overlap, (c) red;
// read without `gfm()`, so a table is a paragraph and its cells' text runs together, (d) red.
it.prop(
  "M1 any text is a document: it returns, the root holds only type, children and position, every part has its place, and a check keeps its [ ]",
  { run: Support.run },
  ({ run }) => {
    const seen = new Set<string>();

    for (const variant of Support.anyBodies(run)) {
      const label = `${variant.cls} ${variant.name} ${short(variant.body)}`;

      strictEqual(variant.holds, true, `${label}: the body does not hold what its class says`);

      const document = Markdown.parse(variant.body);

      deepStrictEqual(Support.problems(document, variant.body), [], label);

      if (variant.check !== undefined) {
        expect(Support.plain(document), `${label}: the check is lost`).toContain(variant.check);
      }

      for (const type of variant.types ?? []) {
        expect(partTypes(document).has(type), `${label}: no ${type} in the document`).toBe(true);
      }

      seen.add(variant.cls);
    }

    deepStrictEqual(
      Support.unreached(seen, Support.ANY_REQUIRED),
      [],
      "classes never checked in this run",
    );
  },
  runs(300),
);

// M2. Plant: cut a leading `---` block inside `parse`, as if it read frontmatter: the whole file shows no thematic break, red.
it("scenario: M2 a body, not a file: a whole file gives a thematic break and a level-two heading, its body gives the one title", () => {
  const file = "---\ntitle: x\n---\n# A\n";
  const whole = Markdown.parse(file);

  deepStrictEqual(
    whole.children.map((part) => part.type),
    ["thematicBreak", "heading", "heading"],
  );

  const [, second, third] = whole.children;

  strictEqual(second?.type === "heading" ? second.depth : undefined, 2);
  strictEqual(second === undefined ? undefined : Support.plain(second), "title: x");
  strictEqual(third?.type === "heading" ? third.depth : undefined, 1);

  const body = Markdown.parse(Frontmatter.split(file).body);

  strictEqual(body.children.length, 1);

  const title = firstTitle(body);

  strictEqual(title === undefined ? undefined : Support.plain(title), "A");
});

// M3. Plants, each an exit handler in `parse`'s mdast options that keeps the typed mark in `data`: on strong and emphasis, (e) red; on lists and
// list items, (f) red; on headings, (g) red; on code, (h) red.
// Each class is a law of its own with 300 runs: one law over the four took 30 s of CI's 60 s limit, so a law holds a quarter of a run's parses.
for (const cls of Support.PAIR_CLASSES.slice(0, 2)) {
  it.prop(
    `M3 two typings give one document, class ${cls}: the bodies differ and their documents are equal once every position is removed`,
    { run: Support.run },
    ({ run }) => {
      const seen = new Set<string>();

      for (const pair of Support.typedPairs(run, cls)) {
        const label = `${pair.cls} ${pair.name}`;

        strictEqual(pair.holds, true, `${label}: the two bodies are the same`);
        expect(pair.a, `${label}: the bodies are the same`).not.toBe(pair.b);

        deepStrictEqual(
          Support.withoutPosition(Markdown.parse(pair.a)),
          Support.withoutPosition(Markdown.parse(pair.b)),
          `${label}: ${short(pair.a)} against ${short(pair.b)}`,
        );

        seen.add(pair.cls);
      }

      deepStrictEqual(Support.unreached(seen, [cls]), [], "classes never checked in this run");
    },
    runs(300),
  );
}

// M7. Plants: read without `gfm()`, so the table is a paragraph, red; drop the `tasklistCheck` line, so the item is `checked: false`, red.
it("pinned: M7 the parts of GitHub's Markdown the README states: a table's alignment, strikethrough, a link literal, a footnote, and a check as text", () => {
  const table = Markdown.parse("| a | b | c |\n|:-|:-:|-:|\n| 1 | 2 | 3 |\n");
  const first = table.children[0];

  strictEqual(first?.type, "table");
  deepStrictEqual(first?.type === "table" ? first.align : undefined, ["left", "center", "right"]);

  expect(partTypes(Markdown.parse("~~s~~\n")).has("delete")).toBe(true);
  expect(partTypes(Markdown.parse("www.x.com\n")).has("link")).toBe(true);

  const footnote = partTypes(Markdown.parse("a[^1]\n\n[^1]: n\n"));

  expect(footnote.has("footnoteReference")).toBe(true);
  expect(footnote.has("footnoteDefinition")).toBe(true);

  const checked = Markdown.parse("- [ ] a\n");
  const list = checked.children[0];
  const item = list?.type === "list" ? list.children[0] : undefined;

  strictEqual(item?.type, "listItem");
  strictEqual(item?.checked, null);
  strictEqual(item === undefined ? undefined : Support.plain(item), "[ ] a");
});
