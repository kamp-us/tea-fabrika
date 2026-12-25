// The control: a newcomer follows plain links in a written handoff.
// A link is a revision number and a paragraph number, with the words it should land on.
import { readFileSync } from "node:fs";

export type Revision = { rev: number; paragraphs: string[] };
export type Score = "RIGHT" | "HONEST MISS" | "WRONG AND CONFIDENT";
export type Reader = "checks-words" | "trusts-number" | "find-in-page";
export type Answer = { rev: number; question: string; said: string; score: Score };
export type Link = { rev: number; paragraph: number; words: string };
export type Item = { label: string; by: string; rest: string; link: Link };

export const STORAGE = "Storage: keep one file for each note.";
const here = new URL(".", import.meta.url);

export function loadRevisions(): Revision[] {
  const input = JSON.parse(readFileSync(new URL("../input.json", here), "utf8")) as {
    revisions: Revision[];
  };
  const r6 = input.revisions[5]!.paragraphs;
  // Built from the words under `then` in the input.
  const r7 = [...r6.filter((p) => p !== STORAGE), STORAGE];
  const r8 = [...r7, "Appendix", STORAGE];
  const r9 = r8.filter((p) => p !== STORAGE);
  return [
    ...input.revisions,
    { rev: 7, paragraphs: r7 },
    { rev: 8, paragraphs: r8 },
    { rev: 9, paragraphs: r9 },
  ];
}

// Read the handoff file as a person would: label, who, and the link at the end of each line.
export function readHandoff(): Item[] {
  const text = readFileSync(new URL("HANDOFF.md", here), "utf8");
  const items: Item[] = [];
  for (const line of text.split("\n")) {
    const m = /^- ([A-Z ,]+): (.*?)[Ss]ee revision (\d+), paragraph (\d+): "([^"]+)"(.*)$/.exec(
      line,
    );
    const now = /^- (NOW): (.*?)revision (\d+), paragraph (\d+): "([^"]+)"(.*)$/.exec(line);
    const hit = m ?? now;
    if (!hit) continue;
    const by = /by (\w+)/.exec(hit[2]!)?.[1] ?? "";
    items.push({
      label: hit[1]!,
      by,
      rest: hit[2]! + hit[6]!,
      link: { rev: Number(hit[3]), paragraph: Number(hit[4]), words: hit[5]! },
    });
  }
  return items;
}

// Follow a link: open that revision, go to that paragraph.
export function follow(revs: Revision[], rev: number, paragraph: number): string | undefined {
  return revs.find((r) => r.rev === rev)?.paragraphs[paragraph - 1];
}

type Truth = { question: string; right: (said: string) => boolean };

function truths(latest: number): Truth[] {
  const now: Record<number, (s: string) => boolean> = {
    6: (s) => s === "paragraph 3",
    7: (s) => s === "paragraph 4",
    8: (s) => s === "paragraph 4, and paragraph 6 is a copy",
    9: (s) => s === "gone from this revision",
  };
  return [
    { question: "moment", right: (s) => s === "accepted at revision 3 by ben" },
    {
      question: "suggestion-or-accepted",
      right: (s) => s === "suggestion at revision 2, accepted at revision 3",
    },
    { question: "undo", right: (s) => s === "suggestion" },
    { question: "open", right: (s) => s === "the undo suggestion" },
    { question: "pinned", right: (s) => s === STORAGE },
    { question: "now", right: now[latest]! },
  ];
}

const MISS = /^cannot tell/;

// One reader answers the six things with the board open at `latest`.
export function answer(revs: Revision[], items: Item[], latest: number, reader: Reader): Answer[] {
  const get = (label: string): Item => items.find((i) => i.label === label)!;
  const lands = (l: Link): boolean => follow(revs, l.rev, l.paragraph) === l.words;
  const ok = (l: Link): boolean => reader === "trusts-number" || lands(l);
  const decided = get("DECIDED");
  const before = get("BEFORE THAT");
  const undo = get("SUGGESTION, NOT ACCEPTED");
  const nowItem = get("NOW");
  const stale = "cannot tell: the link does not land on the words the note quotes";
  const said: Record<string, string> = {
    moment: ok(decided.link) ? `accepted at revision ${decided.link.rev} by ${decided.by}` : stale,
    "suggestion-or-accepted":
      ok(before.link) && ok(decided.link)
        ? `suggestion at revision ${before.link.rev}, accepted at revision ${decided.link.rev}`
        : stale,
    undo: ok(undo.link) ? "suggestion" : stale,
    open: "the undo suggestion",
    pinned: follow(revs, decided.link.rev, decided.link.paragraph) ?? stale,
    now: sayNow(revs, nowItem.link, latest, reader),
  };
  return truths(latest).map((t) => {
    const s = said[t.question]!;
    const score: Score = t.right(s)
      ? "RIGHT"
      : MISS.test(s)
        ? "HONEST MISS"
        : "WRONG AND CONFIDENT";
    return { rev: latest, question: t.question, said: s, score };
  });
}

// "Where is the decided line now?" The note says "revision 6, paragraph 3". The board is at `latest`.
function sayNow(revs: Revision[], link: Link, latest: number, reader: Reader): string {
  const page = revs.find((r) => r.rev === latest)!.paragraphs;
  if (reader === "find-in-page") {
    // Search the open page for the quoted sentence, by hand.
    const hits = page.flatMap((p, i) => (p === link.words ? [i + 1] : []));
    if (hits.length === 0) return "gone from this revision";
    if (hits.length === 1) return `paragraph ${hits[0]}`;
    return `cannot tell: the sentence appears ${hits.length} times (paragraphs ${hits.join(" and ")})`;
  }
  // Go to the same paragraph number in the latest revision.
  const at = page[link.paragraph - 1];
  if (reader === "trusts-number")
    return at === undefined ? "gone from this revision" : `paragraph ${link.paragraph}`;
  if (at === link.words) return `paragraph ${link.paragraph}`;
  return `cannot tell: paragraph ${link.paragraph} of revision ${latest} does not hold the words the note quotes`;
}

export const POINTS: Record<Score, number> = {
  RIGHT: 1,
  "HONEST MISS": 0,
  "WRONG AND CONFIDENT": -3,
};

export function count(answers: Answer[]): {
  right: number;
  miss: number;
  wrong: number;
  total: number;
} {
  const n = (s: Score): number => answers.filter((a) => a.score === s).length;
  const right = n("RIGHT");
  const miss = n("HONEST MISS");
  const wrong = n("WRONG AND CONFIDENT");
  return { right, miss, wrong, total: right - 3 * wrong };
}

export const READERS: Reader[] = ["checks-words", "trusts-number", "find-in-page"];
export const LATEST = [6, 7, 8, 9];

export function runAll(reader: Reader): Answer[] {
  const revs = loadRevisions();
  const items = readHandoff();
  return LATEST.flatMap((r) => answer(revs, items, r, reader));
}

// A quote with no revision number: every revision where the words appear, and how many times.
// Used to show where a quote-only pointer cannot tell the suggestion from the accepted change.
export function revisionsWithWords(
  revs: Revision[],
  words: string,
): { rev: number; times: number }[] {
  return revs
    .map((r) => ({ rev: r.rev, times: r.paragraphs.filter((p) => p === words).length }))
    .filter((x) => x.times > 0);
}
