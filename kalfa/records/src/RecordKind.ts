/**
 * A record kind: one kind of record a repo keeps, with the two rules it owns, which files of its folder are its records
 * and where a record's summary comes from.
 */
import * as Frontmatter from "@kalfa/markdown/Frontmatter";
import * as Markdown from "@kalfa/markdown/Markdown";
import { Effect, Option, PathFilter, Predicate, Schema } from "effect";
import type { Heading } from "mdast";
import { toString } from "mdast-util-to-string";
import { KindName, KindPath } from "./Settings.ts";

/**
 * A record's one line in its kind's list: trimmed text that is not blank.
 *
 * @category models
 */
export const Summary = Schema.Trimmed.check(Schema.isNonEmpty()).pipe(Schema.brand("@kalfa/records/Summary"));

export type Summary = typeof Summary.Type;

const said = Schema.decodeOption(Summary);

/** A frontmatter read as data, whatever it holds: only the named value is looked at. */
const Data = Schema.Record(Schema.String, Schema.Unknown);

const isTitle = (part: Markdown.Document["children"][number]): part is Heading =>
  part.type === "heading" && part.depth === 1;

/**
 * One kind of record a repo keeps: its name, its folder from the repo root, its prompt, and the frontmatter value its
 * records' summaries come from, or none for the first level-one heading.
 *
 * @category models
 */
export class RecordKind extends Schema.Class<RecordKind, { readonly brand: unique symbol }>(
  "@kalfa/records/RecordKind",
)({
  name: KindName,
  path: KindPath,
  prompt: Schema.String,
  summary: Schema.Option(Schema.String),
}) {
  /**
   * Which files under a kind's folder are its records: every `.md` file at any depth, dot names too, but the folder's
   * own `README.md`. A folder whose name ends in `.md` is no record, though the files inside it may be.
   */
  static readonly files = PathFilter.select(
    ["**/*.md", PathFilter.exclude("**/*.md", { directoryOnly: true, subtree: "self" }), "!README.md"],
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
    Effect.catchTags({ NoFrontmatter: () => Effect.succeedNone, BadFrontmatter: () => Effect.succeedNone }),
  );

/** The text of the body's first level-one heading among the root's own parts. */
const heading = (text: string): Option.Option<Summary> =>
  Option.fromNullishOr(Markdown.parse(Frontmatter.split(text).body).children.find(isTitle)).pipe(
    Option.flatMap((title) => said(toString(title).trim())),
  );
