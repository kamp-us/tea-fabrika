// L6 and L7 of the Records service (ticket 2268, .kalfa/quests/records-service-2268-PLAN.md): where a record's summary
// comes from. A kind that names a frontmatter value takes that value and nothing else; a kind that names none takes the
// first level-one heading of the body. Each law runs `Records.list` on a repo held in memory
// (Records.files.test-support.ts).
import { expect, it } from "@effect/vitest";
import * as Frontmatter from "@kalfa/markdown/Frontmatter";
import * as Markdown from "@kalfa/markdown/Markdown";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Option } from "effect";
import { toString } from "mdast-util-to-string";

import { anyBody } from "./RecordKind.bodies.test-support.ts";
import {
  blocks,
  fieldKind,
  HEADING_KIND,
  type KindText,
  pick,
  SETTINGS,
  recordsLayer,
  WORDS,
} from "./Records.files.test-support.ts";
import { Records } from "./Records.ts";

const check = (fast: number, full: number) => ({
  arbitrary: { seed: 2268, runs: runsFor({ fast, full }) },
});

/** The summary of each record of one kind, by path, as text or undefined. */
const summaries = (kind: KindText, records: Readonly<Record<string, string>>) =>
  Effect.gen(function* () {
    const service = yield* Records;
    const listed = yield* service.list(kind.name);

    return Object.fromEntries(
      listed.map((record) => [record.path, Option.getOrUndefined(record.summary)]),
    );
  }).pipe(
    Effect.provide(
      recordsLayer({
        files: {
          [SETTINGS]: blocks([kind]),
          ...Object.fromEntries(
            Object.entries(records).map(([name, text]) => [`${kind.path}${name}`, text]),
          ),
        },
      }),
    ),
  );

const phrase = Arbitrary.array(pick(WORDS), { minLength: 1, maxLength: 4 }).pipe(
  Arbitrary.map((words) => words.join(" ")),
);

/** (e) A value for the named key, as YAML text, and the summary it gives. */
const VALUES = [
  "text with spaces around",
  "empty",
  "blank",
  "null",
  "a number",
  "a list",
  "a map",
  "key missing, another there",
  "no frontmatter",
  "no closing fence",
  "a tab indent",
] as const;

const valueFile = (how: (typeof VALUES)[number], field: string, text: string) => {
  const heading = `\n# ${text} heading\n`;

  switch (how) {
    case "text with spaces around":
      return { file: `---\n${field}: "  ${text}  "\n---${heading}`, summary: text };
    case "empty":
      return { file: `---\n${field}: ""\n---${heading}`, summary: undefined };
    case "blank":
      return { file: `---\n${field}: "   "\n---${heading}`, summary: undefined };
    case "null":
      return { file: `---\n${field}:\n---${heading}`, summary: undefined };
    case "a number":
      return { file: `---\n${field}: 42\n---${heading}`, summary: undefined };
    case "a list":
      return { file: `---\n${field}: [${text}, b]\n---${heading}`, summary: undefined };
    case "a map":
      return { file: `---\n${field}: {x: 1}\n---${heading}`, summary: undefined };
    case "key missing, another there":
      return { file: `---\nother-${field}: ${text}\n---${heading}`, summary: undefined };
    case "no frontmatter":
      return { file: heading.slice(1), summary: undefined };
    case "no closing fence":
      return { file: `---\n${field}: ${text}\n${heading}`, summary: undefined };
    case "a tab indent":
      return { file: `---\n\t${field}: ${text}\n---${heading}`, summary: undefined };
  }
};

// Plants: fall back to the heading when the value is missing; give `String(value)` for a number; keep a blank value.
it.effect.prop(
  "L6: for a kind that names a value, a record's summary is that value when it is text that is not blank, trimmed, and none for an empty, blank, null, number, list or map value, a missing key, no frontmatter, an unclosed one and bad YAML, never the heading",
  {
    field: pick(["summary", "where", ...WORDS]),
    files: Arbitrary.array(Arbitrary.all({ how: pick(VALUES), text: phrase }), {
      minLength: 1,
      maxLength: 8,
    }),
  },
  ({ field, files }) =>
    Effect.gen(function* () {
      const drawn = files.map((each, n) => ({
        name: `r${n}.md`,
        ...valueFile(each.how, field, each.text),
      }));
      const got = yield* summaries(
        fieldKind(field),
        Object.fromEntries(drawn.map((each) => [each.name, each.file])),
      );

      expect(got).toEqual(
        Object.fromEntries(
          drawn.map((each) => [`${fieldKind(field).path}${each.name}`, each.summary]),
        ),
      );
    }),
  check(50, 200),
);

/** (f) A body, maybe under a frontmatter, and the summary it gives. */
const BODIES = [
  "heading first",
  "after two header lines",
  "setext",
  "inline code, emphasis and a link",
  "only in a backtick fence",
  "only in a tilde fence",
  "only in an indented block",
  "in a block quote",
  "in a list item",
  "only a level-two heading",
  "an empty heading",
  "a comment in the frontmatter",
  "two headings",
  "a level-two heading first",
] as const;

const bodyFile = (how: (typeof BODIES)[number], text: string) => {
  switch (how) {
    case "heading first":
      return { file: `# ${text}\n\nSome words.\n`, summary: text };
    case "after two header lines":
      return {
        file: `Approved by the lead agent\nPlancheck-Version: 3\n\n# ${text}\n`,
        summary: text,
      };
    case "setext":
      return { file: `${text}\n===\n\nSome words.\n`, summary: text };
    case "inline code, emphasis and a link":
      return {
        file: `# Plan: \`${text}\` *and* [a link](https://example.com)\n`,
        summary: `Plan: ${text} and a link`,
      };
    case "only in a backtick fence":
      return { file: `Words first.\n\n\`\`\`md\n# ${text}\n\`\`\`\n`, summary: undefined };
    case "only in a tilde fence":
      return { file: `Words first.\n\n~~~\n# ${text}\n~~~\n`, summary: undefined };
    case "only in an indented block":
      return { file: `Words first.\n\n    # ${text}\n`, summary: undefined };
    case "in a block quote":
      return { file: `> # ${text}\n`, summary: undefined };
    case "in a list item":
      return { file: `- # ${text}\n`, summary: undefined };
    case "only a level-two heading":
      return { file: `## ${text}\n`, summary: undefined };
    case "an empty heading":
      return { file: "#\n\nSome words.\n", summary: undefined };
    case "a comment in the frontmatter":
      return { file: `---\n# ${text}\nkey: 1\n---\nNo heading here.\n`, summary: undefined };
    case "two headings":
      return { file: `# ${text}\n\n# Second ${text}\n`, summary: text };
    case "a level-two heading first":
      return { file: `## Intro\n\n# ${text}\n`, summary: text };
  }
};

// Plants: scan lines for `^# ` over the whole file; parse the whole file, not the body; search inside block quotes.
it.effect.prop(
  "L7: for a kind that names no value, a record's summary is the text of the body's first level-one heading among the root's own parts, ATX or setext, after any header lines, and none when the only `# ` is in code, a quote, a list item or the frontmatter, is empty, or is a `##`",
  {
    files: Arbitrary.array(
      Arbitrary.all({ how: pick(BODIES), text: phrase, frontmatter: pick([true, false]) }),
      {
        minLength: 1,
        maxLength: 8,
      },
    ),
  },
  ({ files }) =>
    Effect.gen(function* () {
      const drawn = files.map((each, n) => {
        const { file, summary } = bodyFile(each.how, each.text);
        const fenced =
          each.frontmatter && !file.startsWith("---")
            ? `---\nsummary: not this\n---\n${file}`
            : file;

        return { name: `r${n}.md`, file: fenced, summary };
      });
      const got = yield* summaries(
        HEADING_KIND,
        Object.fromEntries(drawn.map((each) => [each.name, each.file])),
      );

      expect(got).toEqual(
        Object.fromEntries(drawn.map((each) => [`${HEADING_KIND.path}${each.name}`, each.summary])),
      );
    }),
  check(50, 200),
);

/** The summary the rule gives, read the slow way: the whole body parsed, its first level-one heading among the root's parts. */
const reference = (file: string) => {
  const title = Markdown.parse(Frontmatter.split(file).body).children.find(
    (part) => part.type === "heading" && part.depth === 1,
  );
  const text = title === undefined ? "" : toString(title).trim();

  return text === "" ? undefined : text;
};

// Plants: read only the text through the first `# ` line and never the whole body; take the text through the first
// `# ` line even when a definition comes later; skip no fence when looking for that line.
it.effect.prop(
  "L16: for a kind that names no value, a record's summary is exactly what parsing the whole body gives, for bodies of headings, setext headings, fences, quotes, lists, tables, HTML, definitions and footnotes in any order",
  {
    files: Arbitrary.array(Arbitrary.all({ body: anyBody, frontmatter: pick([true, false]) }), {
      minLength: 1,
      maxLength: 6,
    }),
  },
  ({ files }) =>
    Effect.gen(function* () {
      const drawn = files.map((each, n) => ({
        name: `r${n}.md`,
        file: each.frontmatter ? `---\nsummary: not this\n---\n${each.body}` : each.body,
      }));
      const got = yield* summaries(
        HEADING_KIND,
        Object.fromEntries(drawn.map((each) => [each.name, each.file])),
      );

      expect(got).toEqual(
        Object.fromEntries(
          drawn.map((each) => [`${HEADING_KIND.path}${each.name}`, reference(each.file)]),
        ),
      );
    }),
  check(100, 500),
);
