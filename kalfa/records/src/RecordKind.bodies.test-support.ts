// Generated Markdown bodies for the laws on the heading summary's result and cost (ticket 2268, fix round 1): blocks
// drawn from a list of shapes that hide, imitate or change a level-one heading, joined by one or two line breaks.
import { Arbitrary } from "effect";

import { pick, WORDS } from "./Records.files.test-support.ts";

/** Words of a heading or a paragraph. */
const words = Arbitrary.array(pick(WORDS), { minLength: 1, maxLength: 3 }).pipe(
  Arbitrary.map((drawn) => drawn.join(" ")),
);

/** Blocks that hold no level-one heading among the root's own parts and change no text before or after them. */
const QUIET = [
  "paragraph",
  "level two",
  "setext level two",
  "backtick fence",
  "tilde fence",
  "long fence",
  "indented code",
  "block quote",
  "list item",
  "header line",
  "no space after #",
  "table",
] as const;

/** Blocks that are, or change, a level-one heading: an ATX or setext one, an empty one, an HTML block, definitions. */
const LOUD = [
  "level one",
  "level one, three spaces in",
  "setext level one",
  "empty level one",
  "level one with a reference",
  "level one with a footnote",
  "reference definition",
  "footnote definition",
  "reference definition in a block quote",
  "reference definition in a list item",
  "footnote definition in a block quote",
  "footnote definition in a list item",
  "level one with an escaped bracket",
  "definition with an escaped bracket",
  "HTML comment",
  "unclosed fence",
] as const;

type Shape = (typeof QUIET)[number] | (typeof LOUD)[number];

const block = (shape: Shape, text: string): string => {
  switch (shape) {
    case "paragraph":
      return `${text} and more ${text}.`;
    case "level two":
      return `## ${text}`;
    case "setext level two":
      return `${text}\n---`;
    case "backtick fence":
      return `\`\`\`sh\n# ${text}\n${text}\n\`\`\``;
    case "tilde fence":
      return `~~~\n# ${text}\n~~~`;
    case "long fence":
      return `\`\`\`\`md\n\`\`\`\n# ${text}\n\`\`\`\n\`\`\`\``;
    case "indented code":
      return `    # ${text}`;
    case "block quote":
      return `> # ${text}`;
    case "list item":
      return `- # ${text}`;
    case "header line":
      return `Plancheck-Version: 3`;
    case "no space after #":
      return `#${text.replace(/ /gu, "-")}`;
    case "table":
      return `| a | b |\n|---|---|\n| # ${text} | c |`;
    case "level one":
      return `# ${text}`;
    case "level one, three spaces in":
      return `   # ${text}`;
    case "setext level one":
      return `${text}\n===`;
    case "empty level one":
      return "#";
    case "level one with a reference":
      return `# ${text} [ref]`;
    case "level one with a footnote":
      return `# ${text}[^1]`;
    case "reference definition":
      return "[ref]: https://example.com";
    case "footnote definition":
      return `[^1]: ${text}`;
    case "reference definition in a block quote":
      return "> [ref]: https://example.com";
    case "reference definition in a list item":
      return "- [ref]: https://example.com";
    case "footnote definition in a block quote":
      return `> [^1]: ${text}`;
    case "footnote definition in a list item":
      return `- [^1]: ${text}`;
    case "level one with an escaped bracket":
      return `# ${text} [a\\]b]`;
    case "definition with an escaped bracket":
      return "[a\\]b]: https://example.com";
    case "HTML comment":
      return `<!--\n# ${text}\n-->`;
    case "unclosed fence":
      return `\`\`\`\n# ${text}`;
  }
};

const blocks = (shapes: ReadonlyArray<Shape>) =>
  Arbitrary.array(Arbitrary.all({ shape: pick(shapes), text: words, gap: pick(["\n", "\n\n"]) }), {
    maxLength: 6,
  }).pipe(
    Arbitrary.map((drawn) =>
      drawn.map(({ shape, text, gap }) => `${block(shape, text)}${gap}`).join(""),
    ),
  );

/** (f+) Any body: blocks of every shape, in any order. */
export const anyBody = blocks([...QUIET, ...LOUD]);

/**
 * (f++) A body whose title the reader can find early: quiet blocks, then a title at the root, ATX (`# <title>`) or
 * setext (`<title>` over `===`), with no `[` in it, then blocks of any shape, definitions too, which cannot change a
 * title with no `[`, then a long tail of paragraphs.
 */
export const titledBody = Arbitrary.all({
  before: blocks(QUIET),
  title: words,
  setext: pick([false, true]),
  after: blocks([...QUIET, ...LOUD]),
  tail: pick([0, 10, 1000]),
}).pipe(
  Arbitrary.map(({ before, title, setext, after, tail }) => {
    const head = `${before}\n${setext ? `${title}\n===` : `# ${title}`}\n`;

    return {
      body: `${head}\n${after}${"More words after the title.\n\n".repeat(tail)}`,
      title,
      through: head.length,
    };
  }),
);
