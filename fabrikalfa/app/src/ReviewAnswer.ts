/** Reads a reviewer's last message. It is the agent's text, so in any doubt it is no approval. An unclear answer costs a turn, a wrong one a bad merge. */
import { bytes, linesOf } from "./PlanAnswer.ts";

const APPROVED = "# Verdict: approved";
const CHANGES = "# Verdict: changes";
const NOTE = "## Note";
/** The most bytes of all notes together, with the marker of each. */
const most = 40_000;
/** The most characters shown of an unclear answer. */
const shown = 200;

type Verdict =
  | { readonly _tag: "approved" }
  | { readonly _tag: "changes"; readonly notes: readonly [string, ...string[]] }
  /** `began` is how the answer began, for a person. It is the agent's free text, so it goes in no room line. */
  | { readonly _tag: "unclear"; readonly began: string };

/** Only these may stand around an approval. Any other blank could be there to hide something. */
const BARE = new RegExp(`^[ \\t\\r\\n]*${APPROVED}[ \\t\\r\\n]*$`, "u");
/** Characters that nobody sees, or that turn or break a line. */
const HIDDEN = /(?! )[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}]/u;
const VISIBLE = /[^\p{C}\p{Z}\s\p{Default_Ignorable_Code_Point}]/u;

/** The first line that is not blank, with the number of each hidden character in its place. */
function beganOf(text: string) {
  const [line = ""] = /[^ \t\r\n](?:[^\n]*[^ \t\r\n])?/u.exec(text) ?? [];
  let began = "";
  for (const letter of line) {
    const next = HIDDEN.test(letter) ? `\\u{${letter.codePointAt(0)!.toString(16)}}` : letter;
    if (began.length + next.length > shown) break;
    began += next;
  }
  return began;
}

/**
 * An approval is the verdict line and nothing else. An answer that asks for changes starts with its verdict, then its first note, and all that
 * follows is in a note: a quoted verdict, any other heading, and a code block that never ends.
 */
export function readVerdict(text: string): Verdict {
  if (BARE.test(text)) return { _tag: "approved" };
  const unclear: Verdict = { _tag: "unclear", began: beganOf(text) };
  const lines = linesOf(text);
  const [verdict, first] = lines.filter(({ words }) => words);
  if (verdict?.words !== CHANGES || first?.words !== NOTE) return unclear;
  const marks = lines.filter(({ words, code }) => !code && words === NOTE);
  const notes = marks.map(({ at }, i) =>
    text
      .slice(at + NOTE.length, marks[i + 1]?.at)
      .trimEnd()
      // Blank lines go, but the first line keeps its indent: it can be a list or code.
      .replace(/^(?:[^\S\n]*\n)+/u, ""),
  );
  const [head, ...rest] = notes;
  if (head === undefined || !notes.every((note) => VISIBLE.test(note))) return unclear;
  if (bytes(text.slice(first.at).trimEnd()) > most) return unclear;
  return { _tag: "changes", notes: [head, ...rest] };
}

/** The rules of the answer, for the reviewer's prompt. They are printed from what `readVerdict` checks. */
export const verdictRules = `Your last message is your verdict on the commit, in Markdown. It has one of two forms. Do not put it in a code block.

If the commit can land as it is, the whole message is this line:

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

- An approval is that one line and nothing else: no reason, no praise, no note. With a word before or after it, it approves nothing, and the review is lost.
- If anything has to change, ask for changes. Then the first line is \`${CHANGES}\` and the next words are \`${NOTE}\`, with nothing before or between them.
- Start each note with the line \`${NOTE}\`, with nothing else on it. Give at least one note, and leave none empty.
- All notes together have at most ${most.toLocaleString("en-US")} bytes.
- End every code block that you start.
`;
