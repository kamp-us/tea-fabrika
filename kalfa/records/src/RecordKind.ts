/**
 * A record kind: one kind of record a repo keeps, with the two rules it owns, which files of its folder are its records
 * and where a record's summary comes from.
 */
import * as Frontmatter from "@kalfa/markdown/Frontmatter";
import * as Markdown from "@kalfa/markdown/Markdown";
import { Effect, Option, PathFilter, Predicate, Schema } from "effect";
import type { Heading } from "mdast";
import { toString } from "mdast-util-to-string";

import { HomePath, KindName, KindPath } from "./Settings.ts";

/**
 * A record's one line in its kind's list: trimmed text that is not blank.
 *
 * @category models
 */
export const Summary = Schema.Trimmed.check(Schema.isNonEmpty()).pipe(
  Schema.brand("@kalfa/records/Summary"),
);

export type Summary = typeof Summary.Type;

const said = Schema.decodeOption(Summary);

/** A frontmatter read as data, whatever it holds: only the named value is looked at. */
const Data = Schema.Record(Schema.String, Schema.Unknown);

const isTitle = (part: Markdown.Document["children"][number]): part is Heading =>
  part.type === "heading" && part.depth === 1;

/**
 * One kind of record a repo keeps: its name, its folder from the repo root (or, for a private kind, under home, as
 * `~/notes/`), its prompt, and the frontmatter value its records' summaries come from, or none for the first level-one
 * heading.
 *
 * @category models
 */
export class RecordKind extends Schema.Class<RecordKind, { readonly brand: unique symbol }>(
  "@kalfa/records/RecordKind",
)({
  name: KindName,
  path: Schema.Union([KindPath, HomePath]),
  prompt: Schema.String,
  summary: Schema.Option(Schema.String),
}) {
  /**
   * Which files under a kind's folder are its records: every `.md` file at any depth, dot names too, but the folder's
   * own `README.md`. A folder whose name ends in `.md` is no record, though the files inside it may be.
   */
  static readonly files = PathFilter.select(
    [
      "**/*.md",
      PathFilter.exclude("**/*.md", { directoryOnly: true, subtree: "self" }),
      "!README.md",
    ],
    { dot: true },
  );

  /**
   * A record's summary from its whole text. Never fails: a missing, blank or non-text value, no frontmatter, a
   * frontmatter that cannot be read and no heading each give none.
   */
  summarize(text: string): Effect.Effect<Option.Option<Summary>> {
    return Option.match(this.summary, {
      onNone: () => Effect.succeed(heading(text)),
      onSome: (field) => value(text, field),
    });
  }
}

/** The named frontmatter value, when it is text. */
const value = (text: string, field: string): Effect.Effect<Option.Option<Summary>> =>
  Frontmatter.read(text, Data).pipe(
    Effect.map(({ data }) => {
      const found = data[field];

      return Predicate.isString(found) ? said(found.trim()) : Option.none();
    }),
    Effect.catchTags({
      NoFrontmatter: () => Effect.succeedNone,
      BadFrontmatter: () => Effect.succeedNone,
    }),
  );

// A line that may be a level-one heading at the root: an ATX `#` with up to three spaces before it, or a setext `=`
// underline. A line that matches may still be no heading (it may sit in a list item or an HTML block): the parse says.
const MAY_BE_TITLE = /^ {0,3}(?:#(?:[ \t\r]|$)|=+[ \t\r]*$)/u;

// A line that opens a fenced code block, and the fence it opens with. A backtick fence's info has no backtick.
const OPENS_FENCE = /^ {0,3}(`{3,}(?!.*`)|~{3,})/u;

// A line that closes a fence: only the fence's own character, at least as many, and nothing after.
const FENCE_ONLY = /^ {0,3}(`{3,}|~{3,})[ \t\r]*$/u;

/** The body through the end of its first line, outside a fenced code block, that may be a level-one heading. */
const throughFirstTitle = (body: string): string | undefined => {
  let fence: string | undefined;

  for (let start = 0; start < body.length;) {
    const end = body.indexOf("\n", start);
    const next = end === -1 ? body.length : end + 1;
    const line = body.slice(start, end === -1 ? body.length : end);

    if (fence === undefined) {
      fence = OPENS_FENCE.exec(line)?.[1];

      if (fence === undefined && MAY_BE_TITLE.test(line)) {
        return body.slice(0, next);
      }
    } else {
      const closing = FENCE_ONLY.exec(line)?.[1];

      if (closing !== undefined && closing[0] === fence[0] && closing.length >= fence.length) {
        fence = undefined;
      }
    }

    start = next;
  }

  return undefined;
};

/** The first level-one heading among the root's own parts of a body. */
const firstTitle = (body: string): Option.Option<Heading> =>
  Option.fromNullishOr(Markdown.parse(body).children.find(isTitle));

/**
 * The text of the body's first level-one heading among the root's own parts.
 *
 * **Details**
 *
 * Markdown is read top down, so the parts before a line, and an ATX or setext heading that ends on it, read the same
 * in the body cut after that line as in the whole body. So the parser is first handed only the body through its first
 * line that may be a level-one heading, which for a long record is a small part of it. The whole body is parsed when
 * that part holds no such heading, and when the heading's text holds a `[`: a link or footnote definition anywhere in
 * the body, in a block quote or a list item too, may change such a text, and it cannot change a text with none.
 */
const heading = (text: string): Option.Option<Summary> => {
  const { body } = Frontmatter.split(text);
  const part = throughFirstTitle(body);
  const early =
    part === undefined
      ? Option.none<string>()
      : Option.map(firstTitle(part), (title) => toString(title));

  return Option.filter(early, (title) => !title.includes("[")).pipe(
    Option.orElse(() => Option.map(firstTitle(body), (title) => toString(title))),
    Option.flatMap((title) => said(title.trim())),
  );
};
