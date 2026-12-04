// A design tryout, B "the crew", for the family language study: not part of the app's bundle.
// Everyone at work on one list (people, agents, programs, connectors), one signed state line each.
// `crew | inbox | trace`: the crew picks who to look at; the inbox holds the questions waiting on
// you, and answering one happens there alone; the trace shows the picked thing's record, read-only.
//
// The records are the five moments of the guideline page, as typed facts. Both faces read these
// same records: the crew's rows and the trace's steps are views of them, never copies.
//
//   you        your turn: approve plan v1 on #7                   apps/fabrika/src/asks.ts, `seven`
//   @lead      waits on you on #7, 5 min                          the same ticket's lane
//   @scout     stopped at review on Demlik #710, reason lost      experiments/85 at c01c284
//   @tracker   idle                                               made up, to show a quiet row
//   @ledger    wrote an entry stamped with build 9bbd88e          fabrikalfa/src/LedgerWriter.ts
//   @github    a check on #3139 running 35 min, no output yet     CI run 46815253109

/**
 * The middle program's name: a working name, not the owner's pick. Every place the page, the
 * registry and the shots script name it reads this one constant, so a rename is one line.
 */
export const INBOX = "inbox";

/** When a fact was written: on 2026-10-27, in UTC, as the `seven` stand-in's clock. */
const at = (hour: number, minute: number): number => Date.UTC(2026, 9, 27, hour, minute);

/** The time the desk is looked at: the `seven` stand-in's 10:14. */
export const NOW = at(10, 14);

type Kind = "person" | "agent" | "program" | "connector";

/**
 * What one member is doing now. Each case carries what its words need, so a state with no words
 * cannot be built. `unknown` is its own case (P4): it never reads as done or refused.
 */
export type State =
  | { readonly tag: "turn"; readonly what: string; readonly since: number }
  | { readonly tag: "waiting"; readonly on: string; readonly since: number }
  | { readonly tag: "running"; readonly doing: string; readonly since: number; readonly heard: string }
  | { readonly tag: "started"; readonly what: string; readonly since: number }
  | { readonly tag: "done"; readonly did: string; readonly at: number }
  | { readonly tag: "refused"; readonly why: string; readonly at: number }
  | { readonly tag: "unknown"; readonly what: string; readonly lost: string; readonly at: number }
  | { readonly tag: "idle"; readonly since: number };

/** One step of a member's work, signed by whoever wrote it (P5). */
export interface Step {
  readonly at: number;
  readonly by: string;
  readonly mark: "done" | "refused" | "running" | "started" | "unknown" | "turn";
  readonly text: string;
  /** Typed words, drawn in mono: a fact's own name, a command, a hash. */
  readonly code?: string;
  readonly meta?: string;
}

export interface Member {
  readonly id: string;
  readonly handle: string;
  /**
   * The letters in the member's mark: one letter, or two where a first letter is shared
   * (@lead and @ledger). The shape says the kind; the badge tells members apart. No two match.
   */
  readonly badge: string;
  readonly kind: Kind;
  /** What the work is on: a ticket, a repo, a pull request. */
  readonly on: string;
  /** The work's own title, as its source names it. */
  readonly title: string;
  readonly state: State;
  readonly steps: readonly Step[];
  /** Facts the trace lists under the steps, as label and value. */
  readonly facts?: readonly { readonly term: string; readonly value: string; readonly code?: boolean }[];
}

export const KINDS: readonly { readonly kind: Kind; readonly word: string }[] = [
  { kind: "person", word: "People" },
  { kind: "agent", word: "Agents" },
  { kind: "program", word: "Programs" },
  { kind: "connector", word: "Connectors" },
];

const SEVEN_TITLE = "`fabrika post` prints the ticket number twice";

const sevenSteps: readonly Step[] = [
  { at: at(10, 2), by: "you", mark: "started", text: "filed #7" },
  { at: at(10, 2), by: "@lead", mark: "started", text: "triage started" },
  { at: at(10, 3), by: "@lead", mark: "done", text: "triage: sent to plan", meta: "$0.11 · 1 turn" },
  { at: at(10, 3), by: "@lead", mark: "started", text: "plan started" },
  { at: at(10, 9), by: "@lead", mark: "done", text: "plan v1, 2 tasks", meta: "$0.38 · 9 turns" },
  { at: at(10, 9), by: "@lead", mark: "started", text: "asked you to approve plan v1" },
];

const crew: readonly Member[] = [
  {
    id: "you",
    badge: "Y",
    handle: "you",
    kind: "person",
    on: "#7",
    title: SEVEN_TITLE,
    state: { tag: "turn", what: "approve plan v1", since: at(10, 9) },
    steps: sevenSteps,
  },
  {
    id: "lead",
    badge: "Ld",
    handle: "@lead",
    kind: "agent",
    on: "#7",
    title: SEVEN_TITLE,
    state: { tag: "waiting", on: "you to approve plan v1", since: at(10, 9) },
    steps: sevenSteps,
    facts: [
      { term: "Plan", value: "v1, 2 tasks" },
      { term: "Cost", value: "$0.49" },
      { term: "Trace", value: "runs --ticket 7", code: true },
    ],
  },
  {
    id: "scout",
    badge: "S",
    handle: "@scout",
    kind: "agent",
    on: "Demlik #710",
    title: "operate on a Demlik ticket, through tsh",
    state: { tag: "unknown", what: "stopped at review", lost: "reason lost", at: at(10, 1) },
    steps: [
      { at: at(9, 49), by: "@scout", mark: "started", text: "operate started on Demlik #710" },
      { at: at(9, 52), by: "@scout", mark: "done", text: "build: a change in 2.5 min", meta: "demlik#713, CI green" },
      { at: at(9, 52), by: "@scout", mark: "started", text: "review started, round 1" },
      {
        at: at(10, 1),
        by: "@scout",
        mark: "refused",
        text: "code's form check refused the reviewer's form",
        code: "stuck:draft_failed",
      },
      {
        at: at(10, 1),
        by: "@scout",
        mark: "unknown",
        text: "why it was refused: not recorded",
        meta: "the run ended at review · $1.15 · 11.6 min",
      },
    ],
    facts: [
      { term: "Ended", value: "stuck:review", code: true },
      { term: "Pull request", value: "demlik#713, open, no comments" },
      { term: "Lost", value: "the list of problems: the step, its trace and its kept state all dropped it" },
    ],
  },
  {
    id: "tracker",
    badge: "T",
    handle: "@tracker",
    kind: "program",
    on: "tea-fabrika",
    title: "the tracker's ledger reader",
    state: { tag: "idle", since: at(10, 9) },
    steps: [{ at: at(10, 9), by: "@tracker", mark: "done", text: "read #7's 7 entries" }],
  },
  {
    id: "ledger",
    badge: "Lg",
    handle: "@ledger",
    kind: "program",
    on: "fabrikalfa",
    title: "the Ledger writer in fabrikalfa's Worker",
    state: { tag: "done", did: "wrote an entry, stamped build 9bbd88e", at: at(10, 12) },
    steps: [
      { at: at(10, 11), by: "@ledger", mark: "started", text: "Worker started, build captured once" },
      { at: at(10, 12), by: "@ledger", mark: "done", text: "wrote an entry stamped with build", code: "9bbd88e" },
    ],
    facts: [
      { term: "Slot", value: "build", code: true },
      { term: "vcs.ref.head.revision", value: "9bbd88e", code: true },
      { term: "Writer", value: "LedgerWriter.ts, wrapRemote(BuildStamp)" },
    ],
  },
  {
    id: "github",
    badge: "G",
    handle: "@github",
    kind: "connector",
    on: "#3139",
    title: "Keep finished Effect spans in memory",
    state: { tag: "running", doing: "check running", since: at(9, 39), heard: "no output yet" },
    steps: [{ at: at(9, 39), by: "@github", mark: "started", text: "check started", meta: "run 46815253109" }],
    facts: [
      { term: "Pull request", value: "#3139" },
      { term: "Run", value: "46815253109" },
    ],
  },
];

/** Two members with one badge cannot be told apart: the crew is refused, not drawn. */
const distinct = (members: readonly Member[]): readonly Member[] => {
  const seen = new Map<string, string>();

  for (const m of members) {
    const other = seen.get(m.badge.toLowerCase());

    if (other !== undefined) {
      throw new Error(`${m.handle} and ${other} share the badge ${m.badge}`);
    }

    seen.set(m.badge.toLowerCase(), m.handle);
  }

  return members;
};

export const CREW: readonly Member[] = distinct(crew);

/**
 * #7's ask, as the app's ask shows it (packages/pipeline/src/tickets/ask.ts): the question, its
 * picks, the rec with how sure it is, and the evidence behind it. The rec's words are made up.
 */
export const SEVEN_ASK = {
  id: "seven",
  what: "Approve plan v1?",
  by: "@lead",
  /** The member whose record the trace shows when this question is picked in the inbox. */
  about: "lead",
  on: "#7",
  title: SEVEN_TITLE,
  since: at(10, 9),
  picks: [
    { pick: "approve", does: "Take the plan's two tasks and start the build" },
    { pick: "no", does: "Keep the lane parked for a new plan" },
  ],
  rec: {
    pick: "approve",
    sure: 95,
    why: "Both tasks have a test, and no question is open",
    cost: "The build runs next, about 6 agent minutes",
  },
  evidence: {
    summary: "Name the number once in each line.",
    tasks: ["t-1: print the ticket number once in `fabrika post`", "t-2: a test that reads the posted line"],
    made: "@lead in 9 turns, $0.38",
  },
} as const;

/** "5 min", "35 min", "1 h 4 min": how long, in words. */
export const lasted = (from: number, to: number = NOW): string => {
  const min = Math.max(0, Math.round((to - from) / 60_000));

  if (min < 1) {
    return "just now";
  }

  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
};

/** "10:09", in UTC, as the stand-in's clock. */
export const clock = (t: number): string => new Date(t).toISOString().slice(11, 16);

/** A state's mark and word: the family's grammar (P6). The mark is never alone (P2, 1.4.1). */
export const markOf = (tag: State["tag"] | Step["mark"]): { readonly mark: string; readonly word: string } => {
  switch (tag) {
    case "turn":
      return { mark: "◆", word: "your turn" };
    case "waiting":
      return { mark: "○", word: "waiting" };
    case "running":
      return { mark: "●", word: "running" };
    case "started":
      return { mark: "→", word: "started" };
    case "done":
      return { mark: "✓", word: "done" };
    case "refused":
      return { mark: "✕", word: "refused" };
    case "unknown":
      return { mark: "?", word: "unknown" };
    case "idle":
      return { mark: "–", word: "idle" };
  }
};

/** The one state line a member signs: what it is doing, and for how long when it runs (P3). */
export const lineOf = (s: State): { readonly words: string; readonly when: string } => {
  switch (s.tag) {
    case "turn":
      return { words: `Your turn: ${s.what}`, when: lasted(s.since) };
    case "waiting":
      return { words: `Waiting on ${s.on}`, when: lasted(s.since) };
    case "running":
      return { words: `${s.doing}, ${s.heard}`, when: lasted(s.since) };
    case "started":
      return { words: s.what, when: lasted(s.since) };
    case "done":
      return { words: s.did, when: clock(s.at) };
    case "refused":
      return { words: s.why, when: clock(s.at) };
    case "unknown":
      return { words: `${s.what}, ${s.lost}`, when: clock(s.at) };
    case "idle":
      return { words: "Idle", when: `since ${clock(s.since)}` };
  }
};

/** The line a screen reader hears for a member's row: who, the state word, the line, where. */
export const spokenOf = (m: Member): string => {
  const { words, when } = lineOf(m.state);
  const kind = m.kind === "person" ? "" : `, ${m.kind}`;
  const word = markOf(m.state.tag).word;
  // Said once: "Your turn: approve plan v1", never "your turn: Your turn: approve plan v1".
  const said = words.toLowerCase().startsWith(word) ? words : `${word}: ${words}`;
  return `${m.handle}${kind}, ${said}, ${when}, on ${m.on}`;
};
