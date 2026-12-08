// PROTOTYPE, throwaway, never merged. The cases: one route idea each, written as the line an author would write.
// `plain` is the line with no mapping, the only kind S1 to S3 can write; `mapped` is the line S4 and S5 write (the
// plain one when it has no mapping). A missing line means that strategy cannot write the idea at all.
// Shape truth is never written here: run.ts finds it by sending small values. Only meaning is stated by hand, with
// the reason, since no type says that a commit is not a branch unless someone declared it.

export interface Case {
  readonly id: string;
  readonly scenario: number;
  readonly title: string;
  readonly world: "one" | "vocab" | "friends" | "friendsV2" | "scripts";
  readonly plain?: string;
  readonly mapped?: string;
  readonly meaning?: { readonly plain?: "wrong"; readonly mapped?: "wrong"; readonly why: string };
}

export const SCENARIOS: Readonly<Record<number, string>> = {
  1: "One author, one package",
  2: "Friends who share a package (`@friends/vocab`), on two versions of it",
  3: "Three friends, no shared package, two languages",
  4: "Same name and kind, another meaning (false fits)",
  5: "A program changes after the line was saved",
  6: "A Python program known only by its JSON Schema",
  7: "Answers every step has (error, timeout, limit)",
  9: "A script is a program another friend uses",
};

const B = "build --ticket 7 as b";

export const CASES: ReadonlyArray<Case> = [
  // ── 1 ──
  { id: "1a", scenario: 1, world: "one", title: "pushed to test: same names", plain: `${B} { pushed -> t.run } ; test as t { passed -> done }` },
  { id: "1b", scenario: 1, world: "one", title: "test's failed to fix: head is optional in failed", plain: `test as t { failed -> b.fix } ; ${B}` },

  // ── 2 ──
  { id: "2a", scenario: 2, world: "vocab", title: "pushed to review: both use vocab's Commit", plain: `${B} { pushed -> r.check } ; review --by @scout as r` },
  { id: "2b", scenario: 2, world: "vocab", title: "Feedback v2 into a v1 reader (an extra field)", plain: `review --by @scout as r { changes -> b.fix } ; ${B}` },
  { id: "2c", scenario: 2, world: "vocab", title: "Feedback v1 into a v2 reader (severity missing)", plain: `lint as l { found -> t.sort } ; triage as t` },
  { id: "2d", scenario: 2, world: "vocab", title: "same shape from a friend without the package", plain: `scan as s { found -> b.fix } ; ${B}` },
  {
    id: "2e",
    scenario: 2,
    world: "vocab",
    title: "2c, with severity filled in by a nested record",
    plain: `lint as l { found -> t.sort } ; triage as t`,
    mapped: `lint as l { found -> t.sort { feedback: { commit: feedback.commit, notes: feedback.notes, severity: "minor" } } } ; triage as t`,
  },

  // ── 3 ──
  {
    id: "3a",
    scenario: 3,
    world: "friends",
    title: "A's build to B's review: head vs commit",
    plain: `${B} { pushed -> r.check } ; review --by @scout as r`,
    mapped: `${B} { pushed -> r.check { commit: head } } ; review --by @scout as r`,
  },
  {
    id: "3b",
    scenario: 3,
    world: "friends",
    title: "C's ci (Python) red to A's fix",
    plain: `ci as c { red -> b.fix } ; ${B}`,
    mapped: `ci as c { red -> b.fix { head: sha, notes: [log] } } ; ${B}`,
  },
  {
    id: "3c",
    scenario: 3,
    world: "friends",
    title: "B's structured comments to A's plain notes",
    plain: `review --by @scout as r { changes -> b.fix } ; ${B}`,
    mapped: `review --by @scout as r { changes -> b.fix { head: commit, notes: comments[].text } } ; ${B}`,
  },
  {
    id: "3d",
    scenario: 3,
    world: "friends",
    title: "A's head to C's sha, which C checks with a pattern",
    plain: `${B} { pushed -> c.run } ; ci as c`,
    mapped: `${B} { pushed -> c.run { sha: head } } ; ci as c`,
  },
  {
    id: "3e",
    scenario: 3,
    world: "friends",
    title: "two reviewers (B) and ci (C) joined, then merge (A)",
    plain: `${B} { pushed -> r1.check & r2.check & c.run } ; review --by @scout as r1 ; review --by @kit as r2 ; ci as c ; { r1.approved & r2.approved & c.green -> m.go } ; merge as m`,
    mapped: `${B} { pushed -> r1.check { commit: head } & r2.check { commit: head } & c.run { sha: head } } ; review --by @scout as r1 ; review --by @kit as r2 ; ci as c ; { r1.approved & r2.approved & c.green -> m.go { head: c.sha } } ; merge as m`,
  },
  {
    id: "3f",
    scenario: 3,
    world: "friends",
    title: "B's level into A's urgency: the enums differ",
    mapped: `review --by @scout as r { changes -> b.fix { head: commit, notes: comments[].text, urgency: level } } ; ${B}`,
  },
  {
    id: "3g",
    scenario: 3,
    world: "friends",
    title: "C's red to A's person step (ask)",
    plain: `ci as c { red -> a.question } ; ask --who @lead as a`,
    mapped: `ci as c { red -> a.question { text: log } } ; ask --who @lead as a`,
  },

  // ── 4 ──
  {
    id: "4a",
    scenario: 4,
    world: "friends",
    title: "A's head (a commit) into B's deploy head (a branch)",
    plain: `${B} { pushed -> d.ship } ; deploy as d`,
    meaning: { plain: "wrong", mapped: "wrong", why: "deploy reads head as a branch name; it gets a commit" },
  },
  {
    id: "4b",
    scenario: 4,
    world: "friends",
    title: "A's dollars into C's cents",
    plain: `${B} { pushed -> m.spend } ; budget as m`,
    meaning: { plain: "wrong", mapped: "wrong", why: "1.20 dollars arrives as 1.2 cents" },
  },
  {
    id: "4c",
    scenario: 4,
    world: "friends",
    title: "a mapping takes each comment's file, not its text",
    mapped: `review --by @scout as r { changes -> b.fix { head: commit, notes: comments[].file } } ; ${B}`,
    meaning: { mapped: "wrong", why: "build reads notes as what to fix; it gets file paths" },
  },
  {
    id: "4d",
    scenario: 4,
    world: "friends",
    title: "a mapping swaps two money fields",
    mapped: `budget as m { over -> a.warn { spent: cap, cap: spent } } ; alert as a`,
    meaning: { mapped: "wrong", why: "the alert says the cap was spent" },
  },

  // ── 5: lines saved clean under version 1, run against version 2 ──
  {
    id: "5a",
    scenario: 5,
    world: "friendsV2",
    title: "3a after review 2.0 renames commit to sha",
    mapped: `${B} { pushed -> r.check { commit: head } } ; review --by @scout as r`,
  },
  {
    id: "5b",
    scenario: 5,
    world: "friendsV2",
    title: "3c after review 2.0 and build 2.0 (fix needs a round)",
    mapped: `review --by @scout as r { changes -> b.fix { head: commit, notes: comments[].text } } ; ${B}`,
  },
  {
    id: "5c",
    scenario: 5,
    world: "friendsV2",
    title: "3d after ci 2.0 (changes the line does not read)",
    mapped: `${B} { pushed -> c.run { sha: head } } ; ci as c`,
  },
  {
    id: "5d",
    scenario: 5,
    world: "friendsV2",
    title: "3g after ci 2.0 (failed is now a string; the line reads log)",
    mapped: `ci as c { red -> a.question { text: log } } ; ask --who @lead as a`,
  },
  {
    id: "5e",
    scenario: 5,
    world: "friendsV2",
    title: "3b after build 2.0 (fix needs a round)",
    mapped: `ci as c { red -> b.fix { head: sha, notes: [log] } } ; ${B}`,
  },

  // ── 6 ──
  {
    id: "6a",
    scenario: 6,
    world: "friends",
    title: "A's whole answer into C's closed input (extra=forbid)",
    plain: `${B} { pushed -> m.charge } ; meter as m`,
    mapped: `${B} { pushed -> m.charge { spent } } ; meter as m`,
  },

  // ── 7 ──
  {
    id: "7a",
    scenario: 7,
    world: "friends",
    title: "a step's error goes to a person",
    plain: `${B} { error -> a.question } ; ask --who @lead as a`,
    mapped: `${B} { error -> a.question { text: message } } ; ask --who @lead as a`,
  },
  {
    id: "7b",
    scenario: 7,
    world: "friends",
    title: "a timeout's duration mapped into a commit",
    mapped: `ask --who @lead as a { timeout -> b.fix { head: after, notes: ["no answer"] } } ; ${B}`,
    meaning: { mapped: "wrong", why: "build would check out a commit named like 30m" },
  },

  // ── 9 ──
  {
    id: "9a",
    scenario: 9,
    world: "scripts",
    title: "A's script answers a commit; C sends it to deploy's branch",
    mapped: `ship --ticket 7 as s { done -> d.ship { head: commit } } ; deploy as d`,
    meaning: { mapped: "wrong", why: "the commit from ci, through the script, is not a branch" },
  },
  {
    id: "9b",
    scenario: 9,
    world: "scripts",
    title: "A's script answers a commit; C sends it to review",
    mapped: `ship --ticket 7 as s { done -> r.check { commit } } ; review --by @scout as r`,
  },
];

/** Friend A's script, saved as ship.fab and installed by friend C as the program `ship`. */
export const SHIP = `// ship: build a ticket until ci is green, then answer with the commit
build --ticket $ticket as b { pushed -> c.run { sha: head } } ;
ci as c { green -> done { commit: sha }, red max 3 -> b.fix { head: sha, notes: [log] } }`;

/** Script mistakes the checker must catch. */
export const BAD_SCRIPTS: ReadonlyArray<{ readonly title: string; readonly text: string }> = [
  {
    title: "one `$name`, two types",
    text: `build --ticket $ticket as b { stuck -> a.question { text: $ticket } } ; ask --who @lead as a`,
  },
  {
    title: "two routes end the run with different values",
    text: `build --ticket $ticket as b { pushed -> c.run { sha: head }, stuck -> done } ; ci as c { green -> done }`,
  },
  { title: "a script used with the wrong kind of arg", text: `ship --ticket seven as s { done -> done }` },
];
