// What a squash must answer: the squash model, its carrier and the cases checked against git. Part of the history
// value; History.test-support.ts re-exports what the laws use.

import {
  type History,
  type Texture,
  Draw,
  type FileSpec,
  textFile,
} from "./History.draw.test-support.ts";
import { commits } from "./History.merges.test-support.ts";
import {
  type RebaseAnswer,
  type RebaseCase,
  rebaseBranches,
  nodeAtIndex,
} from "./History.rebase.test-support.ts";
import {
  SIGNATURE_CLASSES,
  type FlatSignature,
  signatureVariants,
  at,
} from "./History.values.test-support.ts";
import type { Committer } from "./History.writes.test-support.ts";

/** The messages a caller may give a squash, for a first line `word` and an own commit's message. */
export const SQUASH_MESSAGE_CLASSES = [
  "empty",
  "one line with no final newline",
  "a title, a blank line, a body and two Co-authored-by lines",
  "leading blank lines",
  "CRLF line ends",
  "ends in a character of one byte",
  "ends in a character of three bytes",
  "ends in a character of four bytes",
  "the same bytes as an own commit's message",
] as const;

export const squashMessages = (
  word: string,
  own: string,
): ReadonlyArray<readonly [label: (typeof SQUASH_MESSAGE_CLASSES)[number], text: string]> => [
  ["empty", ""],
  ["one line with no final newline", word],
  [
    "a title, a blank line, a body and two Co-authored-by lines",
    `${word}\n\nIt reads ${word}.\n\nCo-authored-by: Bo <bo@example.test>\nCo-authored-by: Cy <cy@example.test>\n`,
  ],
  ["leading blank lines", `\n\n${word}\n`],
  ["CRLF line ends", `${word}\r\n\r\nIt reads ${word}.\r\n`],
  ["ends in a character of one byte", `${word}\n`],
  ["ends in a character of three bytes", `${word}\u8BBE`],
  ["ends in a character of four bytes", `${word}\u{1F600}`],
  ["the same bytes as an own commit's message", own],
];

/** The authors a caller may give a squash: every class of signature, the settings' committer, and the first own commit's author at another time. */
export const SQUASH_AUTHOR_CLASSES: ReadonlyArray<string> = [
  ...SIGNATURE_CLASSES,
  "an author equal to the settings' committer",
  "an author equal to the first own commit's author, at another time",
];

export const squashAuthors = (
  base: FlatSignature,
  committer: Committer,
  firstOwn: FlatSignature,
): ReadonlyArray<readonly [label: string, flat: FlatSignature]> => [
  ...signatureVariants(base),
  [
    "an author equal to the settings' committer",
    { ...base, name: committer.name, email: committer.email },
  ],
  [
    "an author equal to the first own commit's author, at another time",
    { ...firstOwn, seconds: firstOwn.seconds + 1 },
  ],
];

/**
 * What a squash must answer, by index into the history: the one commit with the node whose files are its tree, none when there
 * is no own commit, or the failure the rebase of the same commits gives, with a NUL in the caller's message found before the merges.
 */
export type SquashAnswer =
  | { readonly kind: "commit"; readonly tree: number }
  | { readonly kind: "none" }
  | Exclude<RebaseAnswer, { readonly kind: "commits" }>;

/**
 * The model of `squash` from the model of the rebase of the same commits: the last step's tree, none when there are no steps (before
 * the caller's message is read), a NUL in the caller's message after every refusal of the own commits and before any merge.
 */
export const squashModel = (rebased: RebaseAnswer, message: string): SquashAnswer => {
  const nul = message.includes("\0");

  switch (rebased.kind) {
    case "commits": {
      const last = rebased.steps.at(-1);

      if (last === undefined) {
        return { kind: "none" };
      }

      return nul ? { kind: "nul" } : { kind: "commit", tree: last.tree };
    }

    case "conflict":
      return nul ? { kind: "nul" } : rebased;
    default:
      return rebased;
  }
};

/** One squash of the carrier: the rebase's three commits by index, the caller's author and message, and what the model answers. */
export interface SquashCase extends RebaseCase {
  readonly author: FlatSignature;
  readonly message: string;
  readonly squashed: SquashAnswer;
}

export interface SquashCarrier {
  readonly history: History;
  readonly cases: ReadonlyArray<SquashCase>;
}

/**
 * The history of `rebaseCarrier` with the branches only a squash needs after it, and a caller for each case: the drawn author and
 * message of a class by turns, or the case's own where it needs one. Every case is `rebaseModel` read for a squash.
 */
export const squashCarrier = (texture: Texture, tag = ""): SquashCarrier => {
  const { history, cases, callers } = rebaseBranches(texture, tag, true);
  const draw = new Draw({ ...texture, words: [...texture.words].reverse() });

  return {
    history,
    cases: cases.map((each, k) => {
      const own = callers.get(each.label);
      const tip = nodeAtIndex(history, each.commit);
      const author =
        own?.author ?? at(signatureVariants(draw.signature(draw.int(4_000_000_000))), k)[1];
      const message = own?.message ?? at(squashMessages(draw.word(), tip.message), k)[1];

      return { ...each, author, message, squashed: squashModel(each.expected, message) };
    }),
  };
};

/** What a rebase is compared against `git rebase` for: the commits `git rebase --force-rebase` drops, besides the call's own. */
export const GIT_DROPS: ReadonlyArray<string> = [
  "a commit that becomes empty",
  "a patch the upstream already holds",
];

export const AGAINST_GIT_CLASSES: ReadonlyArray<string> = [
  "a commit that starts empty",
  "a commit that becomes empty",
  "a patch the upstream already holds",
  "a rename on one side and a change on the other",
  "the same rename on both",
  "a file added in a folder the other side renamed",
  "a message with no final newline",
  "a message with leading blank lines",
  "a message with leading lines of spaces and tabs",
];

/** One rebase to compare with `git rebase`: the three commits by index. */
export interface AgainstGitCase {
  readonly label: string;
  readonly upstream: number;
  readonly commit: number;
  readonly onto: number;
}

/**
 * A history with one small branch for each class of `AGAINST_GIT_CLASSES`, each with files git's rename detection can follow (ten
 * lines of text, so a moved file is the same file). The call and `git rebase --force-rebase` are asked the same question about each.
 */
export const againstGitCarrier = (
  texture: Texture,
): { readonly history: History; readonly cases: ReadonlyArray<AgainstGitCase> } => {
  const draw = new Draw(texture);
  const { nodes, commit } = commits(draw);
  const cases: Array<AgainstGitCase> = [];

  const ten = (word: string, changed = -1): string =>
    Array.from({ length: 10 }, (_, i) =>
      i === changed ? `${word} changed\n` : `${word} line ${i}\n`,
    ).join("");

  const one = (
    label: string,
    base: ReadonlyArray<FileSpec>,
    onto: ReadonlyArray<FileSpec>,
    own: ReadonlyArray<FileSpec>,
    message?: string,
  ) => {
    const b = commit([], base);
    const o = commit([b], onto);
    const c = commit([b], own);

    if (message !== undefined) {
      nodes[c] = { ...nodeAtIndex({ nodes, refs: [], shallow: [] }, c), message };
    }

    cases.push({ label, upstream: b, commit: c, onto: o });
  };

  const [a, z, extra] = [`a${draw.part()}`, `z${draw.part()}`, `e${draw.part()}`];
  const [w1, w2, w3] = [draw.word(), draw.word(), draw.word()];
  const moved = `r${draw.part()}/${a}`;
  const kept = textFile(z, ten(w3));

  one(
    "a commit that starts empty",
    [textFile(a, ten(w1)), kept],
    [textFile(a, ten(w1)), kept, textFile(extra, ten(w2))],
    [textFile(a, ten(w1)), kept],
  );

  one(
    "a commit that becomes empty",
    [textFile(a, ten(w1)), kept],
    [textFile(a, ten(w1, 4)), kept],
    [textFile(a, ten(w1, 4)), kept],
  );

  {
    // The upstream holds the same change as the branch, made on the same base: its patch is the branch's.
    const b = commit([], [textFile(a, ten(w1)), kept]);
    const u = commit([b], [textFile(a, ten(w1, 4)), kept]);
    const c = commit([b], [textFile(a, ten(w1, 4)), kept]);
    cases.push({ label: "a patch the upstream already holds", upstream: u, commit: c, onto: u });
  }

  one(
    "a rename on one side and a change on the other",
    [textFile(a, ten(w1)), kept],
    [textFile(moved, ten(w1)), kept],
    [textFile(a, ten(w1, 4)), kept],
  );

  one(
    "the same rename on both",
    [textFile(a, ten(w1)), kept],
    [textFile(moved, ten(w1)), kept],
    [textFile(moved, ten(w1, 4)), kept],
  );

  {
    const folder = `d${draw.part()}`;
    const moves = `n${draw.part()}`;
    const inside = (name: string, i: number, words: string): FileSpec =>
      textFile(`${name}/f${i}`, ten(words));
    const texts = [w1, `${w1}${w1}`, `${w2}${w2}${w2}`];
    const base = [...texts.map((words, i) => inside(folder, i, words)), kept];

    one(
      "a file added in a folder the other side renamed",
      base,
      [...texts.map((words, i) => inside(moves, i, words)), kept],
      [...base, textFile(`${folder}/new${draw.part()}`, ten(w3))],
    );
  }

  one(
    "a message with no final newline",
    [textFile(a, ten(w1)), kept],
    [textFile(a, ten(w1)), kept, textFile(extra, ten(w2))],
    [textFile(a, ten(w1)), kept, textFile(`${extra}-own`, ten(w3))],
    "no final newline",
  );

  one(
    "a message with leading blank lines",
    [textFile(a, ten(w1)), kept],
    [textFile(a, ten(w1)), kept, textFile(extra, ten(w2))],
    [textFile(a, ten(w1)), kept, textFile(`${extra}-own`, ten(w3))],
    "\n\nleading blank lines\n",
  );

  {
    // `git rebase` also skips a line that holds only spaces and tabs; the first line with text keeps its own spaces.
    const blank = Array.from({ length: 1 + draw.int(3) }, () =>
      draw.int(2) === 0 ? " " : "\t",
    ).join("");
    const first = draw.int(2) === 0 ? "" : " ";

    one(
      "a message with leading lines of spaces and tabs",
      [textFile(a, ten(w1)), kept],
      [textFile(a, ten(w1)), kept, textFile(extra, ten(w2))],
      [textFile(a, ten(w1)), kept, textFile(`${extra}-spaced`, ten(w3))],
      `${blank}\n${draw.int(2) === 0 ? "\n" : ""}${first}${w2}\n`,
    );
  }

  return { history: { nodes, refs: [], shallow: [] }, cases };
};
