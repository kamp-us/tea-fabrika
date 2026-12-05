import type { AskShown } from "@kampus/pipeline/tickets/ask";

// Round 3 of the family language study: today's real pipe, `tracker | ticket | trace`, and one new
// source beside it, `who | trace`. A tryout on a throwaway branch, not part of the app's bundle.
//
// Every fixture is one real moment of this repo's own work, read from GitHub on 2026-12-04:
//
//   #1952  GitHub: Run a GraphQL operation                  issue, its comments
//   #3130  Run native GraphQL operations through GitHub.call  PR: commits, reviews, check runs
//   #2824  Codehost on GitHub: a true lease ...              issue, its comments
//   #3134  Pin the updateRefs lease shapes ...               PR: commit, review, check runs
//
// Times are the commits', comments' and check runs' own, in UTC. Two things are not on record and
// are drawn as this study's reading of it: the ask on #1952 (the decision to land #3130 with two
// criteria still open was made, but no `asked` fact holds it), and the signers' names (@plan,
// @build, @review, @lead are the repo's step agents; GitHub shows one account for all of them).

/** A time on the ledger: UTC, December 2026. */
const dec = (day: number, h: number, m: number, s = 0): number => Date.UTC(2026, 11, day, h, m, s);

type Kind = "person" | "agent" | "program" | "connector";

export interface Signer {
  readonly handle: string;
  /** One letter, or two where a first letter is shared. No two signers match. */
  readonly badge: string;
  readonly kind: Kind;
}

const signers = {
  you: { handle: "you", badge: "Y", kind: "person" },
  lead: { handle: "@lead", badge: "Ld", kind: "agent" },
  plan: { handle: "@plan", badge: "P", kind: "agent" },
  build: { handle: "@build", badge: "B", kind: "agent" },
  review: { handle: "@review", badge: "R", kind: "agent" },
  github: { handle: "@github", badge: "G", kind: "connector" },
  stryker: { handle: "stryker", badge: "S", kind: "program" },
  turbo: { handle: "turbo", badge: "Tu", kind: "program" },
  config: { handle: "config", badge: "C", kind: "program" },
  workflows: { handle: "workflows", badge: "W", kind: "program" },
  gitleaks: { handle: "gitleaks", badge: "Gl", kind: "program" },
  required: { handle: "ci-required", badge: "Cr", kind: "program" },
} as const satisfies Record<string, Signer>;

export type SignerId = keyof typeof signers;

/** Two signers with one badge cannot be told apart: the list is refused, not drawn. */
const distinct = <T extends Record<string, Signer>>(all: T): T => {
  const seen = new Map<string, string>();

  for (const s of Object.values(all)) {
    const other = seen.get(s.badge.toLowerCase());

    if (other !== undefined) {
      throw new Error(`${s.handle} and ${other} share the badge ${s.badge}`);
    }

    seen.set(s.badge.toLowerCase(), s.handle);
  }

  return all;
};

export const SIGNERS: Readonly<Record<SignerId, Signer>> = distinct(signers);

/**
 * A state's mark. `unknown` is its own case (P4): never done, never refused. `turn` is a record of
 * a wait on a person; only the ticket's card asks.
 */
export type Mark = "turn" | "waiting" | "running" | "started" | "done" | "refused" | "cancelled" | "unknown" | "idle";

/** One row of a lane: a step, a wait on a person, or a check, signed by who ran it (P5). */
export interface Row {
  readonly id: string;
  readonly step: string;
  readonly by: SignerId;
  readonly from: number;
  /** `null`: still going at the moment shown, so its bar runs to now and says for how long (P3). */
  readonly to: number | null;
  readonly mark: Mark;
  readonly text: string;
  readonly rows?: readonly Row[];
}

export interface Lane {
  readonly n: number;
  readonly rows: readonly Row[];
}

/** A fact on the ticket, signed: the ticket's activity. */
export interface Fact {
  readonly at: number;
  readonly by: SignerId;
  readonly text: string;
}

/** The ticket's one card: whose turn it is, or what runs, or what is not known. */
export type Head =
  | { readonly tag: "ask"; readonly by: SignerId; readonly since: number; readonly ask: AskShown }
  | {
      readonly tag: "running";
      readonly by: SignerId;
      readonly what: string;
      readonly since: number;
      readonly heard: string;
    }
  | { readonly tag: "unknown"; readonly what: string; readonly lost: string; readonly since: number }
  | { readonly tag: "idle"; readonly what: string; readonly since: number };

export interface Ticket {
  readonly number: number;
  readonly title: string;
  readonly filed: { readonly at: number; readonly by: SignerId };
  readonly body: readonly string[];
  readonly head: Head;
  /** What the card said before, once a person answered: the answer, signed. */
  readonly answered?: Fact;
  readonly lanes: readonly Lane[];
  readonly facts: readonly Fact[];
  readonly props: readonly { readonly term: string; readonly value: string; readonly code?: boolean }[];
}

/** One row of the tracker: a ticket and its one state line. */
export interface Listed {
  readonly number: number;
  readonly title: string;
  readonly mark: Mark;
  readonly line: string;
  readonly when: number | null;
}

/** One row of `who`: someone at work, their one signed state line, and the ticket it is on. */
export interface AtWork {
  readonly id: string;
  readonly who: SignerId;
  readonly on: string;
  /** What `who` sends down its pipe when the row is picked: trace's and ticket's own input. */
  readonly ticket: number;
  readonly mark: Mark;
  readonly line: string;
  /** For a running or waiting state, since when; else when it happened. */
  readonly at: number;
}

export interface World {
  readonly now: number;
  readonly tickets: ReadonlyMap<number, Ticket>;
  readonly tracker: readonly Listed[];
  readonly who: readonly AtWork[];
}

// The ask on #1952, in today's ask shape (packages/pipeline/src/tickets/ask.ts). Its evidence is
// #3130 at its last head, 34b4d2cce: the real checks, the real recheck, the real diff stat.
const HEAD = "34b4d2ccebac4c00c27baa46fdca498270896987";

export const LAND: AskShown = {
  ask: "land-3130",
  saw: "sha256:a93d813f401cdb3675c4d8cf8624a6a7a2fa8444a60200b31d36d7637fa242ed",
  shows: {
    what: "Land #3130 while #1952 keeps two criteria open?",
    picks: [
      { pick: "land", does: "Merge the client now; #1952 stays open for TS377135 and the live read" },
      { pick: "hold", does: "Keep #3130 in draft until the one live GitHub read has run" },
    ],
    ticket: {
      title: "GitHub: Run a GraphQL operation",
      body: "A caller declares a GraphQL operation with Effect's own effect/graphql and runs it with the same GitHub.call.",
    },
    evidence: {
      _tag: "change",
      head: HEAD,
      text: "Two-way door for the client; no ref-update operation ships here. Outside packages still get TS377135 through the re-export, and no live GitHub read was run.",
      checks: [
        { name: "gitleaks", state: "passed" },
        { name: "config", state: "passed" },
        { name: "workflows", state: "passed" },
        { name: "turbo", state: "passed in 5 min 7 s" },
        { name: "ci-required", state: "passed" },
        { name: "stryker", state: "running, no output yet" },
      ],
      review:
        "Recheck at 630d49d0c: the span fix works; one blocker, pnpm lint fails on three unused imports, fixed in 34b4d2cce.",
      rules: [],
      diff: [
        "21 files changed, 78100 insertions(+), 135 deletions(-)",
        " kalfa/github/fixtures/github.schema.graphql     | 76600 +++",
        " kalfa/github/src/GitHubGraphQL.test.ts          |   495 +",
        " .kalfa/quests/kalfa-github-1952-PLAN.md         |   295 +",
        " kalfa/github/src/internal/graphql.ts            |   225 +",
        " kalfa/github/src/GitHub.ts                      |   111 +-",
      ].join("\n"),
    },
    rec: {
      _tag: "pick",
      pick: "land",
      why: "All 7 review findings are fixed, each with a law seen red first",
      cost: "#1952 stays open: TS377135 outside the package, and no live read yet",
      sure: 80,
    },
  },
};

const ASKED = dec(2, 5, 21);
/** #3130 on main: merge 69e264a. */
const MERGED = dec(2, 5, 44, 46);

/** #1952's first lane, 2026-12-01: plan, laws, build, a blocked review, the fix's laws. */
const lane1952: Lane = {
  n: 1,
  rows: [
    {
      id: "p",
      step: "plan",
      by: "plan",
      from: dec(1, 15, 58, 2),
      to: dec(1, 16, 8, 45),
      mark: "done",
      text: "plan committed, 38bdf10",
    },
    {
      id: "l",
      step: "laws",
      by: "build",
      from: dec(1, 16, 9, 10),
      to: dec(1, 16, 15, 54),
      mark: "done",
      text: "call laws and schema snapshot, 0bc86ac",
    },
    {
      id: "b",
      step: "build",
      by: "build",
      from: dec(1, 16, 16, 13),
      to: dec(1, 16, 38, 17),
      mark: "done",
      text: "6 commits, last 18e82aa",
    },
    {
      id: "r",
      step: "review",
      by: "review",
      from: dec(1, 16, 38, 48),
      to: dec(1, 16, 54, 38),
      mark: "refused",
      text: "blocked: 7 findings, 2 of them P0",
    },
    {
      id: "f",
      step: "laws",
      by: "build",
      from: dec(1, 16, 54, 38),
      to: dec(1, 16, 56, 48),
      mark: "done",
      text: "replay and variable cases, 0b9f9e9",
    },
  ],
};

/** #3130's checks on 34b4d2cce: the first run cancelled, then the second, stryker still going. */
const checks3130 = (now: number): Row => {
  const strykerEnd = dec(2, 5, 39, 24);
  const going = now < strykerEnd;
  return {
    id: "c",
    step: "checks",
    by: "github",
    from: dec(2, 5, 12, 27),
    to: going ? null : strykerEnd,
    mark: going ? "running" : "done",
    text: going ? "5 of 6 passed, stryker running" : "6 of 6 passed",
    rows: [
      {
        id: "c1",
        step: "gitleaks",
        by: "gitleaks",
        from: dec(2, 5, 12, 27),
        to: dec(2, 5, 12, 57),
        mark: "done",
        text: "passed",
      },
      {
        id: "c2",
        step: "turbo",
        by: "turbo",
        from: dec(2, 5, 12, 59),
        to: dec(2, 5, 14, 49),
        mark: "cancelled",
        text: "cancelled",
      },
      {
        id: "c3",
        step: "ci-required",
        by: "required",
        from: dec(2, 5, 14, 51),
        to: dec(2, 5, 14, 55),
        mark: "refused",
        text: "failed: turbo was cancelled",
      },
      {
        id: "c4",
        step: "config",
        by: "config",
        from: dec(2, 5, 14, 58),
        to: dec(2, 5, 15, 4),
        mark: "done",
        text: "passed",
      },
      {
        id: "c5",
        step: "turbo",
        by: "turbo",
        from: dec(2, 5, 15, 6),
        to: dec(2, 5, 20, 13),
        mark: "done",
        text: "passed",
      },
      {
        id: "c6",
        step: "ci-required",
        by: "required",
        from: dec(2, 5, 20, 15),
        to: dec(2, 5, 20, 22),
        mark: "done",
        text: "passed",
      },
      {
        id: "c7",
        step: "stryker",
        by: "stryker",
        from: dec(2, 5, 14, 51),
        to: going ? null : strykerEnd,
        mark: going ? "running" : "done",
        text: going ? "no output yet" : "passed",
      },
    ],
  };
};

/** #1952's second lane, 2026-12-02: the fix round, two rechecks, checks, and the wait on you. */
const lane1952b = (now: number, answered: number | null): Lane => ({
  n: 2,
  rows: [
    {
      id: "f2",
      step: "build",
      by: "build",
      from: dec(2, 5, 1, 47),
      to: dec(2, 5, 4, 5),
      mark: "done",
      text: "fix round, main merged in, e28af8e",
    },
    {
      id: "r2",
      step: "review",
      by: "review",
      from: dec(2, 5, 4, 5),
      to: dec(2, 5, 8, 6),
      mark: "refused",
      text: "the GraphQL span keeps the result",
    },
    {
      id: "f3",
      step: "build",
      by: "build",
      from: dec(2, 5, 8, 6),
      to: dec(2, 5, 10, 26),
      mark: "done",
      text: "one span wrapper, 630d49d",
    },
    {
      id: "r3",
      step: "review",
      by: "review",
      from: dec(2, 5, 10, 26),
      to: dec(2, 5, 11, 51),
      mark: "refused",
      text: "lint: 3 unused imports",
    },
    {
      id: "f4",
      step: "build",
      by: "build",
      from: dec(2, 5, 11, 51),
      to: dec(2, 5, 12, 16),
      mark: "done",
      text: "imports dropped, 34b4d2c",
    },
    checks3130(now),
    answered === null
      ? { id: "w", step: "waits on you", by: "you", from: ASKED, to: null, mark: "turn", text: "land #3130?" }
      : { id: "w", step: "answered", by: "you", from: ASKED, to: answered, mark: "done", text: "took the rec: land" },
    ...(answered === null
      ? []
      : [
          {
            id: "q",
            step: "land",
            by: "lead",
            from: answered,
            to: now >= MERGED ? MERGED : null,
            mark: now >= MERGED ? "done" : "running",
            text: now >= MERGED ? "merged, 69e264a" : "merge waits on stryker",
          } satisfies Row,
        ]),
  ],
});

const body1952 = [
  "A caller declares a GraphQL operation with Effect's own `effect/graphql`, as `GraphQL.query` or `GraphQL.mutation`, and runs it with the same `GitHub.call`.",
  "This covers what GitHub offers only in GraphQL: dequeue, resolve a review thread, ready and draft, auto-merge, whether a check is required.",
];

const facts1952: readonly Fact[] = [
  {
    at: dec(1, 15, 58, 2),
    by: "lead",
    text: "Plan started on main at 73f174f. Library only: no live GraphQL read, no ref changes.",
  },
  {
    at: dec(1, 16, 16, 13),
    by: "lead",
    text: "The laws found an adopter blocker: outside the package, `GraphQL.query` still fails with `TS377135`.",
  },
  {
    at: dec(1, 16, 54, 38),
    by: "review",
    text: "Blocked at 18e82aa: 7 findings. The worst: a 4xx with GraphQL errors made login send a mutation twice.",
  },
  {
    at: dec(2, 5, 4, 5),
    by: "lead",
    text: "Fix round pushed. GraphQL errors now win over both resends; law GQ4 checks one POST goes out.",
  },
  {
    at: dec(2, 5, 8, 6),
    by: "review",
    text: "Recheck: one new blocker came with the merge. The GraphQL span keeps the result and the error.",
  },
  {
    at: dec(2, 5, 11, 51),
    by: "review",
    text: "Recheck: the span fix works. `pnpm lint` fails on three unused imports.",
  },
];

/** Moment A: 2026-12-02, #3130's required checks green at 05:20, stryker still running. */
export const worldA = (now: number, answered: number | null): World => {
  const strykerRuns = now < dec(2, 5, 39, 24);
  const t1952: Ticket = {
    number: 1952,
    title: "GitHub: Run a GraphQL operation",
    filed: { at: Date.UTC(2026, 10, 22, 22, 20), by: "you" },
    body: body1952,
    head:
      answered === null
        ? { tag: "ask", by: "lead", since: ASKED, ask: LAND }
        : {
            tag: "running",
            by: "lead",
            what: "Landing #3130",
            since: answered,
            heard: strykerRuns ? "the merge waits on stryker, which has said nothing yet" : "stryker passed",
          },
    ...(answered === null ? {} : { answered: { at: answered, by: "you", text: "Took the rec: land #3130" } }),
    lanes: [lane1952, lane1952b(now, answered)],
    facts: facts1952,
    props: [
      { term: "State", value: "Open" },
      { term: "Pull request", value: "#3130, ready" },
      { term: "Head", value: "34b4d2c", code: true },
      { term: "Checks", value: strykerRuns ? "5 of 6 passed, 1 running" : "6 of 6 passed" },
      { term: "Parent", value: "#1753" },
      { term: "Filed", value: "Nov 22, by you" },
    ],
  };
  const t2824 = ticket2824(now, false);
  return {
    now,
    tickets: new Map([
      [1952, t1952],
      [2824, t2824],
    ]),
    tracker: [
      answered === null
        ? { number: 1952, title: t1952.title, mark: "turn", line: "Waits on you: land #3130?", when: ASKED }
        : { number: 1952, title: t1952.title, mark: "running", line: "Landing #3130", when: answered },
      { number: 2824, title: t2824.title, mark: "waiting", line: "Waits on #3130 to land", when: dec(1, 16, 55, 35) },
      ...QUIET,
    ],
    who: [
      answered === null
        ? { id: "you", who: "you", on: "#1952", ticket: 1952, mark: "turn", line: "Your turn: land #3130?", at: ASKED }
        : {
            id: "you",
            who: "you",
            on: "#1952",
            ticket: 1952,
            mark: "done",
            line: "Took the rec: land #3130",
            at: answered,
          },
      answered === null
        ? {
            id: "lead",
            who: "lead",
            on: "#1952",
            ticket: 1952,
            mark: "waiting",
            line: "Waiting on you: land #3130?",
            at: ASKED,
          }
        : {
            id: "lead",
            who: "lead",
            on: "#1952",
            ticket: 1952,
            mark: "running",
            line: "Landing #3130, waits on stryker",
            at: answered,
          },
      {
        id: "build",
        who: "build",
        on: "#1952",
        ticket: 1952,
        mark: "done",
        line: "Dropped 3 unused imports, 34b4d2c",
        at: dec(2, 5, 12, 16),
      },
      {
        id: "review",
        who: "review",
        on: "#1952",
        ticket: 1952,
        mark: "refused",
        line: "Recheck: lint fails on 3 imports",
        at: dec(2, 5, 11, 51),
      },
      {
        id: "plan",
        who: "plan",
        on: "#2824",
        ticket: 2824,
        mark: "waiting",
        line: "Adapter plan kept; waits on #3130",
        at: dec(1, 16, 10, 18),
      },
      strykerRuns
        ? {
            id: "stryker",
            who: "stryker",
            on: "PR #3130",
            ticket: 1952,
            mark: "running",
            line: "Running, no output yet",
            at: dec(2, 5, 14, 51),
          }
        : {
            id: "stryker",
            who: "stryker",
            on: "PR #3130",
            ticket: 1952,
            mark: "done",
            line: "Passed in 24 min 33 s",
            at: dec(2, 5, 39, 24),
          },
      {
        id: "turbo",
        who: "turbo",
        on: "PR #3130",
        ticket: 1952,
        mark: "done",
        line: "Passed in 5 min 7 s",
        at: dec(2, 5, 20, 13),
      },
      {
        id: "github",
        who: "github",
        on: "PR #3130",
        ticket: 1952,
        mark: strykerRuns ? "running" : "done",
        line: strykerRuns ? "Watching 6 checks on 34b4d2c: 5 passed" : "6 checks on 34b4d2c passed",
        at: dec(2, 5, 12, 27),
      },
    ],
  };
};

/** Open tickets of the same day with no lane running: real titles, no made-up state. */
const QUIET: readonly Listed[] = [
  {
    number: 3148,
    title: "Give every open PR a next action, an owner, and a finish condition",
    mark: "idle",
    line: "No lane",
    when: null,
  },
  {
    number: 3118,
    title: "libfabrika: distinguish restarting an ended child from overriding the brake in the runner alarm matrix",
    mark: "idle",
    line: "No lane",
    when: null,
  },
  {
    number: 3104,
    title: "libfabrika: the real repository fixture silently clones an empty SHA-256 origin as SHA-1 on Git 2.40.1",
    mark: "idle",
    line: "No lane",
    when: null,
  },
  {
    number: 3086,
    title: "Document how to queue only the reviewed bottom PR of a native stack",
    mark: "idle",
    line: "No lane",
    when: null,
  },
  {
    number: 3084,
    title: "Give local lint time to finish and hand the lead an unstaged plan",
    mark: "idle",
    line: "No lane",
    when: null,
  },
];

/** #3134's checks on c66368fdf, 2026-12-02. GitHub's record of `config` says both "in progress" and "success". */
const checks3134: Row = {
  id: "k",
  step: "checks",
  by: "github",
  from: dec(2, 5, 44, 54),
  to: dec(2, 5, 55, 39),
  mark: "unknown",
  text: "5 passed, config not known",
  rows: [
    {
      id: "k1",
      step: "gitleaks",
      by: "gitleaks",
      from: dec(2, 5, 44, 54),
      to: dec(2, 5, 45, 34),
      mark: "done",
      text: "passed",
    },
    {
      id: "k2",
      step: "turbo",
      by: "turbo",
      from: dec(2, 5, 45, 7),
      to: dec(2, 5, 48, 43),
      mark: "cancelled",
      text: "cancelled",
    },
    {
      id: "k3",
      step: "ci-required",
      by: "required",
      from: dec(2, 5, 48, 45),
      to: dec(2, 5, 48, 56),
      mark: "refused",
      text: "failed: turbo was cancelled",
    },
    {
      id: "k4",
      step: "stryker",
      by: "stryker",
      from: dec(2, 5, 48, 28),
      to: dec(2, 5, 48, 37),
      mark: "done",
      text: "passed",
    },
    {
      id: "k5",
      step: "config",
      by: "config",
      from: dec(2, 5, 48, 58),
      to: dec(2, 5, 49, 5),
      mark: "unknown",
      text: "says in progress, and success at 05:49",
    },
    {
      id: "k6",
      step: "turbo",
      by: "turbo",
      from: dec(2, 5, 49, 7),
      to: dec(2, 5, 55, 25),
      mark: "done",
      text: "passed",
    },
    {
      id: "k7",
      step: "ci-required",
      by: "required",
      from: dec(2, 5, 55, 27),
      to: dec(2, 5, 55, 39),
      mark: "done",
      text: "passed",
    },
  ],
};

const ticket2824 = (now: number, landed: boolean): Ticket => ({
  number: 2824,
  title: "Codehost on GitHub: a true lease on a commit's ref move, through GraphQL updateRefs",
  filed: { at: Date.UTC(2026, 10, 30, 10, 49), by: "you" },
  body: [
    "GitHub's `updateRefs` mutation moves refs atomically, with an exact old-OID precondition, and forty zeros in `beforeOid` for a ref that must not exist.",
    "The Codehost adapter for it is still to build.",
  ],
  head: landed
    ? {
        tag: "unknown",
        what: "#3134's config check",
        lost: "GitHub says it is in progress, and that it passed at 05:49 on Dec 2",
        since: dec(2, 5, 48, 58),
      }
    : { tag: "idle", what: "Waits on #3130 to land", since: dec(1, 16, 55, 35) },
  lanes: [
    {
      n: 1,
      rows: [
        {
          id: "a",
          step: "plan",
          by: "plan",
          from: dec(1, 16, 4, 35),
          to: dec(1, 16, 10, 18),
          mark: "done",
          text: "adapter and law plan, kept unstaged",
        },
        {
          id: "b",
          step: "waits",
          by: "lead",
          from: dec(1, 16, 10, 18),
          to: dec(1, 16, 40, 34),
          mark: "done",
          text: "on #1952's client head",
        },
        {
          id: "c",
          step: "laws",
          by: "build",
          from: dec(1, 16, 40, 34),
          to: dec(1, 16, 48, 52),
          mark: "done",
          text: "pinned-SDL vectors, draft #3134",
        },
        {
          id: "d",
          step: "review",
          by: "review",
          from: dec(1, 16, 48, 52),
          to: dec(1, 16, 53, 27),
          mark: "done",
          text: "merge-ready, no findings",
        },
      ],
    },
    ...(landed
      ? [
          {
            n: 2,
            rows: [
              {
                id: "e",
                step: "build",
                by: "build",
                from: dec(2, 5, 44, 46),
                to: dec(2, 5, 44, 54),
                mark: "done",
                text: "on main, c66368f",
              } satisfies Row,
              checks3134,
              {
                id: "g",
                step: "land",
                by: "you",
                from: dec(3, 2, 45, 15),
                to: dec(3, 2, 45, 15),
                mark: "done",
                text: "merged, 3b6b97b",
              } satisfies Row,
            ],
          },
        ]
      : []),
  ],
  facts: [
    {
      at: dec(1, 16, 4, 35),
      by: "lead",
      text: "Started the adapter and law plan. It waits on a compatible draft of #1952; it writes no GitHub refs.",
    },
    { at: dec(1, 16, 53, 38), by: "lead", text: "New evidence in draft #3134, above #3130's head 18e82aa." },
    { at: dec(1, 16, 55, 35), by: "lead", text: "#3130's review blocks the pin 18e82aa: do not adopt it." },
    ...(landed
      ? [
          {
            at: dec(3, 2, 45, 34),
            by: "lead",
            text: "Both PRs are on main: #3130 (69e264a) and #3134 (3b6b97b). The adapter is still to build.",
          } satisfies Fact,
        ]
      : []),
  ],
  props: [
    { term: "State", value: "Open" },
    { term: "Pull request", value: landed ? "#3134, merged" : "#3134, draft" },
    { term: "Head", value: "c66368f", code: true },
    { term: "Checks", value: landed ? "5 passed, 1 not known" : "Not run yet" },
    { term: "Filed", value: "Nov 30, by you" },
  ],
});

/** Moment B: 2026-12-03 03:00, both PRs on main, #3134's config check still not known. */
export const worldB = (): World => {
  const now = MOMENT.unknown;
  const t2824 = ticket2824(now, true);
  const a = worldA(now, dec(2, 5, 37));
  const t1952: Ticket = {
    ...(a.tickets.get(1952) as Ticket),
    head: {
      tag: "idle",
      what: "Two criteria still open: TS377135 outside the package, and the live read",
      since: dec(3, 2, 45, 32),
    },
  };
  return {
    now,
    tickets: new Map([
      [1952, t1952],
      [2824, t2824],
    ]),
    tracker: [
      {
        number: 2824,
        title: t2824.title,
        mark: "unknown",
        line: "A check on #3134 is not known",
        when: dec(2, 5, 48, 58),
      },
      { number: 1952, title: t1952.title, mark: "idle", line: "No lane; two criteria open", when: dec(3, 2, 45, 32) },
      ...QUIET,
    ],
    who: [
      { id: "you", who: "you", on: "#2824", ticket: 2824, mark: "done", line: "Landed #3134", at: dec(3, 2, 45, 15) },
      {
        id: "lead",
        who: "lead",
        on: "#2824",
        ticket: 2824,
        mark: "done",
        line: "Both PRs on main; adapter still to build",
        at: dec(3, 2, 45, 34),
      },
      {
        id: "review",
        who: "review",
        on: "#2824",
        ticket: 2824,
        mark: "done",
        line: "#3134 merge-ready, no findings",
        at: dec(1, 16, 53, 27),
      },
      {
        id: "config",
        who: "config",
        on: "PR #3134",
        ticket: 2824,
        mark: "unknown",
        line: "Says in progress, and success at 05:49",
        at: dec(2, 5, 48, 58),
      },
      {
        id: "turbo",
        who: "turbo",
        on: "PR #3134",
        ticket: 2824,
        mark: "done",
        line: "Passed in 6 min 18 s",
        at: dec(2, 5, 55, 25),
      },
      {
        id: "github",
        who: "github",
        on: "PR #3134",
        ticket: 2824,
        mark: "unknown",
        line: "6 checks on c66368f: 5 passed, 1 not known",
        at: dec(2, 5, 44, 54),
      },
    ],
  };
};

/** The moments the shots take, each with its clock. */
export const MOMENT = {
  ask: { now: dec(2, 5, 36), answered: null },
  answeredAt: dec(2, 5, 37),
  running: { now: dec(2, 5, 38), answered: dec(2, 5, 37) },
  unknown: dec(3, 3, 0),
} as const;

/** "5 min", "35 min", "1 h 4 min": how long, in words. */
export const lasted = (from: number, to: number): string => {
  const s = Math.max(0, Math.round((to - from) / 1000));

  if (s < 5) {
    return "just now";
  }

  if (s < 60) {
    return `${s} s`;
  }

  const min = Math.round(s / 60);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "05:21" on the day shown, "Dec 1, 16:54" on another day: in UTC, as the fixtures are. */
export const clock = (t: number, now: number): string => {
  const d = new Date(t);
  const hm = d.toISOString().slice(11, 16);
  return new Date(now).toISOString().slice(0, 10) === d.toISOString().slice(0, 10)
    ? hm
    : `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${hm}`;
};

/** A state's mark and word: the family's grammar (P6). The mark is never alone (1.4.1). */
export const markOf = (tag: Mark): { readonly mark: string; readonly word: string } => {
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
    case "cancelled":
      return { mark: "⊘", word: "cancelled" };
    case "unknown":
      return { mark: "?", word: "unknown" };
    case "idle":
      return { mark: "–", word: "idle" };
  }
};

/** Whether a mark is still going: its time is "for how long", not "when". */
export const going = (tag: Mark): boolean =>
  tag === "turn" || tag === "waiting" || tag === "running" || tag === "started";
