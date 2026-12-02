import { SEVEN_BODY, SEVEN_NOW, SEVEN_TITLE, atSeven } from "@tea-fabrika/tracker/seven";
import type { Build, List, Row, Signed, Ticket, Trace, Writer } from "./data.ts";

// The moments design A is shot on, as fixtures: no network, no ledger.
//
//   ask       ticket #7 waits on "approve plan v1" (@tea-fabrika/tracker/seven, the asks' stand-in)
//   running   #3139's check `turbo`, 35 minutes in, nothing said (CI run 46815253109)
//   unknown   demlik#710's live run: review stopped as `stuck:draft_failed`, its reason lost
//             (experiments/85-first-real-lane.md at c01c284)
//
// Made up, for the shots: the build stamp on #7's rows (the stamp landed in #3143, after #7's
// stand-in was written); #7's rec and its reason; #3139's other rows and its clock; demlik#710's
// clock and row split; the tracker's list beyond these three; the version `0.0.0` beside each build.

const OWNER: Writer = { _tag: "person", id: "owner" };
const LANE: Writer = { _tag: "agent", id: "lane", for: "owner" };
const CI: Writer = { _tag: "service", id: "github" };

/** fabrikalfa's Worker build, the stamp PR #3143 added to every Ledger write. */
const STAMP: Build = { revision: "9bbd88edf80623661b3a86ac8d843f7024e06fed", version: "0.0.0" };
/** The build the demlik run came from: tea-fabrika at 7b762ce. */
const DEMLIK_BUILD: Build = { revision: "7b762ceae27f865932602fa9867b36d2661a9716", version: "0.0.0" };

const signed = (by: Writer, at: number, pos: number, build: Build | null): Signed => ({ by, at, pos, build });

// ---------------------------------------------------------------- ask: #7

const sevenRows: readonly Row[] = [
  { _tag: "filed", signed: signed(OWNER, atSeven(10, 2), 1, null) },
  {
    _tag: "step",
    signed: signed(LANE, atSeven(10, 3), 3, STAMP),
    name: "triage",
    started: atSeven(10, 2),
    state: { _tag: "done", said: "sent to plan", ended: atSeven(10, 3) },
    detail: [
      { term: "Run", value: "r-1", typed: false },
      { term: "Cost", value: "$0.11 · 1 turn", typed: false },
      { term: "Tokens", value: "18,204 in · 912 out", typed: false },
    ],
  },
  {
    _tag: "step",
    signed: signed(LANE, atSeven(10, 9), 5, STAMP),
    name: "plan",
    started: atSeven(10, 3),
    state: { _tag: "done", said: "plan v1, 2 tasks", ended: atSeven(10, 9) },
    detail: [
      { term: "Run", value: "r-2", typed: false },
      { term: "Tasks", value: "t-1, t-2", typed: false },
      { term: "Cost", value: "$0.38 · 9 turns", typed: false },
      { term: "Tokens", value: "61,870 in · 4,410 out", typed: false },
    ],
  },
  {
    _tag: "ask",
    signed: signed(LANE, atSeven(10, 9), 7, STAMP),
    question: "Approve plan v1?",
    rec: { pick: "approve", sure: 95 },
    why: "Both tasks have a test, and the plan leaves nothing open.",
    picks: ["approve", "no"],
  },
];

export const SEVEN_TICKET: Ticket = {
  design: "a",
  number: 7,
  repo: null,
  title: SEVEN_TITLE,
  body: SEVEN_BODY,
  props: [
    { term: "Plan", value: "v1 · 2 tasks", typed: false },
    { term: "Pull request", value: "none yet", typed: false },
    { term: "Cost", value: "$0.49", typed: false },
  ],
  rows: sevenRows,
  now: SEVEN_NOW,
};

// ---------------------------------------------------------------- running: #3139

const at3139 = (h: number, m: number) => Date.UTC(2026, 11, 2, h, m);
const NOW_3139 = at3139(5, 46);

export const CHECK_TICKET: Ticket = {
  design: "a",
  number: 3139,
  repo: null,
  title: "Keep finished Effect spans in memory",
  body: "Finished spans leave the exporter's buffer once they are sent, so a trace read a moment later misses them. Keep each finished span in memory until its trace is read.\n\nDone when a trace read after its spans end still shows every one of them.",
  props: [
    { term: "Pull request", value: "#3139 · open", typed: false },
    { term: "Cost", value: "$1.82", typed: false },
  ],
  rows: [
    { _tag: "filed", signed: signed(OWNER, at3139(4, 2), 1, null) },
    {
      _tag: "step",
      signed: signed(LANE, at3139(5, 10), 4, STAMP),
      name: "build",
      started: at3139(4, 31),
      state: { _tag: "done", said: "opened pull request #3139", ended: at3139(5, 10) },
      detail: [
        { term: "Run", value: "r-3", typed: false },
        { term: "Cost", value: "$1.82 · 31 turns", typed: false },
      ],
    },
    {
      _tag: "step",
      signed: signed(CI, at3139(5, 11), 6, null),
      name: "check turbo",
      started: at3139(5, 11),
      state: { _tag: "running", said: "runs the tests and type checks", quiet: at3139(5, 11) },
      detail: [
        { term: "Workflow", value: "check", typed: false },
        { term: "Run", value: "46815253109", typed: false },
        { term: "Open it", value: "gh run view 46815253109", typed: true },
      ],
    },
  ],
  now: NOW_3139,
};

// ---------------------------------------------------------------- unknown: demlik#710

const at710 = (h: number, m: number, s = 0) => Date.UTC(2026, 10, 20, h, m, s);
const NOW_710 = at710(15, 20);

export const DEMLIK_TICKET: Ticket = {
  design: "a",
  number: 710,
  repo: "kamp-us/demlik",
  title: "structure-sweep move apply throws on a row that names a non-TypeScript file",
  body: "`move apply` reads every row of the sweep's table as a TypeScript file. A row that names a Markdown or JSON file throws, and the whole apply stops.\n\nDone when such a row is skipped with a line that names it, and the rest apply.",
  props: [
    { term: "Pull request", value: "demlik#713 · open", typed: false },
    { term: "Cost", value: "$1.15", typed: false },
  ],
  rows: [
    { _tag: "filed", signed: signed(OWNER, at710(14, 48), 1, null) },
    {
      _tag: "step",
      signed: signed(LANE, at710(15, 1), 3, DEMLIK_BUILD),
      name: "build",
      started: at710(14, 58, 30),
      state: { _tag: "done", said: "opened demlik#713, CI green", ended: at710(15, 1) },
      detail: [
        { term: "Branch", value: "build/710", typed: true },
        { term: "Model", value: "claude-opus-5-5 · medium", typed: false },
      ],
    },
    {
      _tag: "step",
      signed: signed(LANE, at710(15, 10), 5, DEMLIK_BUILD),
      name: "review",
      started: at710(15, 1),
      state: {
        _tag: "unknown",
        said: "stopped as `stuck:draft_failed`",
        lost: "The form check refused the reviewer's form, and the list of problems was dropped by the step, its trace and its kept state.",
        ended: at710(15, 10),
      },
      detail: [
        { term: "Round", value: "1 of 2", typed: false },
        { term: "Ended", value: "stuck:review", typed: true },
      ],
    },
    {
      _tag: "ask",
      signed: signed(LANE, at710(15, 10), 6, DEMLIK_BUILD),
      question: "Run the review again?",
      rec: { pick: "review again", sure: 70 },
      why: "A second, read-only review of the same head gave a clean form for $0.43.",
      picks: ["review again", "close"],
    },
  ],
  now: NOW_710,
};

// ---------------------------------------------------------------- the tracker's list and the trace

export const LIST: List = {
  design: "a",
  picked: 7,
  now: SEVEN_NOW,
  rows: [
    { number: 7, repo: null, title: SEVEN_TITLE, state: "turn", said: "approve plan v1", at: atSeven(10, 9) },
    {
      number: 3139,
      repo: null,
      title: "Keep finished Effect spans in memory",
      state: "running",
      said: "check turbo, 35 min",
      at: atSeven(9, 39),
    },
    {
      number: 710,
      repo: "demlik",
      title: "structure-sweep move apply throws on a row that names a non-TypeScript file",
      state: "unknown",
      said: "review, reason lost",
      at: atSeven(9, 10),
    },
    {
      number: 3143,
      repo: null,
      title: "Stamp Fabrikalfa Ledger writes with the Worker build",
      state: "done",
      said: "merged",
      at: atSeven(8, 52),
    },
    {
      number: 3130,
      repo: null,
      title: "Run native GraphQL operations through GitHub.call",
      state: "done",
      said: "merged",
      at: atSeven(8, 20),
    },
  ],
};

export const SEVEN_TRACE_A: Trace = {
  design: "a",
  number: 7,
  title: SEVEN_TITLE,
  now: SEVEN_NOW,
  spans: [
    { name: "triage", by: LANE, from: atSeven(10, 2), to: atSeven(10, 3), state: "done" },
    { name: "plan", by: LANE, from: atSeven(10, 3), to: atSeven(10, 9), state: "done" },
    { name: "approval", by: OWNER, from: atSeven(10, 9), to: null, state: "turn" },
  ],
};
