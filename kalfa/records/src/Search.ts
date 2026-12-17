/**
 * The rules of `kalfa records search`, with no file and no git: what a wording is, how a record's hits are counted and
 * ranked, how a group is cut to its lines, which deleted paths are left out, and when two remotes name one repo.
 *
 * **Details**
 *
 * A wording is plain text, never a pattern. A wording and a record's searched text, its path, a line break and its whole
 * file, are both folded with `toLowerCase`, so case never matters. A hit's count is the sum, over the wordings, of each
 * one's occurrences, none overlapping.
 */
import { Order, Schema } from "effect";

import { Summary } from "./RecordKind.ts";

/**
 * One argument to `kalfa records search`: plain text with something in it but white space.
 *
 * @category models
 */
export const Wording = Schema.String.check(
  Schema.makeFilter((wording: string) => wording.trim() !== "", {
    message: "Expected a wording with something in it but spaces.",
  }),
).pipe(Schema.brand("@kalfa/records/Wording"));

export type Wording = typeof Wording.Type;

/**
 * One record a wording is found in: its path, how many times the wordings occur in it, its summary, and whether that
 * summary holds a wording, which ranks it first.
 *
 * @category models
 */
export class Hit extends Schema.Class<Hit>("@kalfa/records/Hit")({
  path: Schema.String,
  count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  summary: Schema.Option(Summary),
  named: Schema.Boolean,
}) {}

const fold = (text: string): string => text.toLowerCase();

/** How many times `wording` occurs in `text`, none overlapping. Both are folded already. */
const occurrences = (text: string, wording: string): number => {
  let count = 0;

  for (let at = text.indexOf(wording); at !== -1; at = text.indexOf(wording, at + wording.length)) {
    count += 1;
  }

  return count;
};

/**
 * The wordings folded once, for a search that asks of many texts.
 *
 * @category models
 */
export interface Folded {
  readonly words: ReadonlyArray<string>;
}

/**
 * Folds the wordings once.
 *
 * @category constructors
 */
export const folded = (wordings: ReadonlyArray<Wording>): Folded => ({
  words: wordings.map(fold),
});

/**
 * A record's hit count: the sum over the wordings of their occurrences in the folded text. Zero is no hit.
 *
 * @category searching
 */
export const count = (text: string, wordings: Folded): number => {
  const searched = fold(text);

  return wordings.words.reduce((sum, wording) => sum + occurrences(searched, wording), 0);
};

/**
 * Whether a text holds some wording, case folded.
 *
 * @category searching
 */
export const holds = (text: string, wordings: Folded): boolean => {
  const searched = fold(text);

  return wordings.words.some((wording) => searched.includes(wording));
};

/** Summary hits first, then count high to low, then path in code-unit order. */
const ranking = Order.combineAll([
  Order.mapInput(Order.flip(Order.Boolean), (hit: Hit) => hit.named),
  Order.mapInput(Order.flip(Order.Number), (hit: Hit) => hit.count),
  Order.mapInput(Order.String, (hit: Hit) => hit.path),
]);

/**
 * A group's hits in their order: summary hits first, then count high to low, then path.
 *
 * @category searching
 */
export const rank = (hits: ReadonlyArray<Hit>): ReadonlyArray<Hit> => hits.toSorted(ranking);

/**
 * A group cut to at most `max` lines, and how many were left out.
 *
 * @category searching
 */
export const cut = <A>(
  lines: ReadonlyArray<A>,
  max: number,
): { readonly shown: ReadonlyArray<A>; readonly more: number } => ({
  shown: lines.slice(0, max),
  more: Math.max(0, lines.length - max),
});

/**
 * Whether a path is inside one of the folders, each ending in `/`, so a look-alike folder that only shares the text is
 * not.
 *
 * @category searching
 */
export const leftOut = (path: string, folders: ReadonlyArray<string>): boolean =>
  folders.some((folder) => path.startsWith(folder));

// A remote's scheme, as `https://` or `ssh://`.
const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//iu;

/** A remote cut to `host/path`: no scheme, no `user@`, an scp `:` as `/`, no last `/` or `.git`, the host folded. */
const cutRemote = (remote: string): string => {
  const schemed = SCHEME.test(remote);
  let rest = remote.trim().replace(SCHEME, "");
  const at = rest.indexOf("@");
  const slash = rest.indexOf("/");

  if (at !== -1 && (slash === -1 || at < slash)) {
    rest = rest.slice(at + 1);
  }

  const colon = rest.indexOf(":");
  const firstSlash = rest.indexOf("/");

  if (!schemed && colon !== -1 && (firstSlash === -1 || colon < firstSlash)) {
    rest = `${rest.slice(0, colon)}/${rest.slice(colon + 1)}`;
  }

  rest = rest.replace(/\/+$/u, "").replace(/\.git$/u, "");

  const hostEnd = rest.indexOf("/");

  return hostEnd === -1 ? fold(rest) : `${fold(rest.slice(0, hostEnd))}${rest.slice(hostEnd)}`;
};

/**
 * Whether two remotes name one repo: equal once each is cut to `host/path` with the host's case folded, so
 * `git@github.com:o/r.git` and `https://GitHub.com/o/r` are one.
 *
 * @category searching
 */
export const sameRepo = (a: string, b: string): boolean => cutRemote(a) === cutRemote(b);
