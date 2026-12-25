// W3 to W5: what each program of this pack says in the room. The lines below are written by hand, from the ticket's approved table. They are
// never worked out by a program's own words, so a changed line fails here first. The same holds for what a step waits for, which a person
// reads in the job list after "Waiting for".
import { expect, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Result, Schema, SchemaAST } from "effect";

import * as changerequest from "./changerequest.fab.ts";
import * as ci from "./ci.fab.ts";
import * as deliver from "./deliver.fab.ts";
import * as listener from "./listener.fab.ts";
import * as review from "./review.fab.ts";
import * as assign from "./tickets/assign_ticket.fab.ts";
import * as drop from "./tickets/drop_criterion.fab.ts";
import * as file from "./tickets/file_ticket.fab.ts";
import * as pending from "./tickets/pending_updates.fab.ts";
import * as local from "./tickets/providers/local.fab.ts";
import * as read from "./tickets/read_ticket.fab.ts";
import * as evidence from "./tickets/record_evidence.fab.ts";
import * as reopen from "./tickets/reopen_criterion.fab.ts";
import * as sync from "./tickets/sync_log.fab.ts";
import * as unassign from "./tickets/unassign_ticket.fab.ts";
import * as landing from "./tickets/verify_landing.fab.ts";
import * as plan from "./work/check_plan.fab.ts";
import * as pushed from "./work/check_push.fab.ts";
import * as edit from "./work/edit.fab.ts";
import * as work from "./work/plan_work.fab.ts";
import * as push from "./work/push.fab.ts";
import * as reader from "./work/read_change_request.fab.ts";
import * as reserve from "./work/reserve.fab.ts";
import * as verify from "./work/verify.fab.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 10, full: 100 }) } };

type Said = Program.RoomWords | "quiet";
type Events<D extends Program.Declaration> = {
  readonly [K in keyof D["events"]]: (data: D["events"][K]["Type"]) => Said;
};
/** What a law reads of one program. `never` is what every line's data fits, once the program is no longer known. */
interface Table {
  readonly declaration: Program.Declaration;
  readonly lines: Readonly<Record<string, (data: never) => Said>>;
}
const table = <D extends Program.Declaration>(declaration: D, lines: Events<D>): Table => ({
  declaration,
  lines,
});

const notice = (text: string): Said => ({ _tag: "notice", text });
const step =
  (result: "passed" | "failed" | "canceled") =>
  (text: string): Said => ({ _tag: "step", result, text });
const [passed, failed, canceled] = [step("passed"), step("failed"), step("canceled")];
const short = (commit: string) => commit.slice(0, 7);
const hidden = "the reason is not shown here";

/** The words for each reason the app gives. A program knows only the ones it can get. */
const reasons = {
  "Request refused": "the request was refused",
  "Request changed": "the request changed after it was sent",
  "Ticket or criterion changed": "the ticket or its criterion changed",
  "Evidence does not fit this criterion": "the evidence does not fit this criterion",
  "No local ticket": "no such ticket, or this person cannot read it",
  "Assignment changed": "someone else changed the assignee",
  "Invalid ticket brief": "the ticket's details do not match its record",
  "This commit is not a verified merge": "this commit is not a verified merge",
  "This merge is not from work on this ticket": "this merge is not from work on this ticket",
  "The criterion changed after this work was pushed. Open a new change for it.":
    "the criterion changed after this work was pushed. Open a new change for it",
} as const;
type Reason = keyof typeof reasons;
const known = {
  file_ticket: ["Request changed"],
  read_ticket: ["No local ticket"],
  // The app no longer gives "Request refused" here, but a journal can hold a row that says it.
  assign_ticket: [
    "Request refused",
    "Request changed",
    "No local ticket",
    "Assignment changed",
    "Invalid ticket brief",
  ],
  unassign_ticket: ["Request refused", "Request changed", "No local ticket"],
  record_evidence: [
    "Request changed",
    "No local ticket",
    "Ticket or criterion changed",
    "Evidence does not fit this criterion",
  ],
  drop_criterion: ["Request changed", "No local ticket", "Ticket or criterion changed"],
  reopen_criterion: ["Request changed", "No local ticket", "Ticket or criterion changed"],
  reserve: ["Request refused"],
  verify_landing: [
    "No local ticket",
    "Ticket or criterion changed",
    "This commit is not a verified merge",
    "This merge is not from work on this ticket",
    "The criterion changed after this work was pushed. Open a new change for it.",
  ],
} satisfies Record<string, readonly Reason[]>;
const because = (program: keyof typeof known, why: string) => {
  const reason = known[program].find((each) => each === why);
  return reason ? reasons[reason] : hidden;
};

const publish = {
  mode: "an edit needs an executable file or a symlink",
  // True of a change request that ended too, which stands in the way of a new one just as well.
  exists: "the branch already has a change request",
  none: "there is no change request yet",
  busy: "another publish is still running",
  stale: "it does not build on the commit it should",
  moved: "the branch was moved, and nobody has answered that yet",
  edit: "this is not a verified edit of this job",
  ticket: "this job does not hold the ticket",
  gone: "the accepted edit can no longer be read",
  empty: "there is nothing to publish",
  path: "a file path is not allowed",
  denied: "this program may not write that branch",
  target: "a change cannot go from a branch to itself",
  host: "the code host refused it",
} as const;
/** The two ways a delivery ends that a repair can answer. */
const undelivered = {
  conflict: "it conflicts with the target branch",
  checks: "a required check failed after it was queued",
} as const;
/** The approved sentence for each way a builder's edit is not taken. */
const stuck = {
  cut: "the builder's turn was cut off",
  stopped: "the builder stopped before it was done",
  refused: "the turn was not allowed",
  commits: "the builder left the wrong number of commits",
  tests: "the first commit changes no test",
  line: "the commits are not in one line on the accepted commit",
  left: "there are changes that are in no commit",
  mode: "an edit needs an executable file or a symlink",
  path: "a file path is not allowed",
  text: "a text file is not UTF-8",
  message: "a commit has no message",
  size: "the change is too large to read",
  worktree: "the worktree could not be read",
  nothing: "there is no edit to fix yet",
  no_planner_brief:
    "the planner's brief is missing, empty or not plain text (UTF-8), so nothing was started or paid. Fix .kalfa/packs/fabrika/role-briefs/planner.md, build kalfa again, restart the project, then start this job again.",
  no_builder_brief:
    "the builder's brief is missing, empty or not plain text (UTF-8), so nothing was started or paid. Fix .kalfa/packs/fabrika/role-briefs/builder.md, build kalfa again, restart the project, then start this job again.",
  no_reviewer_brief:
    "the reviewer's brief is missing, empty or not plain text (UTF-8), so nothing was started or paid. Fix .kalfa/packs/fabrika/role-briefs/reviewer.md, build kalfa again, restart the project, then start this job again.",
} as const;
const unverified = {
  other: "this is not an edit of this job",
  changed: "the worktree changed after the edit",
  moved: "the work moved to another job",
  worktree: "the worktree could not be read",
} as const;
/** The approved sentence for each way nothing is pushed. */
const unpushed = {
  edit: "this is not a verified edit of this job",
  empty: "there is nothing new to push",
  moved: "someone else moved the branch, so a person has to decide first",
} as const;
/** The words for each way a provider can leave a change owed. */
const owed = {
  refused: {
    denied: "the provider refused it",
    invalid: "the provider refused it",
    unavailable: "the provider can't be reached",
  },
  different:
    "the provider has something else. The ticket stays as it is here, and its later changes are not sent",
  unknown: "nobody can say whether it was applied",
} as const;
const sentences = [
  "There is no recorded plan.",
  "The plan no longer fits the work.",
  "The plan check was refused.",
  "Verify the plan and its inputs before continuing.",
  "Choose which plan to check.",
  "This kalfa has no plan_work, so it cannot check the saved plan. Install a kalfa that has it.",
];
/**
 * Why planning ended without a plan. The words are the approved table of ticket 3837, with the five of its second amendment and then the
 * three of ticket 4442 last.
 */
const unplanned = [
  "The plan check was refused.",
  "Verify the plan and its inputs before continuing.",
  "Choose which plan to check.",
  "The planner's turn was cut off.",
  "The planner stopped before it was done.",
  "The planner's answer could not be read. Run plan again to pay for a new one.",
  "The plan is too long. Split the ticket or raise plan.bytes.",
  "The ticket changed while the plan was written. Run plan again for the new words.",
  "This answer needs another planning turn. Run plan again to pay for it.",
  "This job already had its planning turn. Run plan again to pay for another.",
  "The person who asked may not use this agent here. Ask someone who may.",
  "Nobody pays for this agent here. Its owner is not in this project, or may not use this room.",
  "The agent could not start. Look at its computer, then run plan again.",
  "This job no longer holds the ticket. Run plan again.",
  "This name is not an agent that can plan. Choose another with --by.",
  "The planner's brief is missing, empty or not plain text (UTF-8), so nothing was started or paid. Fix .kalfa/packs/fabrika/role-briefs/planner.md, build kalfa again, restart the project, then start this job again.",
  "The builder's brief is missing, empty or not plain text (UTF-8), so nothing was started or paid. Fix .kalfa/packs/fabrika/role-briefs/builder.md, build kalfa again, restart the project, then start this job again.",
  "The reviewer's brief is missing, empty or not plain text (UTF-8), so nothing was started or paid. Fix .kalfa/packs/fabrika/role-briefs/reviewer.md, build kalfa again, restart the project, then start this job again.",
];
/**
 * Why a review ended without a verdict. The words are the approved table of ticket 3842, with the three of its first amendment in the middle,
 * one of its fourth, and the lines for `ticket`, `large` and `unclear` as approved later. The last three are the ones `edit` has for a bad
 * role brief.
 */
const undecided = [
  "the reviewer worked on this ticket's code, so another agent has to review it",
  "could not tell who wrote this change",
  "the reviewer is no longer here",
  "a review needs exactly one ticket reserved for this work",
  "the ticket has no plan that fits",
  "a newer commit is on this change",
  "this commit is not on an open change of this ticket",
  "this commit has no passing build",
  "the change is too large, or has a file that cannot be read as text",
  "the person who asked may not use this agent here. Ask someone who may",
  "nobody pays for this agent here. Its owner is not in this project, or may not use this room",
  "the agent could not start. Look at its computer, then run review again",
  "the reviewer's turn was cut off",
  "the reviewer stopped before it was done",
  "the reviewer's answer was not in the asked form, so nothing was judged",
  "the ticket, plan or required jobs changed during the review",
  "the verdict could not be published",
  "the planner's brief is missing, empty or not plain text (UTF-8), so nothing was started or paid. Fix .kalfa/packs/fabrika/role-briefs/planner.md, build kalfa again, restart the project, then start this job again.",
  "the builder's brief is missing, empty or not plain text (UTF-8), so nothing was started or paid. Fix .kalfa/packs/fabrika/role-briefs/builder.md, build kalfa again, restart the project, then start this job again.",
  "the reviewer's brief is missing, empty or not plain text (UTF-8), so nothing was started or paid. Fix .kalfa/packs/fabrika/role-briefs/reviewer.md, build kalfa again, restart the project, then start this job again.",
];
const by = (account: string | null) =>
  canceled(
    account === null
      ? "canceled. The code host does not say who did it."
      : "canceled by " + account,
  );

const tables: Readonly<Record<string, Table>> = {
  ci: table(ci.declaration, {
    passed: ({ commit }) => passed("passed " + short(commit)),
    // A `why` drawn as any text has no names. The laws of W5 below draw the ones that have.
    failed: () => failed("failed required checks"),
    canceled: ({ account }) => by(account),
    unchecked: ({ commit }) => notice("no check found for " + short(commit)),
  }),
  changerequest: table(changerequest.declaration, {
    pushed: ({ commit, patchSet, change, asker, account }) => {
      const set = " " + short(commit) + " to change " + change + ". It is patch set " + patchSet;
      if (asker !== null)
        return notice(
          "pushed " + short(commit) + ", patch set " + patchSet + " of change " + change,
        );
      return notice(
        account === null
          ? "Someone pushed" +
              set +
              ". No job here asked for it, and the code host does not say who did."
          : account + " pushed" + set + ". No job here asked for it.",
      );
    },
    refused: ({ why }) => failed("failed to publish: " + publish[why]),
    // The branch may never have been where the request says, so the words blame nobody.
    moved: ({ expected, found }) =>
      failed(
        "failed to publish: " +
          (found === null
            ? "the branch is gone"
            : expected === null
              ? "the branch is there already, at " + short(found)
              : "the branch is at " + short(found) + ", not at " + short(expected)),
      ),
  }),
  deliver: table(deliver.declaration, {
    landed: ({ commit }) => notice("landed as " + short(commit)),
    failed: ({ why }) => failed("failed to deliver: " + undelivered[why]),
    replaced: ({ commit }) =>
      notice("another commit took its place in the queue: " + short(commit)),
    withdrawn: ({ account }) => by(account),
  }),
  review: table(review.declaration, {
    approved: ({ commit }) => notice("approved " + short(commit)),
    // The notes open with their number and an empty line.
    changes: ({ commit, notes }) =>
      notice(
        "asked for changes on " + short(commit) + ": " + /^\d+ notes?(?=\n\n)/u.exec(notes)![0],
      ),
    stuck: ({ why }) => notice("stuck: " + (undecided.includes(why) ? why : hidden)),
  }),
  listener: table(listener.declaration, {
    answered: () => "quiet",
    canceled: () => "quiet",
    refused: ({ reason, most }) =>
      failed(
        "failed to watch: " +
          {
            interval: "it asks more often than this listener allows",
            repository: "this listener watches another repository",
            full: "this listener already has " + most + " watches, the most it keeps",
          }[reason],
      ),
    tooMany: () => failed("failed to watch: the answer is too large to read"),
  }),
  "tickets/file_ticket": table(file.declaration, {
    filed: ({ ticket }) => notice("filed ticket " + ticket),
    rejected: ({ why }) => failed("failed to file the ticket: " + because("file_ticket", why)),
  }),
  "tickets/read_ticket": table(read.declaration, {
    found: ({ brief }) => notice("found ticket " + brief.ticket),
    missing: ({ why }) => failed("failed to find the ticket: " + because("read_ticket", why)),
  }),
  "tickets/assign_ticket": table(assign.declaration, {
    assigned: ({ brief }) => notice("assigned ticket " + brief.ticket),
    kept: ({ brief }) => notice("ticket " + brief.ticket + " keeps its assignee"),
    failed: ({ why }) => failed("failed to assign the ticket: " + because("assign_ticket", why)),
  }),
  "tickets/unassign_ticket": table(unassign.declaration, {
    unassigned: ({ ticket }) => notice("ticket " + ticket + " has no assignee now"),
    changed: ({ ticket }) =>
      failed(
        "failed to take the assignee off ticket " + ticket + ": someone else changed the assignee",
      ),
    rejected: ({ why }) =>
      failed("failed to take the assignee off the ticket: " + because("unassign_ticket", why)),
  }),
  "tickets/record_evidence": table(evidence.declaration, {
    closed: ({ close }) =>
      notice("recorded the evidence. Ticket " + close.ticket + " has no open criterion left"),
    remaining: ({ remaining: { ticket, criteria } }) =>
      notice(
        "recorded the evidence. Open criteria left on ticket " + ticket + ": " + criteria.length,
      ),
    rejected: ({ why }) =>
      failed("failed to record the evidence: " + because("record_evidence", why)),
  }),
  "tickets/verify_landing": table(landing.declaration, {
    checked: ({ evidence: { ticket } }) =>
      notice("checked the merge: it is from work on ticket " + ticket),
    rejected: ({ why }) =>
      failed("failed to accept the merge as evidence: " + because("verify_landing", why)),
  }),
  "tickets/drop_criterion": table(drop.declaration, {
    closed: ({ close }) =>
      notice("dropped the criterion. Ticket " + close.ticket + " has no open criterion left"),
    remaining: ({ remaining: { ticket, criteria } }) =>
      notice(
        "dropped the criterion. Open criteria left on ticket " + ticket + ": " + criteria.length,
      ),
    rejected: ({ why }) =>
      failed("failed to drop the criterion: " + because("drop_criterion", why)),
  }),
  "tickets/reopen_criterion": table(reopen.declaration, {
    reopened: ({ ticket }) => notice("reopened a criterion of ticket " + ticket),
    rejected: ({ why }) =>
      failed("failed to reopen the criterion: " + because("reopen_criterion", why)),
  }),
  "work/read_change_request": table(reader.declaration, {
    absent: ({ brief }) => notice("no change request for ticket " + brief.ticket + " yet"),
    open: ({ commit }) => notice("found an open change request at " + short(commit)),
    queued: ({ commit }) => notice("found " + short(commit) + " in the merge queue"),
    merged: ({ commit }) => notice("found " + short(commit) + " merged already"),
    closed: () => notice("the change request was closed without a merge"),
  }),
  "tickets/pending_updates": table(pending.declaration, {
    pending: () => "quiet",
    held: ({ ticket }) =>
      notice("ticket " + ticket + " waits for the provider it was first sent to"),
  }),
  // Quiet, since `sync_log` tells the room what became of a ticket.
  "tickets/providers/local": table(local.declaration, {
    synced: () => "quiet",
    failed: () => "quiet",
    answer: () => "quiet",
  }),
  "tickets/sync_log": table(sync.declaration, {
    confirmed: ({ ticket }) => notice("synced ticket " + ticket),
    outstanding: ({ ticket, why }) =>
      failed(
        "failed to sync ticket " +
          ticket +
          ": " +
          (why._tag === "refused" ? owed.refused[why.reason] : owed[why._tag]),
      ),
    rejected: () =>
      failed("failed to record the sync: the provider answered for a different change"),
  }),
  "work/reserve": table(reserve.declaration, {
    held: ({ brief }) => notice("reserved the work on ticket " + brief.ticket),
    busy: () => failed("failed to reserve the work: another job already has this work"),
    failed: ({ why }) => failed("failed to reserve the work: " + because("reserve", why)),
  }),
  "work/check_plan": table(plan.declaration, {
    ready: ({ brief }) => notice("the plan for ticket " + brief.ticket + " fits"),
    blocked: ({ why }) =>
      failed("failed to check the plan: " + (sentences.includes(why) ? why : hidden)),
  }),
  "work/edit": table(edit.declaration, {
    edited: ({ made }) => notice("edited: " + made + (made === 1 ? " commit" : " commits")),
    stuck: ({ why }) => notice("stuck: " + stuck[why]),
  }),
  "work/verify": table(verify.declaration, {
    verified: () => notice("verified the edit"),
    failed: ({ why }) => failed("failed to verify: " + unverified[why]),
  }),
  // The writer tells the room what it pushed, and why it did not.
  "work/push": table(push.declaration, {
    propose: () => "quiet",
    push: () => "quiet",
    stuck: ({ why }) => notice("stuck: " + unpushed[why]),
  }),
  "work/check_push": table(pushed.declaration, {
    pushed: ({ commit }) => notice("checked the push of " + short(commit)),
    stuck: () => "quiet",
  }),
  "work/plan_work": table(work.declaration, {
    needs_plan: ({ brief }) => notice("ticket " + brief.ticket + " needs a plan"),
    asks: ({ id, question, choices }) => ({
      _tag: "question",
      question: id,
      text: question + choices.map(({ name, means }) => " " + name + ": " + means).join(""),
    }),
    ready: ({ brief: { ticket }, answered }) =>
      answered
        ? {
            _tag: "answer",
            question: answered.question,
            text: "chose " + answered.choice + ". The plan for ticket " + ticket + " is ready",
          }
        : notice("the plan for ticket " + ticket + " is ready"),
    blocked: ({ why }) => failed("failed to plan: " + (unplanned.includes(why) ? why : hidden)),
  }),
};
const events = Object.entries(tables).flatMap(([path, { declaration, lines }]) =>
  Object.entries(declaration.events).map(([name, schema]) => ({
    path,
    name,
    schema,
    declaration,
    line: lines[name],
  })),
);
const saved = (schema: Schema.Codec<unknown, unknown>, data: unknown): Schema.Json =>
  Schema.encodeUnknownSync(Schema.toCodecJson(schema))(data);

/** Every native program of the pack, found by Vite in its folder, so that a new file is one more case. */
const modules = new Map(
  Object.entries(import.meta.glob(["./**/*.fab.ts", "!**/node_modules/**", "!**/dist/**"]))
    .map(([path, load]) => [path.slice("./".length, -".fab.ts".length), load] as const)
    .toSorted(([a], [b]) => (a < b ? -1 : 1)),
);

it("W3 the table below has every native program of the pack, and every event of each", () => {
  expect([...modules.keys()]).toEqual(Object.keys(tables).toSorted());
  for (const [path, { declaration, lines }] of Object.entries(tables))
    expect(Object.keys(lines).toSorted(), path).toEqual(Object.keys(declaration.events).toSorted());
});

// Plant: remove one `say`, and that event's case is red. A new program with no words is red before it is in the table.
for (const [path, load] of modules)
  it.effect("W3 every event of " + path + " has words or is quiet", () =>
    Effect.gen(function* () {
      const module = yield* Effect.promise(load);
      for (const [name, schema] of Object.entries(module.declaration.events)) {
        const all = yield* Arbitrary.sampleEffect(Arbitrary.schema(schema), {
          count: runsFor({ fast: 5, full: 50 }),
        });
        for (const data of all) {
          const words = Program.wordsFrom(module.declaration, { name, data: saved(schema, data) });
          expect(["none", "broken"], name).not.toContain(words);
        }
      }
    }),
  );

// Plant: swap the words of two events, or drop the commit from one.
for (const { path, name, schema, declaration, line } of events)
  it.prop(
    "W4 " + path + " says what the table says of " + name,
    { data: Arbitrary.schema(schema) },
    ({ data }) => {
      const words = Program.wordsFrom(declaration, { name, data: saved(schema, data) });
      expect(words).toEqual(line!(data as never));
      // A reader puts the result in front only when the text does not start with it.
      if (typeof words === "object" && words._tag === "step")
        expect(words.text.split(/[ .]/u)[0]).toBe(words.result);
    },
    depth,
  );

const commit = "3f2a9c1".padEnd(40, "0");
const asker = { job: "build", turn: "t1", request: "r1" };
const watch = {
  watch: "w1",
  minimum: { _tag: "Millis", value: 60_000 },
  most: 30,
  why: "free text",
};
const made = { commit, tree: commit };
const edited = { ...asker, parent: commit, tree: commit };
/** The closed lists, one case for each, and the examples of the table word for word. */
const vectors: readonly (readonly [path: string, name: string, data: Schema.Json, Said])[] = [
  ["ci", "passed", { commit }, passed("passed 3f2a9c1")],
  ["ci", "unchecked", { commit }, notice("no check found for 3f2a9c1")],
  ["ci", "failed", { why: "tests exit 1, lint exit 2" }, failed("failed tests, lint")],
  ["ci", "failed", { why: "tests exit 1\n\ntests:\n1 red" }, failed("failed tests")],
  ["ci", "failed", { why: "tests" }, failed("failed required checks")],
  ["ci", "canceled", { account: "octocat" }, canceled("canceled by octocat")],
  [
    "ci",
    "canceled",
    { account: null },
    canceled("canceled. The code host does not say who did it."),
  ],
  [
    "changerequest",
    "pushed",
    { repository: "a/b", change: 14, patchSet: 2, commit, asker, account: "bot" },
    notice("pushed 3f2a9c1, patch set 2 of change 14"),
  ],
  // No job asked for these two, https://github.com/kamp-us/tea-fabrika/issues/3838.
  [
    "changerequest",
    "pushed",
    { repository: "a/b", change: 14, patchSet: 3, commit, asker: null, account: "octocat" },
    notice("octocat pushed 3f2a9c1 to change 14. It is patch set 3. No job here asked for it."),
  ],
  [
    "changerequest",
    "pushed",
    { repository: "a/b", change: 14, patchSet: 3, commit, asker: null, account: null },
    notice(
      "Someone pushed 3f2a9c1 to change 14. It is patch set 3. No job here asked for it, and the code host does not say who did.",
    ),
  ],
  [
    "changerequest",
    "moved",
    { ...asker, expected: commit, found: "9c1b2aa".padEnd(40, "0") },
    failed("failed to publish: the branch is at 9c1b2aa, not at 3f2a9c1"),
  ],
  [
    "changerequest",
    "moved",
    { ...asker, expected: null, found: "9c1b2aa".padEnd(40, "0") },
    failed("failed to publish: the branch is there already, at 9c1b2aa"),
  ],
  [
    "changerequest",
    "moved",
    { ...asker, expected: commit, found: null },
    failed("failed to publish: the branch is gone"),
  ],
  ...Object.entries(publish).map(
    ([why, words]) =>
      [
        "changerequest",
        "refused",
        { ...asker, why, head: null },
        failed("failed to publish: " + words),
      ] as const,
  ),
  ["deliver", "landed", { commit }, notice("landed as 3f2a9c1")],
  [
    "deliver",
    "failed",
    { why: "conflict" },
    failed("failed to deliver: it conflicts with the target branch"),
  ],
  [
    "deliver",
    "failed",
    { why: "checks" },
    failed("failed to deliver: a required check failed after it was queued"),
  ],
  ["deliver", "withdrawn", { account: "octocat" }, canceled("canceled by octocat")],
  [
    "deliver",
    "withdrawn",
    { account: null },
    canceled("canceled. The code host does not say who did it."),
  ],
  [
    "work/read_change_request",
    "open",
    { commit },
    notice("found an open change request at 3f2a9c1"),
  ],
  ["work/read_change_request", "queued", { commit }, notice("found 3f2a9c1 in the merge queue")],
  ["work/read_change_request", "merged", { commit }, notice("found 3f2a9c1 merged already")],
  [
    "work/read_change_request",
    "closed",
    { why: "The change request was closed without a merge." },
    notice("the change request was closed without a merge"),
  ],
  [
    "listener",
    "refused",
    { ...watch, reason: "interval" },
    failed("failed to watch: it asks more often than this listener allows"),
  ],
  [
    "listener",
    "refused",
    { ...watch, reason: "repository" },
    failed("failed to watch: this listener watches another repository"),
  ],
  [
    "listener",
    "refused",
    { ...watch, reason: "full" },
    failed("failed to watch: this listener already has 30 watches, the most it keeps"),
  ],
  ["review", "approved", { commit }, notice("approved 3f2a9c1")],
  [
    "review",
    "changes",
    { commit, notes: "1 note\n\n## Note\n\n9 notes" },
    notice("asked for changes on 3f2a9c1: 1 note"),
  ],
  [
    "review",
    "changes",
    { commit, notes: "2 notes\n\n## Note\n\na\n\n## Note\n\nb" },
    notice("asked for changes on 3f2a9c1: 2 notes"),
  ],
  ...undecided.map((why) => ["review", "stuck", { why }, notice("stuck: " + why)] as const),
  // The first is near a reason, and the second was dropped for lines that name a cause.
  ...[
    "the reviewer wrote part of this change",
    "the reviewer's turn was cut off.",
    "the turn was not allowed",
    "constructor",
    "someone's own words",
  ].map(
    (why) => ["review", "stuck", { why }, notice("stuck: the reason is not shown here")] as const,
  ),
  [
    "work/edit",
    "edited",
    { edit: { ...edited, commits: [made, made] }, made: 2 },
    notice("edited: 2 commits"),
  ],
  // A fix: the edit is the job's whole line, and the room hears of the turn's own commits alone.
  [
    "work/edit",
    "edited",
    { edit: { ...edited, commits: [made, made, made] }, made: 1 },
    notice("edited: 1 commit"),
  ],
  ...Object.entries(stuck).map(
    ([why, words]) => ["work/edit", "stuck", { why }, notice("stuck: " + words)] as const,
  ),
  [
    "work/verify",
    "verified",
    { check: "r2", edit: { ...edited, commits: [made] } },
    notice("verified the edit"),
  ],
  ...Object.entries(unverified).map(
    ([why, words]) =>
      ["work/verify", "failed", { why }, failed("failed to verify: " + words)] as const,
  ),
  ...Object.entries(unpushed).map(
    ([why, words]) => ["work/push", "stuck", { why }, notice("stuck: " + words)] as const,
  ),
  ["work/check_push", "pushed", { commit }, notice("checked the push of 3f2a9c1")],
  ["work/check_push", "stuck", { why: "host" }, "quiet"],
  ["tickets/sync_log", "confirmed", { ticket: 7, revision: 2 }, notice("synced ticket 7")],
  ...(
    [
      [{ _tag: "refused", reason: "denied" }, owed.refused.denied],
      [{ _tag: "refused", reason: "invalid" }, owed.refused.invalid],
      [{ _tag: "refused", reason: "unavailable" }, owed.refused.unavailable],
      [{ _tag: "different" }, owed.different],
      [{ _tag: "unknown" }, owed.unknown],
    ] as const
  ).map(
    ([why, words]) =>
      [
        "tickets/sync_log",
        "outstanding",
        { ticket: 7, revision: 2, why },
        failed("failed to sync ticket 7: " + words),
      ] as const,
  ),
  ...sentences.map(
    (why) =>
      ["work/check_plan", "blocked", { why }, failed("failed to check the plan: " + why)] as const,
  ),
  ...unplanned.map(
    (why) => ["work/plan_work", "blocked", { why }, failed("failed to plan: " + why)] as const,
  ),
  // The first is a question of a later ticket, and the second was dropped for sentences that name a cause.
  ...["You chose to stop.", "The turn was not allowed.", "constructor", "someone's own words"].map(
    (why) =>
      [
        "work/plan_work",
        "blocked",
        { why },
        failed("failed to plan: the reason is not shown here"),
      ] as const,
  ),
  [
    "work/plan_work",
    "asks",
    {
      id: "q1",
      question: "Where does Help go?",
      choices: [
        { name: "support", means: "Our own page at /support." },
        { name: "outside", means: "The chat provider's page." },
      ],
    },
    {
      _tag: "question",
      question: "q1",
      text: "Where does Help go? support: Our own page at /support. outside: The chat provider's page.",
    },
  ],
  ...(
    [
      ["tickets/file_ticket", "rejected", "file_ticket", "file the ticket"],
      ["tickets/read_ticket", "missing", "read_ticket", "find the ticket"],
      ["tickets/assign_ticket", "failed", "assign_ticket", "assign the ticket"],
      [
        "tickets/unassign_ticket",
        "rejected",
        "unassign_ticket",
        "take the assignee off the ticket",
      ],
      ["tickets/record_evidence", "rejected", "record_evidence", "record the evidence"],
      ["tickets/drop_criterion", "rejected", "drop_criterion", "drop the criterion"],
      ["tickets/reopen_criterion", "rejected", "reopen_criterion", "reopen the criterion"],
      ["work/reserve", "failed", "reserve", "reserve the work"],
      ["tickets/verify_landing", "rejected", "verify_landing", "accept the merge as evidence"],
    ] as const
  ).flatMap(([path, name, program, act]) => [
    ...known[program].map(
      (why) => [path, name, { why }, failed("failed to " + act + ": " + reasons[why])] as const,
    ),
    // Near a reason is not that reason, and a name every object has is none either.
    ...["Request refused.", "constructor", "someone's own words"].map(
      (why) =>
        [
          path,
          name,
          { why },
          failed("failed to " + act + ": the reason is not shown here"),
        ] as const,
    ),
  ]),
];
it("W4 vector: each listed reason and each example of the table has its own line", () => {
  for (const [path, name, data, line] of vectors)
    expect(
      Program.wordsFrom(tables[path]!.declaration, { name, data }),
      JSON.stringify([path, name, data]),
    ).toEqual(line);
});

// Plant (P1): show `why` as free text, so any reason fits.
it.prop(
  "P1 a reason that is not in the list of edit, verify or deliver is no reason at all",
  { drawn: Schema.String },
  ({ drawn }) => {
    const lists = [
      [edit.declaration.events.stuck, stuck],
      [verify.declaration.events.failed, unverified],
      [deliver.declaration.events.failed, undelivered],
    ] as const;
    for (const [event, list] of lists) {
      for (const why of [drawn, "", "constructor", ...Object.values(list)])
        expect(Schema.is(event)({ why }), why).toBe(Object.hasOwn(list, why));
      for (const why of Object.keys(list)) expect(Schema.is(event)({ why }), why).toBe(true);
    }
  },
  depth,
);

/** Seven characters of it may show, since a commit's first seven do. Eight never may. */
const secret = "PRIVATE-SENTINEL";
const leaked = (words: unknown) => JSON.stringify(words).includes(secret.slice(0, 8));

/** The same data with one text changed, once for each text in it, with the name of the field that holds it. */
const altered = (
  value: Schema.Json,
  change: (text: string) => string,
  field = "",
): readonly { readonly field: string; readonly value: Schema.Json }[] => {
  if (typeof value === "string") return [{ field, value: change(value) }];
  if (value === null || typeof value !== "object") return [];
  if (Schema.is(Schema.Array(Schema.Json))(value))
    return value.flatMap((item, i) =>
      altered(item, change, field).map((one) => ({ ...one, value: value.with(i, one.value) })),
    );
  return Object.entries(value).flatMap(([key, item]) =>
    altered(item, change, key).map((one) => ({ ...one, value: { ...value, [key]: one.value } })),
  );
};

const isObject = (
  value: Schema.Json | undefined,
): value is { readonly [key: string]: Schema.Json } => Schema.is(Schema.JsonObject)(value);
/** The same data with a plan on its brief. The plan is optional and deep, and no draw puts one there by itself. */
const planned = (data: Schema.Json, recorded: Schema.Json) => {
  const brief = isObject(data) ? data["brief"] : undefined;
  return isObject(data) && isObject(brief)
    ? [{ ...data, brief: { ...brief, plan: recorded } }]
    : [];
};

/** The free texts the law must have reached in each program, from the plan's list of what stays out. */
const kept: Readonly<Record<string, readonly string[]>> = {
  ci: ["why"],
  changerequest: ["job", "turn", "request", "repository", "account"],
  review: ["notes", "why"],
  listener: ["why", "watch", "answer", "name"],
  "tickets/file_ticket": ["why"],
  "tickets/read_ticket": [
    "title",
    "body",
    "words",
    "reference",
    "reason",
    "id",
    "text",
    "result",
    "why",
  ],
  "tickets/assign_ticket": ["title", "body", "words", "reference", "reason", "id", "text", "why"],
  "tickets/unassign_ticket": ["why"],
  "tickets/record_evidence": ["words", "reference", "reason", "person", "why"],
  "tickets/verify_landing": ["project", "kind", "source", "reference", "why"],
  "tickets/drop_criterion": ["words", "reference", "reason", "person", "why"],
  "tickets/reopen_criterion": ["why"],
  "work/read_change_request": [
    "title",
    "body",
    "words",
    "reference",
    "reason",
    "id",
    "text",
    "why",
  ],
  "tickets/pending_updates": ["id", "provider", "address"],
  "tickets/providers/local": ["id", "provider", "address", "value", "account"],
  "tickets/sync_log": ["why"],
  "work/reserve": ["title", "body", "words", "reference", "reason", "id", "text", "why"],
  "work/check_plan": ["title", "body", "source", "inputs", "result", "text", "why"],
  // Their reasons are a closed list, so no `why` of theirs can hold a free text. A commit holds none either, by law P1 in `work/Edit.test.ts`.
  // Only a secret that is itself 40 lowercase hex digits still fits there, and W4 keeps that one out of a line.
  deliver: [],
  "work/edit": ["job", "turn", "request", "tree"],
  "work/verify": ["job", "turn", "request", "tree", "check"],
  "work/push": ["job", "turn"],
  "work/check_push": ["why"],
  "work/plan_work": ["title", "body", "source", "inputs", "result", "text", "why"],
};
/** The free texts that may show: the account of whoever canceled or of whoever pushed what no job asked for, and a planner's question with its choices, which W7 limits. */
const shown = new Set([
  "ci canceled account",
  "changerequest pushed account",
  "deliver withdrawn account",
  "work/plan_work asks id",
  "work/plan_work asks question",
  "work/plan_work asks name",
  "work/plan_work asks means",
  "work/plan_work ready question",
  "work/plan_work ready choice",
]);

// Plant: pass a `why` through; show the ticket's title.
for (const [path, { declaration }] of Object.entries(tables))
  it.effect("W5 no free text of " + path + " gets into a line, whichever field holds it", () =>
    Effect.gen(function* () {
      const reached = new Set<string>();
      const Recorded = plan.declaration.events.ready.fields.plan;
      const plans = (yield* Arbitrary.sampleEffect(Arbitrary.schema(Recorded), {
        count: 10,
      })).map((one) => saved(Recorded, one));
      for (const [name, schema] of Object.entries(declaration.events)) {
        const fits = Schema.is(schema);
        const decode = Schema.decodeUnknownOption(Schema.toCodecJson(schema));
        const all = yield* Arbitrary.sampleEffect(Arbitrary.schema(schema), {
          count: runsFor({ fast: 60, full: 400 }),
        });
        const values = all
          .map((drawn) => saved(schema, drawn))
          .flatMap((value, i) => [value, ...planned(value, plans[i % plans.length]!)]);
        for (const drawn of values)
          for (const change of [() => secret, (text: string) => text + secret])
            for (const { field, value } of altered(drawn, change)) {
              const data = decode(value);
              if (data._tag === "None" || !fits(data.value)) continue;
              const words = Program.wordsFrom(declaration, { name, data: value });
              // The message holds the whole data, and these two run for every copy. So it is written only for a copy that fails.
              if (words === "broken")
                expect(words, JSON.stringify([name, value])).not.toBe("broken");
              // A job's own push names the job's request and nobody's account.
              const asked = path === "changerequest" && isObject(value) && isObject(value["asker"]);
              if (shown.has([path, name, field].join(" ")) && !asked) continue;
              const out = leaked(words);
              if (out) expect(out, JSON.stringify([name, value, words])).toBe(false);
              reached.add(field);
            }
      }
      expect([...reached]).toEqual(expect.arrayContaining([...kept[path]!]));
    }),
  );

/** A job's name, as the CI package checks it, also one that reads like a line of a log. */
const Job = Schema.Union([
  Schema.Literals(["exit", "1", "error", "x", "tests", "constructor", "at", "2-exit-1"]),
  Schema.String.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/u)),
]);
const lines = [
  secret,
  secret + " exit 1",
  "PRIVATE-x exit 3, PRIVATE-y exit 4",
  "x exit 1",
  "",
  "(cut, this is the end)",
  "tests:",
] as const;
const Failure = Schema.Struct({
  jobs: Schema.Array(
    Schema.Struct({
      name: Job,
      code: Schema.Int,
      log: Schema.Array(Schema.Union([Schema.Literals(lines), Schema.String])),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(4)),
});
const failure = (why: string) =>
  Program.wordsFrom(ci.declaration, { name: "failed", data: { why } });

// Plant: read the names from the whole of `why`; split `why` at one line break.
it.prop(
  "W5 a failed check is told by its jobs' names alone, whatever its logs say and whatever a job is called",
  { failure: Arbitrary.schema(Failure) },
  ({ failure: { jobs } }) => {
    const head = jobs.map(({ name, code }) => name + " exit " + code).join(", ");
    const line = failed("failed " + jobs.map(({ name }) => name).join(", "));
    const logs = jobs.map(({ name, log }) => "\n\n" + name + ":\n" + log.join("\n")).join("");
    expect(failure(head)).toEqual(line);
    expect(failure(head + logs)).toEqual(line);
    for (const text of lines)
      expect(failure(head + "\n\n(cut, this is the end)\n" + text)).toEqual(line);
    // Not all of the first part is names, so none of it is shown.
    const none = failed("failed required checks");
    for (const start of [
      "(cut, this is the end)\n" + head,
      head + "\n" + secret + " exit 1",
      head + "\nx exit 1",
      head + " " + secret,
      head + ", " + secret,
      secret + ": " + head,
      " " + head,
      "x y exit 1",
      "tests",
      secret,
    ])
      for (const rest of ["", logs]) expect(failure(start + rest), start).toEqual(none);
  },
  depth,
);

// Before a person answers a script's question they read "deliver may queue this commit for merge.": the step, and this sentence. An input
// whose name starts with @ is the program's own, so no line of a script sends to it.
it("W6 each input that a line can send to says in one sentence what its actions do", () => {
  for (const [path, { declaration }] of Object.entries(tables)) {
    const { inputs } = Result.getOrThrow(Program.inspect(declaration));
    for (const [name, { actions }] of Object.entries(inputs)) {
      if (name.startsWith("@") || !actions.length) continue;
      const says = SchemaAST.resolveAt<string>("description")(declaration.inputs[name]!.ast);
      expect(says, path + " " + name).toMatch(/^[A-Z][a-z]+ [^.]+\.$/u);
    }
  }
});

// The word "turn" is what makes a question name who pays. The list is by hand: the inputs whose host asks for a paid turn.
it("W6 each input that can buy a paid turn says so, and no other", () => {
  const paid = Object.entries(tables).flatMap(([path, { declaration }]) =>
    Object.entries(Result.getOrThrow(Program.inspect(declaration)).inputs).flatMap(
      ([name, { actions }]) => (actions.includes("turn") ? [path + " " + name] : []),
    ),
  );
  expect(paid.toSorted()).toEqual([
    "review check",
    "work/edit fix",
    "work/edit write",
    "work/plan_work prepare",
  ]);
});
/** Characters a reader does not see, or that turn or break the line: control, direction, zero width, a tag, half a pair, line and paragraph ends. */
const unseen = [
  ..."\u0000\u0007\t\n\r\u001b\u007f\u0085\u009b",
  ..."\u061c\u200e\u200f\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069",
  ..."\u00ad\u200b\u200c\u200d\u2060\ufeff\u2028\u2029",
  "\u{e0041}",
  "\ud800",
];
const letters = Schema.String.check(Schema.isPattern(/^[a-zé鉇😀]+$/u));
const Asked = Schema.Struct({
  id: Program.DeliveryId,
  question: letters.check(Schema.isMaxLength(300)),
  choices: Schema.Array(
    Schema.Struct({
      name: letters.check(Schema.isMaxLength(99)),
      means: letters.check(Schema.isMaxLength(100)),
    }),
  ).check(Schema.isMinLength(2), Schema.isMaxLength(4)),
  at: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 300 })),
});

// Plants: leave out the direction characters; take a line end; take one choice; let a name repeat; raise a limit by one.
it.prop(
  "W7 a planner's question and its choices show as one line each within their limits, and in no other form",
  { asked: Arbitrary.schema(Asked), ready: Arbitrary.schema(work.declaration.events.ready) },
  ({ asked: { at, ...drawn }, ready }) => {
    const said = (name: string, data: Schema.Json) =>
      Program.wordsFrom(work.declaration, { name, data });
    // A number in front of each name keeps them apart.
    const choices = drawn.choices.map(({ name, means }, n) => ({
      name: n + name,
      means,
    }));
    const good = { ...drawn, choices };
    const [first, ...rest] = choices;
    const { name, means } = first!;
    const { brief, plan } = work.declaration.events.ready.fields;
    const chose = (choice: string) => ({
      brief: saved(brief, ready.brief),
      plan: saved(plan, ready.plan),
      answered: { question: good.id, choice },
    });
    const withFirst = (change: Partial<typeof first>) => ({
      ...good,
      choices: [{ name, means, ...change }, ...rest],
    });
    expect(said("asks", good)).toEqual({
      _tag: "question",
      question: good.id,
      text: [good.question, ...choices.map((c) => c.name + ": " + c.means)].join(" "),
    });
    expect(said("ready", chose(name))).toEqual({
      _tag: "answer",
      question: good.id,
      text: "chose " + name + ". The plan for ticket " + ready.brief.ticket + " is ready",
    });
    for (const [text, most] of [
      ["q", 300],
      ["n", 100],
      ["m", 100],
    ] as const) {
      const of = (length: number) => {
        const long = text.repeat(length);
        return text === "q"
          ? { ...good, question: long }
          : withFirst(text === "n" ? { name: long } : { means: long });
      };
      expect(said("asks", of(most)), text).toMatchObject({ _tag: "question" });
      expect(said("asks", of(most + 1)), text).toBe("broken");
    }
    for (const bad of [
      { ...good, question: " " },
      withFirst({ name: "" }),
      withFirst({ name: name.slice(0, 50) + " b" }),
      withFirst({ means: "" }),
      { ...good, choices: [] },
      { ...good, choices: [first!] },
      { ...good, choices: [...choices, first!] },
    ])
      expect(said("asks", bad), JSON.stringify(bad)).toBe("broken");
    for (const character of unseen) {
      const put = (text: string) => {
        const all = [...text].slice(0, 40);
        const place = at % (all.length + 1);
        return [...all.slice(0, place), character, ...all.slice(place)].join("");
      };
      for (const bad of [
        { ...good, question: put(good.question) },
        withFirst({ name: put(name) }),
        withFirst({ means: put(means) }),
      ])
        expect(said("asks", bad), JSON.stringify(bad)).toBe("broken");
      expect(said("ready", chose(put(name))), JSON.stringify(character)).toBe("broken");
    }
  },
  depth,
);

/** Each reason to wait, as a person reads it, but for a branch with no change request. */
const waits = {
  publishing: "a push to finish",
  ending: "an earlier job on this ticket to close",
  records: "the project's own records, which cannot be read right now",
  missing: "change request 14, which the code host cannot find",
  host: "the code host to answer in full",
} as const;
/** What a person reads of such a branch, by hand from the table of https://github.com/kamp-us/tea-fabrika/issues/4595. */
const branches = {
  /** Every commit on it is one that a job's push made. */
  leftover: {
    alone:
      "a person to delete this ticket's branch. An earlier job left it without a change request, and no job can go on with it. After that this job builds again, which costs another agent run",
    beside:
      "a person to delete another branch of this ticket. An earlier job left it without a change request, and no job can go on with it",
    other:
      "a person to delete this ticket's branch. An earlier job left it without a change request, and no job can go on with it",
  },
  /** It may hold commits that no job made. */
  branch: {
    alone:
      "a person to look at this ticket's branch. It has no change request, and it may hold commits that no job made. Save what you need from it before you delete it. After that this job builds again, which costs another agent run",
    beside:
      "a person to look at another branch of this ticket. It has no change request, and it may hold commits that no job made. Save what you need from it before you delete it",
    other:
      "a person to look at this ticket's branch. It has no change request, and it may hold commits that no job made. Save what you need from it before you delete it",
  },
} as const;
/** While a push may still go on, or its end is not known, nobody is told to delete what it writes. */
const notOver = "a change request for a branch of this ticket";
type BranchTag = keyof typeof branches;
type WaitTag = keyof typeof waits | BranchTag;
const isBranch = (tag: WaitTag): tag is BranchTag => Object.hasOwn(branches, tag);
const branchTags = Object.keys(branches) as BranchTag[];
const reasonsToWait = [...(Object.keys(waits) as (keyof typeof waits)[]), ...branchTags];
/** One reason with its details. A person sees none of them but the number of a change. */
const reasonWith = (
  tag: WaitTag,
  {
    hidden,
    change,
    beside = false,
  }: { readonly hidden: string; readonly change: number; readonly beside?: boolean },
) => {
  const branch = { branch: hidden, ...(beside ? { beside: true } : {}) };
  return {
    publishing: { _tag: tag, writer: hidden },
    ending: { _tag: tag, job: hidden },
    records: { _tag: tag },
    branch: { _tag: tag, ...branch },
    leftover: { _tag: tag, ...branch },
    missing: { _tag: tag, change },
    host: { _tag: tag },
  }[tag];
};
const waitsOf = (answer: Schema.Json) => Program.waitsFrom(reader.declaration, { answer });
const Reasons = Schema.Array(
  Schema.Struct({
    tag: Schema.Literals([...reasonsToWait, ...branchTags, ...branchTags]),
    change: Schema.Literals([14, 15, 3]),
    hidden: Schema.Union([
      Schema.Literals(["fabrikalfa/tea", "14", "a push to finish", "PRIVATE\nline", "constructor"]),
      Schema.String.check(Schema.isPattern(/\S/u)),
    ]),
  }),
).check(Schema.isMinLength(1));

it("W3 each reason to wait has its line in the table, and no answer yet has none", () => {
  for (const tag of reasonsToWait)
    expect(
      waitsOf({ _tag: "waiting", why: [reasonWith(tag, { hidden: "x", change: 14 })] }),
    ).toEqual([isBranch(tag) ? branches[tag].alone : waits[tag]]);
  expect(waitsOf(null)).toEqual([]);
});

const seenBranches = new Set<string>();
// Plants: swap two texts; print the branch; print the writer; keep repeats. Of S1: say "delete" beside a push that is not over, or beside an earlier
// job; say "builds again" beside a change, or beside one that the host cannot find; go by the first reason alone.
it.prop(
  "W3, W4 and S1 a waiting reader says each line of the table once, in order, a branch by what else is waited for, and no writer, job or branch, whatever its name",
  {
    why: Reasons,
    /** Whether the ticket has a change request beside the branch. */
    beside: Schema.Boolean,
  },
  ({ why, beside }) => {
    const tags = why.map(({ tag }) => tag);
    const others = tags.filter((tag) => !isBranch(tag));
    const isOpen = tags.includes("publishing") || tags.includes("ending");
    const lines = why.map(({ tag, change }) =>
      tag === "missing"
        ? waits.missing.replace("14", String(change))
        : !isBranch(tag)
          ? waits[tag]
          : isOpen
            ? notOver
            : branches[tag][beside ? "beside" : others.length ? "other" : "alone"],
    );
    const said = waitsOf({
      _tag: "waiting",
      why: why.map((one) => reasonWith(one.tag, { ...one, beside })),
    });
    expect(said).toEqual([...new Set(lines)]);
    for (const tag of new Set(tags.filter(isBranch)))
      for (const each of others.length ? others : ["alone"])
        seenBranches.add([tag, each, beside].join(", "));
    if (tags.includes("leftover") && tags.includes("branch")) seenBranches.add("both");
  },
  { arbitrary: { runs: runsFor({ fast: 400, full: 2000 }) } },
);
it("S1 the law above met each branch with each other reason, beside a change and not", () => {
  const all = branchTags.flatMap((tag) =>
    ["alone", ...Object.keys(waits)].flatMap((each) =>
      [true, false].map((beside) => [tag, each, beside].join(", ")),
    ),
  );
  expect([...all, "both"].filter((each) => !seenBranches.has(each))).toEqual([]);
});

// Plant: give a line for `absent`.
it("W3 every answer that is no wait has no line", () => {
  const at = { change: 14, patchSet: 1, commit: "a".repeat(40), others: [15] };
  const answers = {
    refused: { reason: "denied" },
    absent: {},
    open: at,
    queued: at,
    merged: at,
    closed: at,
  };
  for (const [_tag, rest] of Object.entries(answers))
    expect(waitsOf({ _tag, ...rest }), _tag).toEqual([]);
});

// Plant (W3): say the first sentence for both.
it.prop(
  "W3 a push that is not proven yet, and one that the records tell in another way, each has its own sentence, with no more of a commit than its start",
  {
    both: Schema.Array(
      Schema.Struct({ other: Schema.Boolean, hex: Schema.Literals(["a", "3", "f"]) }),
    ),
  },
  ({ both }) => {
    const said = Program.waitsFrom(pushed.declaration, {
      waiting: both.map(({ other, hex }) => ({
        commit: hex.repeat(40),
        records: other ? "other" : "none",
      })),
    });
    const lines = both.map(({ other, hex }) =>
      other
        ? "the project's records name another push than " + hex.repeat(7)
        : "proof that " + hex.repeat(7) + " is this job's push",
    );
    expect(said).toEqual([...new Set(lines)]);
  },
  depth,
);

// Plant (W3): let push give any text as its reason, as check_push does.
it.prop(
  "W3 a reason that is not in the list of push is no reason at all",
  { drawn: Schema.String },
  ({ drawn }) => {
    const is = Schema.is(push.declaration.events.stuck);
    for (const why of [drawn, "", "constructor", ...Object.values(unpushed)])
      expect(is({ why }), why).toBe(Object.hasOwn(unpushed, why));
    for (const why of Object.keys(unpushed)) expect(is({ why }), why).toBe(true);
  },
  depth,
);

/** Each thing that keeps a delivery waiting, with the one line for it. The lines are from the plan of ticket 3847 and its first amendment. */
const lacks: readonly (readonly [missing: Schema.Json, line: string])[] = [
  [{ _tag: "review", paths: [secret], person: true }, "a review by a person the merge rule names"],
  [{ _tag: "review", paths: [secret], person: false }, "a review the merge rule counts"],
  [{ _tag: "checks", names: ["tests", "lint"] }, "required checks to pass: tests, lint"],
  [{ _tag: "commit" }, "an open change request whose newest commit is this one"],
  [{ _tag: "merge" }, "the conflict with the target branch to be fixed"],
  [{ _tag: "rule", paths: [secret] }, "a merge rule that names who reviews changes to CI"],
  [{ _tag: "permission" }, "the right to queue changes here"],
  [{ _tag: "proof" }, "the code host to confirm what became of this change"],
  [
    { _tag: "other", commit, merged: false },
    "the queue to finish with another commit of this change",
  ],
  [
    { _tag: "other", commit, merged: true },
    "a change request with this commit, since another one merged",
  ],
];
const holdsOf = (look: Schema.Json) => Program.waitsFrom(deliver.declaration, { commit, look });

it("F3 each thing that a delivery lacks has its line in the table", () => {
  for (const [missing, line] of lacks)
    expect(holdsOf({ _tag: "waiting", missing: [missing], more: 0 }), line).toEqual([line]);
});

// Plants: swap the two texts of `review` or of `other`; print the paths; keep repeats.
it.prop(
  "F3 a waiting delivery says each line of the table once, in order, and no path, commit or number of what was left out",
  {
    all: Schema.Array(Schema.Literals(lacks.map((_, i) => i))),
    path: Schema.String,
    more: Schema.Literals([0, 1, 77]),
  },
  ({ all, path, more }) => {
    const missing = all.map((i) => {
      const one = lacks[i]![0];
      return isObject(one) && "paths" in one ? { ...one, paths: [path, secret] } : one;
    });
    expect(holdsOf({ _tag: "waiting", missing, more })).toEqual([
      ...new Set(all.map((i) => lacks[i]![1])),
    ]);
  },
  depth,
);

// Plants: show any name; leave the one that is no name out and show the others.
it.prop(
  "F3 the missing checks are named only when each name is a plain one, as `ci` names a failed job",
  {
    names: Schema.Array(Job).check(Schema.isMaxLength(4)),
    drawn: Schema.String,
    at: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 })),
  },
  ({ names, drawn, at }) => {
    const said = (some: readonly string[]) =>
      holdsOf({ _tag: "waiting", missing: [{ _tag: "checks", names: some }], more: 0 });
    const line = "required checks to pass";
    expect(said(names)).toEqual([names.length ? line + ": " + names.join(", ") : line]);
    for (const bad of [
      "",
      "two words",
      "src/" + secret,
      "PRIVATE\nline",
      "@octocat",
      "a".repeat(101),
      "a, b",
      drawn + " ",
    ])
      expect(said(names.toSpliced(at, 0, bad)), JSON.stringify(bad)).toEqual([line]);
  },
  depth,
);

// Plant: give a line for `queued`, whose place in the queue has words of its own.
it("F3 a delivery that is queued, over or not looked at yet waits for nothing here", () => {
  for (const look of [
    null,
    { _tag: "queued", commit, missing: [] },
    { _tag: "queued", commit, missing: [{ _tag: "proof" }] },
    { _tag: "landed", commit },
    { _tag: "replaced", commit, change: 1, patchSet: 2 },
    { _tag: "own", commit },
    { _tag: "withdrawn", account: "octocat" },
    { _tag: "failed", why: "checks" },
  ])
    expect(holdsOf(look), JSON.stringify(look)).toEqual([]);
});
