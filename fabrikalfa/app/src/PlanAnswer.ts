/** Reads a planner's last message, and cuts a long plan into parts. Both are pure: the message is the agent's text, never a source. */
import { Path } from "@kalfa/git/Tree";
import { Schema } from "effect";

/** The longest plan in bytes, the longest part in characters, and the most choices and files of one answer. */
const usual = { bytes: 80_000, part: 60_000, choices: 5, files: 100 };
export type Limits = typeof usual;
// Both are shown in the room, on one line each.
const QUESTION = 300;
const MEANING = 100;
const NAME = /^[a-z][a-z0-9_-]{0,29}$/iu;
const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const PLAN = "# Plan";
const ASK = "# Question";
const CHOICE = "## Choice:";
const THEN = "### Then";
const FILES = "# Files this plan relies on";
const NEW = "new:";

interface Line {
  readonly at: number;
  /** The line, without its line break and any other blanks at its end. */
  readonly words: string;
  /** Inside a fenced code block, its closing fence included. The opening fence stands outside. */
  readonly code: boolean;
}
/** What may stand before a fence: blanks, marks of a quote and, where a block starts, marks of a list. */
const OPENS = /^((?:\s|>|(?:[-*+]|\d{1,9}[.)])(?=[ \t]))*)(`{3,}|~{3,})(.*)$/u;
const ENDS = /^([\s>]*)(`{3,}|~{3,})$/u;
/**
 * A block starts at any indent, since a list indents it, and in any depth of lists and quotes. It ends only at a fence of its own, in as many
 * quotes as it started in. One that ends because its list or quote does, without a fence, goes on to the end of the text.
 */
export function linesOf(text: string): Line[] {
  const lines: Line[] = [];
  const quotes = (marks: string) => marks.split(">").length;
  let at = 0;
  let open: { readonly fence: string; readonly quotes: number } | undefined;
  for (const line of text.split(/(?<=\n)/u)) {
    const words = line.trimEnd();
    lines.push({ at, words, code: !!open });
    at += line.length;
    const [, marks = "", fence = "", rest = ""] = (open ? ENDS : OPENS).exec(words) ?? [];
    if (!fence) continue;
    if (!open) {
      if (!fence.startsWith("`") || !rest.includes("`")) open = { fence, quotes: quotes(marks) };
    } else if (fence.startsWith(open.fence) && quotes(marks) === open.quotes) open = undefined;
  }
  return lines;
}

/**
 * Cuts a text into parts of at most `limit` characters. The parts joined are the text. It cuts at the last heading in reach, else after
 * the last blank line, else at the last line outside a code block, else at the last line inside one, else between two characters.
 */
export function split(text: string, limit = usual.part): readonly string[] {
  // Blanks at the end stay with the last words, so they make no part of their own.
  const end = text.trimEnd().length;
  let blank = false;
  const places = linesOf(text).map(({ at, words, code }) => {
    const rank = code ? 1 : /^#{1,6} /u.test(words) ? 4 : blank ? 3 : 2;
    blank = !words;
    return { at, rank };
  });
  const parts: string[] = [];
  let start = 0;
  while (text.length - start > limit) {
    let best = { at: 0, rank: 0 };
    for (const place of places)
      if (
        place.at <= start + limit &&
        place.at < end &&
        place.rank >= best.rank &&
        text.slice(start, place.at).trim()
      )
        best = place;
    let cut = best.at;
    if (!best.rank) {
      cut = start + limit;
      if (end - 1 > start) cut = Math.min(cut, end - 1);
      // Two halves of one character stay together.
      if (cut - 1 > start && /[\uD800-\uDBFF]/u.test(text.charAt(cut - 1))) cut--;
    }
    parts.push(text.slice(start, cut));
    start = cut;
  }
  return [...parts, text.slice(start)];
}

/** The files that a plan names. `unknown` never means that it relies on nothing, and no half list is kept. */
type Listed =
  | { readonly _tag: "listed"; readonly files: readonly { path: Path; isNew: boolean }[] }
  | { readonly _tag: "unknown"; readonly why: "missing" | "unreadable" | "many" };

function readFiles(rows: readonly string[], most: number): Listed {
  const unknown = (why: Extract<Listed, { _tag: "unknown" }>["why"]) =>
    ({ _tag: "unknown", why }) as const;
  const files = new Map<string, { path: Path; isNew: boolean }>();
  for (const row of rows) {
    if (!row) continue;
    const [, mark, ticked, bare] = /^[-*] +(new: +)?(?:`([^`]+)`|([^`]+))$/u.exec(row) ?? [];
    const path = ticked ?? bare;
    if (!Schema.is(Path)(path) || path === NEW || HIDDEN.test(path) || files.has(path))
      return unknown("unreadable");
    files.set(path, { path, isNew: mark !== undefined });
  }
  if (!files.size) return unknown("missing");
  return files.size > most ? unknown("many") : { _tag: "listed", files: [...files.values()] };
}

interface Choice {
  readonly name: string;
  readonly means: string;
  /** What the plan does for this pick. Without it, the pick needs another turn. */
  readonly prepared?: string;
}
/** The one line that a person reads, or nothing when it is not one short, plain line. */
function shown(lines: readonly Line[], most: number) {
  const [line, more] = lines.map(({ words }) => words.trim()).filter(Boolean);
  return line && !more && line.length <= most && !HIDDEN.test(line) ? line : undefined;
}

function readChoice(text: string, [head, ...body]: readonly Line[], end: number) {
  const name = head!.words.slice(CHOICE.length).trim();
  const at = body.findIndex(({ words, code }) => !code && words === THEN);
  const means = shown(at < 0 ? body : body.slice(0, at), MEANING);
  if (!NAME.test(name) || !means) return undefined;
  // Blank lines go, but the first line keeps its indent: it can be a list or code.
  const prepared =
    at < 0
      ? ""
      : text
          .slice(body[at]!.at + THEN.length, end)
          .trimEnd()
          .replace(/^(?:[^\S\n]*\n)+/u, "");
  return { name, means, ...(prepared ? { prepared } : {}) };
}

/** The question before the plan, or nothing when a part of it does not hold. */
function readQuestion(text: string, [, ...lines]: readonly Line[], end: number, most: number) {
  const heads = lines.flatMap(({ words, code }, i) =>
    !code && words.startsWith(CHOICE) ? [i] : [],
  );
  if (heads.length < 2 || heads.length > most) return undefined;
  const question = shown(lines.slice(0, heads[0]), QUESTION);
  const choices: Choice[] = [];
  for (const [i, head] of heads.entries()) {
    const next = heads[i + 1];
    const choice = readChoice(text, lines.slice(head, next), next ? lines[next]!.at : end);
    if (!choice) return undefined;
    choices.push(choice);
  }
  const names = new Set(choices.map(({ name }) => name.toLowerCase()));
  return question && names.size === choices.length ? { question, choices } : undefined;
}

export const bytes = (text: string) => new TextEncoder().encode(text).length;

/** A plan, or a question with a plan for each pick. `text` is what is published: it starts at `# Plan` and nothing is cut out of it. */
type Answer =
  | { readonly _tag: "plan"; readonly text: string; readonly files: Listed }
  | {
      readonly _tag: "question";
      readonly question: string;
      readonly choices: readonly Choice[];
      readonly text: string;
      readonly files: Listed;
    }
  | { readonly _tag: "malformed" }
  | { readonly _tag: "long" };

/** Words before the first marker are dropped. A bad list of files is `unknown`: it never costs a person the plan they paid for. */
export function readAnswer(answer: string, limits: Limits = usual): Answer {
  const lines = linesOf(answer);
  const marks = lines.flatMap(({ words, code }, i) =>
    !code && (words === PLAN || words === ASK) ? [i] : [],
  );
  const [first, second] = marks;
  const asks = first !== undefined && lines[first]!.words === ASK;
  const start = asks ? second : first;
  if (start === undefined || marks.length > (asks ? 2 : 1) || lines[start]!.words !== PLAN)
    return { _tag: "malformed" };
  const { at } = lines[start]!;
  const rows = lines.slice(start + 1);
  const list = rows.findLastIndex(({ words, code }) => !code && words === FILES);
  if (!(list < 0 ? rows : rows.slice(0, list)).some(({ words }) => words))
    return { _tag: "malformed" };
  const text = answer.slice(at);
  const files = readFiles(
    list < 0 ? [] : rows.slice(list + 1).map(({ words }) => words),
    limits.files,
  );
  if (!asks) return bytes(text) > limits.bytes ? { _tag: "long" } : { _tag: "plan", text, files };
  const asked = readQuestion(answer, lines.slice(first, start), at, limits.choices);
  if (!asked) return { _tag: "malformed" };
  // The pick's own text is published after the plan.
  const longest = Math.max(...asked.choices.map(({ prepared = "" }) => bytes(prepared)));
  return bytes(text) + longest > limits.bytes
    ? { _tag: "long" }
    : { _tag: "question", ...asked, text, files };
}

/** Goes into what a plan was made with. Raise it when `answerRules` asks for something else, so that older plans are made again. */
export const answerVersion = "1";
/** The rules of the answer, for the planner's prompt. They are printed from what `readAnswer` checks. */
export function answerRules(limits: Limits = usual) {
  const n = (value: number) => value.toLocaleString("en-US");
  const files = `${FILES}\n\n- src/help.ts\n- ${NEW} src/support.ts\n`;
  return `Your last message is the plan itself, in Markdown. Do not put the message in a code block.

~~~markdown
${PLAN}

The plan, in any Markdown.

${files}~~~

If one choice belongs to a person, and only then, put one question before the plan:

~~~markdown
${ASK}
Where does Help go?

${CHOICE} support
Our own page at /support.

${THEN}
What the plan does for this pick.

${CHOICE} outside
The chat provider's page.

${PLAN}

The rest, the same for each pick.

${files}~~~

- Write \`${PLAN}\` once, and \`${ASK}\` at most once.
- The question is one line of at most ${n(QUESTION)} characters. A choice says what it means in one line of at most ${n(MEANING)}.
- Give 2 to ${n(limits.choices)} choices. A name is one short word of letters, digits, \`-\` and \`_\`, and starts with a letter.
- \`${THEN}\` holds what the plan does for that pick. A pick without it needs another paid turn.
- End with \`${FILES}\`: every file whose content the plan depends on, at most ${n(limits.files)}. One path a line, from the root of the repository, each once. Write \`${NEW}\` before a file that the plan creates. Put nothing else after this heading.
- The plan, its list and the longest \`${THEN}\` have at most ${n(limits.bytes)} bytes together.
`;
}
