/** Reads a reviewer's last message. It is the agent's text, so in any doubt it is no verdict. An unclear answer costs a turn, a wrong one a bad merge. */
import { bytes, linesOf } from "./PlanAnswer.ts";

const APPROVED = "# Verdict: approved";
const CHANGES = "# Verdict: changes";
const NOTE = "## Note";
/** The most bytes of all notes together, with the marker of each. */
const most = 40_000;

type Verdict =
  | { readonly _tag: "approved" }
  | { readonly _tag: "changes"; readonly notes: readonly [string, ...string[]] }
  | { readonly _tag: "unclear" };
const unclear: Verdict = { _tag: "unclear" };

/** The lines as any reader could show them: other line ends count too, and characters that nobody sees are left out. */
const seen = (text: string) =>
  text.split(/[\n\r\v\f\u0085\u2028\u2029]/u).map((line) => line.replace(/[\p{C}\p{DI}]/gu, ""));
/** The words of a line after any marks, blanks and numbers, and whether those marks make it a heading. */
const wordsOf = (line: string) => {
  const [, marks = "", words = ""] = /^(\P{L}*)(.*)$/u.exec(line) ?? [];
  return { heading: marks.includes("#"), words };
};
/** Whether a person could take this line for a verdict, in any case and with any marks around it. */
const isLikeVerdict = (line: string) => {
  const { heading, words } = wordsOf(line);
  return (
    /^verdict(?![\p{L}\p{N}])/iu.test(words) &&
    (heading || /^verdict[^\p{L}\p{N}]*(?:[:：=–\u2014-]|$)/iu.test(words))
  );
};
const isLikeNote = (line: string) => {
  const { heading, words } = wordsOf(line);
  return heading && /^notes?(?!\p{L})/iu.test(words);
};

/**
 * The verdict is the first line, and nothing after it may look like another one, not even in a code block. An approval with anything
 * like a note is unclear. So is a code block that never ends, since the rest of the answer could be missing.
 */
export function readVerdict(text: string): Verdict {
  // One more line tells whether a code block is still open at the end.
  const lines = linesOf(text + "\n.");
  if (lines.pop()!.code) return unclear;
  const first = lines.find(({ words }) => words)?.words;
  const all = seen(text);
  if (all.filter(isLikeVerdict).length !== 1) return unclear;
  if (first === APPROVED) return all.some(isLikeNote) ? unclear : { _tag: "approved" };
  if (first !== CHANGES) return unclear;

  const outside = lines.filter(({ code }) => !code);
  const marks = outside.filter(({ words }) => words === NOTE);
  if (outside.some(({ words }) => words !== NOTE && seen(words).some(isLikeNote))) return unclear;
  const notes = marks.map(({ at }, i) =>
    text
      .slice(at + NOTE.length, marks[i + 1]?.at)
      .trimEnd()
      // Blank lines go, but the first line keeps its indent: it can be a list or code.
      .replace(/^(?:[^\S\n]*\n)+/u, ""),
  );
  const [head, ...rest] = notes;
  if (head === undefined || notes.some((note) => !seen(note).some((line) => line.trim())))
    return unclear;
  if (bytes(text.slice(marks[0]!.at).trimEnd()) > most) return unclear;
  return { _tag: "changes", notes: [head, ...rest] };
}

/** The rules of the answer, for the reviewer's prompt. They are printed from what `readVerdict` checks. */
export const verdictRules = `Your last message is your verdict on the commit, in Markdown. Its first line is the verdict, with nothing before it. Do not put the message in a code block.

If the commit can land as it is:

~~~markdown
${APPROVED}
~~~

If something has to change first:

~~~markdown
${CHANGES}

${NOTE}

What is wrong, where, and what would make it right.

${NOTE}

The next thing.
~~~

- Write the verdict once. Do not start any other line with it, not even to quote it in a code block.
- Start each note with the line \`${NOTE}\`, with nothing else on it. Give at least one note, and leave none empty.
- Start no other heading with the word Note.
- An approval has no notes. If anything has to change, ask for changes.
- Only the notes are passed on. Words outside them are not.
- All notes together have at most ${most.toLocaleString("en-US")} bytes.
- End every code block that you start.
`;
