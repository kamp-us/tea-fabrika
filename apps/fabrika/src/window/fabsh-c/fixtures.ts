import type { Scrollback, Signer, Unit } from "./record.ts";

// The four moments of the family-language study, as fabsh scrollback units. Fixtures only: no
// ledger, no network. Times are UTC on 2026-10-27, looked at 10:14, as ticket #7's stand-in is
// (programs/tracker/src/seven.ts).
//
// Real: ticket #7's ask "approve plan v1" with picks approve / no, asked by agent:lane for owner
// at 10:09, and its triage $0.11 and plan $0.38, 9 turns (seven.ts); Demlik's run on issue 710
// stopping as `stuck:draft_failed` with its reason lost, PR #713 open with green CI, $1.15, 11.6
// min, and its stages (experiment 85 at c01c284); the Ledger build stamp's slot `build` and its
// field `vcs.ref.head.revision` (kalfa/telemetry/src/Ledger.ts), from commit 9bbd88e; CI run
// 46815253109 on #3139 that ran 35 minutes saying nothing.
//
// Made up: every clock time except #7's; the ledger entry's position 1284 and its fact name
// `health.checked`; "nothing new since 09:41" on the CI run; the line words `ledger tail`,
// `ci watch` and `answer`, which no fabsh has yet; lane's own lines in its tile.

const YOU: Signer = { _tag: "person", name: "owner", you: true };
const LANE: Signer = { _tag: "agent", name: "lane", for: "owner" };
const OPERATE: Signer = { _tag: "service", name: "operate" };
const GITHUB: Signer = { _tag: "service", name: "github" };
const FABRIKALFA: Signer = { _tag: "service", name: "fabrikalfa" };

const code = (text: string) => ({ _tag: "code", text }) as const;

export const DEMLIK: Unit = {
  id: "u1",
  line: "operate ticket=https://github.com/kamp-us/demlik/issues/710",
  by: YOU,
  at: "09:20",
  state: { _tag: "unknown", what: "reason lost", took: "11.6 min" },
  said: [
    {
      _tag: "steps",
      steps: [
        { name: "read ticket", state: "done" },
        { name: "build", state: "done", note: "2.5 min" },
        { name: "review", state: "unknown", note: "reason lost" },
        { name: "ship", state: "skipped", note: "never ran" },
      ],
    },
    {
      _tag: "sentence",
      by: OPERATE,
      quiet: false,
      text: [
        "Stopped as ",
        code("stuck:draft_failed"),
        ". The reviewer's form was refused, and the list of problems was not kept.",
      ],
    },
    {
      _tag: "sentence",
      by: OPERATE,
      quiet: true,
      text: ["demlik #713 is open with green CI. Nothing merged. $1.15."],
    },
  ],
  record: [
    { key: "state", value: "unknown: reason lost" },
    { key: "stopped as", value: "stuck:draft_failed" },
    { key: "reason", value: "not on the ledger" },
    { key: "pull request", value: "kamp-us/demlik#713, open" },
    { key: "cost", value: "$1.15, 11.6 min" },
  ],
};

export const CHECK: Unit = {
  id: "u2",
  line: "ci watch 3139",
  by: YOU,
  at: "09:39",
  state: { _tag: "running", for: "35 min" },
  said: [
    {
      _tag: "sentence",
      by: GITHUB,
      quiet: false,
      text: ["Run 46815253109 on #3139 is in progress, 35 min so far."],
    },
    {
      _tag: "sentence",
      by: GITHUB,
      quiet: true,
      text: ["Nothing new from it since 09:41. fabsh asks again each minute."],
    },
  ],
  record: [
    { key: "state", value: "running, 35 min" },
    { key: "run", value: "46815253109" },
    { key: "pull request", value: "#3139" },
    { key: "last word", value: "09:41" },
  ],
};

export const STAMP: Unit = {
  id: "u3",
  line: "ledger tail fabrikalfa",
  by: YOU,
  at: "10:01",
  state: { _tag: "done", took: "0.4 s" },
  said: [
    {
      _tag: "sentence",
      by: FABRIKALFA,
      quiet: false,
      text: ["Wrote entry 1284, ", code("health.checked"), ", stamped with build ", code("9bbd88e"), "."],
    },
  ],
  record: [
    { key: "entry", value: "1284, health.checked" },
    { key: "by", value: "fabrikalfa, a Worker" },
    { key: "build.vcs.ref.head.revision", value: "9bbd88e" },
    { key: "at", value: "10:00" },
  ],
};

export const SEVEN: Unit = {
  id: "u4",
  line: "pipeline --ticket 7",
  by: YOU,
  at: "10:02",
  state: { _tag: "turn", for: "5 min" },
  said: [
    {
      _tag: "steps",
      steps: [
        { name: "triage", state: "done", note: "$0.11" },
        { name: "plan", state: "done", note: "v1, 2 tasks" },
        { name: "approval", state: "turn" },
      ],
    },
    {
      _tag: "ask",
      by: LANE,
      key: "7/a-1",
      question: "Approve plan v1?",
      yes: "Approve plan v1",
      no: "No",
      context: "2 tasks · asked 10:09",
      word: "answer 7/a-1 approve",
    },
  ],
  record: [
    { key: "ticket", value: "7" },
    { key: "ask", value: "a-1, approve plan v1" },
    { key: "picks", value: "approve, no" },
    { key: "by", value: "agent:lane, for owner" },
    { key: "at", value: "10:09" },
  ],
};

/** The owner's own fabsh: the key state, #7 waiting on them. */
export const YOURS: Scrollback = {
  owner: YOU,
  units: [DEMLIK, CHECK, STAMP, SEVEN],
  opened: null,
  answered: null,
};

/** The same, with #7's ask answered in place. */
export const ANSWERED: Scrollback = { ...YOURS, answered: "7/a-1" };

/** The same, with the ledger's unit opened to the record an agent reads. */
export const OPENED: Scrollback = { ...YOURS, opened: "u3" };

/** lane's own tile: its lines, signed by it. The ask is not drawn here, only pointed at. */
export const LANES: Scrollback = {
  owner: LANE,
  units: [
    {
      id: "l1",
      line: "stage triage --ticket 7",
      by: LANE,
      at: "10:02",
      state: { _tag: "done", took: "1 min" },
      said: [{ _tag: "sentence", by: LANE, quiet: false, text: ["Sent to plan: yes. $0.11, 1 turn."] }],
      record: [],
    },
    {
      id: "l2",
      line: "stage plan --ticket 7",
      by: LANE,
      at: "10:03",
      state: { _tag: "done", took: "6 min" },
      said: [{ _tag: "sentence", by: LANE, quiet: false, text: ["Plan v1, 2 tasks. $0.38, 9 turns."] }],
      record: [],
    },
    {
      id: "l3",
      line: 'ask 7 "approve plan v1"',
      by: LANE,
      at: "10:09",
      state: { _tag: "running", for: "5 min" },
      said: [
        {
          _tag: "sentence",
          by: LANE,
          quiet: true,
          text: ["Waiting on owner. The ask is in owner's fabsh, not here."],
        },
      ],
      record: [],
    },
  ],
  opened: null,
  answered: null,
};
