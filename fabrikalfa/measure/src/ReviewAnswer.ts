/**
 * What a comment says as a review answer. This is the one place that reads a comment's text, and only two things leave
 * it: the answer's first word and the id of a commit.
 */
import { Option } from "effect";

import type { Answered } from "./Snapshot.ts";

const FIRST_WORDS = /^[`*]*(merge-ready|changes:\s*\d+)/u;
/** Under a heading or a note it must be the whole form, since a note's own words may begin alike. */
const WHOLE_FORM = /^[`*]*(merge-ready|changes:\s*\d+);\s*findings:\s*\d/u;

/** A commit's id, whole or cut short. Digits alone could be a comment's number, so they count only after "head". */
const ID = String.raw`(?=\d*[a-f])[0-9a-f]{7,40}\b`;
const COMMIT = new RegExp(String.raw`\b${ID}`, "gu");
const HEAD = /\bhead(?:\s+(?:reviewed|rechecked))?\W{1,20}([0-9a-f]{7,40})\b/giu;
/** The start of a range, as in `6c408ad..d7d2e6c`: the end is what was read. */
const RANGE_START = /\b[0-9a-f]{7,40}\.{2,3}(?=[0-9a-f]{7,40}\b)/gu;
/** A commit that the reviewed one was compared with. */
const COMPARED = new RegExp(
  String.raw`\b(?:base|against|since|after|from|main at)\W{1,3}${ID}`,
  "giu",
);
const ADDRESSES = /\]\([^)]*\)|https?:\/\/\S+/gu;
const SENTENCE_END = /[.;!?][^\s\w]*\s|\n\s*\n|\n(?=[-|#>*])/u;

const all = (text: string, pattern: RegExp) =>
  [...text.matchAll(pattern)].map(([whole, named]) => named ?? whole);

/**
 * The commit that the answer says it read, taken from the first sentence that names any: the one after "head", or the
 * only one left without those it was compared with. Several, or none, leave a doubt, and then it is none.
 */
const commitOf = (body: string): Option.Option<string> => {
  const text = body.replace(ADDRESSES, "]").replace(RANGE_START, "");
  for (const sentence of text.split(SENTENCE_END)) {
    const heads = all(sentence, HEAD);
    const named = heads.length > 0 ? heads : all(sentence, COMMIT);
    if (named.length > 0) {
      const read = heads.length > 0 ? heads : all(sentence.replace(COMPARED, ""), COMMIT);
      // One commit may be named twice, once cut shorter.
      const longest = read.reduce((most, each) => (each.length > most.length ? each : most), "");
      return longest !== "" && read.every((each) => longest.startsWith(each))
        ? Option.some(longest)
        : Option.none();
    }
  }
  return Option.none();
};

/** The answer at the start of a comment, or under one heading or note. None for any other comment. */
export const readAnswer = (body: string): Option.Option<Pick<Answered, "says" | "commit">> => {
  const [top = "", below = ""] = body.split(/\r?\n\s*\n/u, 2);
  const words = FIRST_WORDS.exec(top)?.[1] ?? WHOLE_FORM.exec(below)?.[1];
  return words === undefined
    ? Option.none()
    : Option.some({
        says: words === "merge-ready" ? "merge-ready" : "changes",
        commit: commitOf(body),
      });
};
