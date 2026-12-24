import { expect, it } from "@effect/vitest";
import { Errors } from "@kalfa/codehost";
import { brief } from "@kalfa/fabrika/tickets/read_ticket";
import * as reader from "@kalfa/fabrika/work/read_change_request";
import type { Look, Why } from "@kalfa/fabrika/work/read_change_request";
import type { CommitId } from "@kalfa/git/CommitId";
import { Ledger, StorageFailed } from "@kalfa/ledger";
import { Program, Tool } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Redacted, Schema, Stream } from "effect";
import { Digest } from "effect/crypto";

import { type Meet, type Read, type World, world } from "./ChangeReads.test-support.ts";
import { commitOf, repository } from "./Merges.test-support.ts";
import { runWithJournal } from "./Tracker.test-support.ts";

const depth = (fast: number, full: number) => ({
  arbitrary: { seed: 3838, runs: runsFor({ fast, full }) },
});
const oneOf = <const A extends string>(...all: readonly [A, ...A[]]) =>
  Arbitrary.schema(Schema.Literals(all));
const flag = Arbitrary.schema(Schema.Boolean);
const within = (maximum: number) => Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));
const upTo = (maximum: number) => Arbitrary.schema(within(maximum));

const local = <A, E>(effect: Effect.Effect<A, E, Effect.Services<typeof world>>) =>
  effect.pipe(Effect.scoped, Effect.provide(Digest.layerWebCrypto));

/** A job, and the one its requests name when that is not itself. */
type Job = Effect.Success<ReturnType<World["job"]>> & {
  readonly named?: Effect.Success<ReturnType<World["job"]>>["owner"]["id"];
};
/** The three ways a request comes from a job: its own script, a script in that one, or a step of the inner one. */
const senders = ["owner", "helper", "deep"] as const;

/** A ticket and its jobs, oldest first. Each held it. All but the last have ended, and stopped at the stage given. */
const held = Effect.fnUntraced(function* (
  w: World,
  earlier: readonly ("ended" | "closing" | "released")[] = ["released"],
) {
  const ticket = yield* w.file();
  const jobs: Job[] = [];
  const take = Effect.fnUntraced(function* () {
    const job = yield* w.job();
    expect(yield* w.take(job, yield* w.brief(ticket))).toMatchObject({ _tag: "held" });
    jobs.push(job);
    return job;
  });
  for (const stage of earlier) {
    const { owner } = yield* take();
    yield* w.endings.ended(owner);
    if (stage !== "ended") yield* w.endings.closing(owner);
    if (stage === "released") yield* w.endings.released(owner);
  }
  const now = yield* take();
  return { ticket, jobs, now, asker: now.deep.id };
});
type Held = Effect.Success<ReturnType<typeof held>>;

/** One whole `propose`, told as pushed: the writer, the request, the change and its commit. */
const proposed = Effect.fnUntraced(function* (
  w: World,
  branch: string,
  job: Job,
  from: (typeof senders)[number] = "owner",
  draft = false,
) {
  const writer = yield* w.writer(branch);
  const request = w.ask(writer, job[from].id, job.named ?? job.owner.id);
  yield* request.accepted;
  yield* request.asked;
  const commit = yield* w.commit(branch);
  yield* request.settled(commit);
  const id = yield* w.open(branch, draft);
  yield* request.opened(id.number);
  yield* request.pushed(id.number, commit);
  return { id, commit, writer };
});

const states = [
  "open",
  "draft",
  "moved",
  "queued",
  "queued then pushed",
  "merged",
  "merged by hand",
  "closed",
] as const;
type State = (typeof states)[number];
const reported = {
  open: "open",
  draft: "open",
  moved: "open",
  queued: "queued",
  "queued then pushed": "queued",
  merged: "merged",
  "merged by hand": "merged",
  closed: "closed",
} as const;
interface Told {
  readonly state: State;
  readonly by: number;
  readonly from: number;
  readonly again: boolean;
}
/** Builds each change in turn, and says what a look must answer, from the story alone. */
const story = Effect.fnUntraced(function* (w: World, { jobs }: Held, told: readonly Told[]) {
  const made: { change: number; patchSet: number; commit: CommitId; state: State }[] = [];
  const later: Effect.Effect<unknown, unknown>[] = [];
  let branch = "work/0";
  let over = true;
  for (const [n, { state, by, from, again }] of told.entries()) {
    // A branch can carry a second change only once the first one is over.
    if (n > 0 && !(again && over)) branch = "work/" + n;
    over = state.startsWith("merged") || state === "closed";
    const { id, commit } = yield* proposed(
      w,
      branch,
      jobs[by % jobs.length]!,
      senders[from],
      state === "draft",
    );
    const change = { change: id.number, patchSet: 1, commit, state };
    if (state === "moved") {
      made.push({ ...change, patchSet: 2, commit: yield* w.commit(branch) });
      continue;
    }
    made.push(change);
    if (state === "merged") {
      yield* w.queue(id, commit);
      expect(yield* w.merge).not.toBeUndefined();
    }
    if (state === "merged by hand") yield* w.mergeByHand(id, w.root);
    if (state === "closed") yield* w.close(id);
    const at = branch;
    // The host merges in the order of its queue, so what stays in it goes in last.
    if (state.startsWith("queued")) later.push(w.queue(id, commit));
    if (state === "queued then pushed") later.push(w.commit(at));
  }
  for (const each of later) yield* each;
  const newest = made.at(-1);
  if (!newest) return { _tag: "absent" } satisfies Look;
  const { state, ...at } = newest;
  const others = made.slice(0, -1).map(({ change }) => change);
  return { _tag: reported[state], ...at, others } satisfies Look;
});

const change = Arbitrary.schema(
  Schema.Struct({
    state: Schema.Literals(states),
    by: within(2),
    from: within(2),
    again: Schema.Boolean,
  }),
);
const empties = [
  "never asked",
  "refused by the host",
  "turned away",
  "refused by its own writer",
  "writer gone first",
  "no branch name",
  "another repository",
] as const;
/** Each way that a job's request leaves nothing behind. */
const empty = Effect.fnUntraced(function* (
  w: World,
  what: (typeof empties)[number],
  job: Job,
  branch: string,
) {
  if (what === "never asked") return;
  const writer = yield* w.writer(
    what === "no branch name" ? "a branch..with no name" : branch,
    what === "another repository" ? { repository: "another/one" } : {},
  );
  const request = w.ask(writer, job.deep.id, job.owner.id);
  yield* request.accepted;
  if (what === "refused by the host") {
    yield* request.asked;
    yield* request.refused;
  } else if (what === "turned away") yield* request.turnedAway;
  else if (what === "writer gone first") yield* w.endings.closing(writer);
  else yield* request.refusedAlone;
});

// Plants: take the live change first; give the merge commit; take the newest commit of a queued change; leave out the earlier jobs.
it.effect.prop(
  "R1 property: whatever the ticket's jobs did, the look answers with the newest change in its own state, at its own commit, and lists the others",
  {
    what: oneOf("nothing", "one", "one", "several"),
    changes: Arbitrary.array(change, { minLength: 3, maxLength: 3 }),
    count: oneOf("two", "three"),
    left: oneOf(...empties),
    by: upTo(2),
  },
  ({ what, changes, count, left, by }) =>
    Effect.gen(function* () {
      const w = yield* world;
      const at = yield* held(w, ["released", "closing"]);
      yield* empty(w, left, at.jobs[by]!, "work/left");
      const several = count === "two" ? 2 : 3;
      const told = changes.slice(0, what === "nothing" ? 0 : what === "one" ? 1 : several);
      const expected = yield* story(w, at, told);
      expect(yield* w.looks(at.ticket, at.asker)).toEqual(expected);
    }).pipe(local),
  depth(30, 300),
);

/** Each reason to wait that the project's own records give or the host shows, built on a ticket that may have work already. */
const reasons = {
  "a request just accepted": (w, { now }) =>
    Effect.gen(function* () {
      const writer = yield* w.writer("wait/accepted");
      yield* w.ask(writer, now.deep.id, now.owner.id).accepted;
      return { _tag: "publishing", writer: writer.name };
    }),
  "a request still to be accepted": (w, { now }) =>
    Effect.gen(function* () {
      const writer = yield* w.writer("wait/pending");
      yield* w.ask(writer, now.deep.id, now.owner.id).held;
      return { _tag: "publishing", writer: writer.name };
    }),
  "a publish under way": (w, { jobs }) =>
    Effect.gen(function* () {
      const writer = yield* w.writer("wait/asked");
      const request = w.ask(writer, jobs[0]!.owner.id, jobs[0]!.owner.id);
      yield* request.accepted;
      yield* request.asked;
      return { _tag: "publishing", writer: writer.name };
    }),
  "a publish that opened its change and is not over": (w, { jobs }) =>
    Effect.gen(function* () {
      const writer = yield* w.writer("wait/opened");
      const request = w.ask(writer, jobs[0]!.owner.id, jobs[0]!.owner.id);
      yield* request.accepted;
      yield* request.asked;
      yield* request.settled(yield* w.commit("wait/opened"));
      yield* request.opened((yield* w.open("wait/opened")).number);
      return { _tag: "publishing", writer: writer.name };
    }),
  "a publish whose writer is gone": (w, { jobs }) =>
    Effect.gen(function* () {
      const writer = yield* w.writer("wait/gone");
      const request = w.ask(writer, jobs[0]!.owner.id, jobs[0]!.owner.id);
      yield* request.accepted;
      yield* request.asked;
      yield* w.endings.closing(writer);
      yield* w.endings.released(writer);
      return { _tag: "publishing", writer: writer.name };
    }),
  "a writer of another version": (w, { jobs }) =>
    Effect.gen(function* () {
      const writer = yield* w.writer("wait/version", { version: "before" });
      const request = w.ask(writer, jobs[0]!.deep.id, jobs[0]!.owner.id);
      yield* request.accepted;
      // Its journal holds the end, and only its own version can read that.
      yield* request.refusedAlone;
      return { _tag: "publishing", writer: writer.name };
    }),
  "a step that failed after it handed the publish over": (w, { jobs }) =>
    Effect.gen(function* () {
      const writer = yield* w.writer("wait/failed");
      const request = w.ask(writer, jobs[0]!.deep.id, jobs[0]!.owner.id);
      yield* request.accepted;
      expect(yield* request.failed).toBe(1);
      return { _tag: "publishing", writer: writer.name };
    }),
  "a branch with no change": (w, { now }) =>
    Effect.gen(function* () {
      const writer = yield* w.writer("wait/branch");
      const request = w.ask(writer, now.owner.id, now.owner.id);
      yield* request.accepted;
      yield* request.asked;
      yield* request.settled(yield* w.commit("wait/branch"));
      yield* request.refused;
      return { _tag: "branch", branch: "wait/branch" };
    }),
  "a change the host lost": (w, { now }) =>
    Effect.gen(function* () {
      const writer = yield* w.writer("wait/missing");
      const request = w.ask(writer, now.owner.id, now.owner.id);
      yield* request.accepted;
      yield* request.asked;
      yield* request.opened(999);
      yield* request.pushed(999, w.root);
      return { _tag: "missing", change: 999 };
    }),
} satisfies Record<string, (w: World, at: Held) => Effect.Effect<Why, unknown>>;
type Reason = keyof typeof reasons;
const waitings = Object.keys(reasons) as [Reason, ...Reason[]];
const inOrder = (why: readonly Why[]) => why.map((each) => JSON.stringify(each)).toSorted();
const whyOf = (found: Look) => (found._tag === "waiting" ? inOrder(found.why) : [found]);

/** Leaves a branch with one commit of our own push and no change request, and a person's commit on top when it `may hold` one. */
const leaves = Effect.fnUntraced(function* (w: World, { jobs }: Held, tag: "leftover" | "branch") {
  const branch = "wait/left";
  const { id, ...made } = yield* w.write({ parents: [w.root], message: "work" });
  const request = w.ask(yield* w.writer(branch), jobs[0]!.deep.id, jobs[0]!.owner.id, [made]);
  yield* request.accepted;
  yield* request.asked;
  yield* request.refused;
  yield* w.point(branch, id);
  if (tag === "branch") yield* w.commit(branch);
  return { _tag: tag, branch } as const;
});
const besides = ["none", "open", "queued", "merged", "closed"] as const;
/** A proven branch is passed over beside a change in one of these states. */
const passing: readonly string[] = ["open", "queued", "merged"];
/** Everything that R2 must meet at least once beside a branch that was left. */
const met = new Set<string>();

// The case split of a branch that was left is S3 of https://github.com/kamp-us/tea-fabrika/issues/4595.
// Plants: drop each line of `waits` in turn; ask `acceptedOn` in place of `sentTo`; look at the shared change or the answers before the waits.
// Of S3: wait for a proven branch beside any change; pass over one that is not proven; pass over one beside a closed change, or beside none; go by
// the oldest change, or by any open one, and not by the one that answers; leave out that the ticket has a change;
// prove a branch on a loose host.
it.effect.prop(
  "R2 property: each reason to wait is told, alone or beside any others and on any work, and nothing is answered until all are gone",
  {
    first: oneOf(...waitings, "ending"),
    others: Arbitrary.array(oneOf(...waitings, "ending"), { maxLength: 2 }),
    changes: Arbitrary.array(change, { maxLength: 2 }),
    stranger: flag,
    /** A branch that an earlier job left, proven to be ours or not. */
    left: oneOf("nothing", "nothing", "nothing", "leftover", "leftover", "branch"),
    /** The newest change beside it, or whatever `changes` gives. */
    beside: oneOf("as drawn", ...besides),
    /** No other reason to wait. Only where a branch was left. */
    alone: flag,
    /** A loose host cannot promise that no old write lands, so it proves no branch to be ours. */
    lease: oneOf("exact", "exact", "exact", "loose"),
  },
  ({ first, others, changes, stranger, left, beside, alone, lease }) =>
    Effect.gen(function* () {
      const w = yield* world;
      const all = left !== "nothing" && alone ? [] : [...new Set([first, ...others])];
      const at = yield* held(w, ["released", all.includes("ending") ? "ended" : "closing"]);
      const last = { by: 0, from: 0, again: false };
      const made =
        left === "nothing" || beside === "as drawn"
          ? changes
          : beside === "none"
            ? []
            : [...changes, { ...last, state: beside }];
      const answer = yield* story(w, at, made);
      const expected: Why[] = [];
      for (const each of all)
        expected.push(
          each === "ending"
            ? { _tag: "ending", job: at.jobs[1]!.owner.id }
            : yield* reasons[each](w, at),
        );
      // The change of a publish that is not over was opened last, so it is the one that would answer.
      const newest = all.includes("a publish that opened its change and is not over")
        ? "open"
        : answer._tag === "absent"
          ? "none"
          : answer._tag;
      if (left !== "nothing") {
        const { branch } = yield* leaves(w, at, left);
        const _tag = lease === "loose" ? "branch" : left;
        if (_tag === "branch" || !passing.includes(newest)) expected.push({ _tag, branch });
      }
      const told = expected.map((why) =>
        newest !== "none" && (why._tag === "branch" || why._tag === "leftover")
          ? { ...why, beside: true as const }
          : why,
      );
      const found = yield* w.looks(at.ticket, at.asker, undefined, undefined, lease);
      if (told.length) expect(whyOf(found)).toEqual(inOrder(told));
      else expect(found).toEqual(answer);
      // What kind of host it is changes nothing for a branch that is not ours anyway.
      if (left === "leftover" && lease === "loose") met.add([left, newest, "loose"].join(", "));
      else if (left !== "nothing") {
        met.add([left, newest, all.length ? "with another reason" : "alone"].join(", "));
        for (const each of all) met.add([left, each].join(", "));
        const [older, last] = made.slice(-2).map((each) => reported[each.state]);
        if (last === newest && (older === "closed") !== (last === "closed"))
          met.add(`${left}, older ${older === "closed" ? "closed" : "not closed"}, newest not`);
      }
      if (!stranger) return;
      // A job that does not hold the ticket is told so, whatever else waits, and the host is never asked.
      const asker = (yield* w.job()).deep.id;
      const reads: Read[] = [];
      const meet: Meet = (read) => Effect.sync(() => void reads.push(read));
      expect(yield* w.looks(at.ticket, asker, meet)).toEqual({ _tag: "refused", reason: "denied" });
      expect(reads).toEqual(["records"]);
    }).pipe(local),
  depth(360, 640),
);

it("R2 the law above met every class of branch, change and reason", () => {
  const all = (["leftover", "branch"] as const).flatMap((left) => [
    ...besides.flatMap((state) =>
      ["with another reason", "alone"].map((with_) => [left, state, with_].join(", ")),
    ),
    ...[...waitings, "ending"].map((each) => [left, each].join(", ")),
  ]);
  all.push(...besides.map((state) => `leftover, ${state}, loose`));
  all.push("leftover, older not closed, newest not", "leftover, older closed, newest not");
  expect(all.filter((each) => !met.has(each))).toEqual([]);
});

/** How far a push of the ticket got, and what a look must then say. The writer lives on. */
const pushes = {
  "no push": "absent",
  "a push that waits": "waiting",
  "a push just accepted": "waiting",
  "a push under way": "waiting",
  "a push that is over": "open",
} as const;
type Push = keyof typeof pushes;
// Plants: count every message again; count each accepted wake, or each waiting one; leave out every message of a writer that got a wake.
it.effect.prop(
  "R2 property: a wake of the writer is never waited for, saved before a push or after it, and a push beside it still is",
  {
    push: oneOf(...(Object.keys(pushes) as [Push, ...Push[]])),
    /** The start message, or its host's news later, and each one accepted or still waiting. */
    before: Arbitrary.array(oneOf("accepted", "held"), { maxLength: 2 }),
    after: Arbitrary.array(oneOf("accepted", "held"), { maxLength: 2 }),
    by: oneOf(...senders),
    /** Whether the writer was told where to publish. If not, only its requests say it. */
    told: Arbitrary.schema(Schema.Boolean),
  },
  ({ push, before, after, by, told }) =>
    Effect.gen(function* () {
      const w = yield* world;
      const at = yield* held(w);
      const { now } = at;
      const writer = yield* w.writer("work/wakes", told ? {} : { args: {} });
      for (const how of before) yield* w.wake(writer, now.owner.id)[how];
      const request = w.ask(writer, now[by].id, now.owner.id);
      let commit: CommitId | undefined;
      if (push === "a push that waits") yield* request.held;
      else if (push !== "no push") yield* request.accepted;
      if (push === "a push under way" || push === "a push that is over") {
        yield* request.asked;
        commit = yield* w.commit("work/wakes");
        yield* request.settled(commit);
        const { number } = yield* w.open("work/wakes");
        yield* request.opened(number);
        if (push === "a push that is over") yield* request.pushed(number, commit);
      }
      for (const how of after) yield* w.wake(writer, now.owner.id)[how];
      const found = yield* w.looks(at.ticket, at.asker);
      expect(found._tag).toBe(pushes[push]);
      if (found._tag === "waiting")
        expect(found.why).toEqual([{ _tag: "publishing", writer: writer.name }]);
      if (found._tag === "open") expect(found.commit).toBe(commit);
    }).pipe(local),
  depth(60, 400),
);

const moves = ["held", "accepted", "asked", "committed", "opened", "answered"] as const;
interface Moves {
  readonly by: "the job that asks" | "an earlier job";
  /** Steps that go by before each read, over and over. */
  readonly gaps: readonly number[];
  /** Steps that went by before the first look. */
  readonly start: number;
  /** How far the earlier job got when it was closed, and how long until it is gone. */
  readonly job: readonly number[];
  /** The step the writer is closed after. More than there are: never. */
  readonly ends: number;
}
/** One `propose` that moves on between the reads of four looks. */
const moving = ({ by, gaps, start, job: stages, ends }: Moves) =>
  Effect.gen(function* () {
    const w = yield* world;
    const mine = by === "the job that asks";
    const at = yield* held(w, [mine ? "released" : "ended"]);
    const sender = mine ? at.now : at.jobs[0]!;
    const writer = yield* w.writer("work/moves");
    const request = w.ask(writer, sender.deep.id, sender.owner.id);
    let commit: CommitId = w.root;
    let number = 0;
    let done = 0;
    let closed = mine;
    let writerGone = false;
    /** The request was turned away before anything of it was saved as sent, or its writer was closed before it took it up. */
    let never = false;
    let sent = false;
    const steps: readonly Effect.Effect<unknown, unknown>[] = [
      request.held,
      // The line of `Send.ts` that turns away a send of a closed job, in the transaction that would accept it.
      Effect.suspend(() => {
        if ((mine || !closed) && !writerGone) {
          sent = true;
          return request.accepted;
        }
        never = true;
        return request.denied;
      }),
      Effect.suspend(() => {
        if (!writerGone) return request.asked;
        never = true;
        return Effect.void;
      }),
      Effect.gen(function* () {
        commit = yield* w.commit("work/moves");
        yield* request.settled(commit);
      }),
      Effect.gen(function* () {
        number = (yield* w.open("work/moves")).number;
        yield* request.opened(number);
      }),
      Effect.suspend(() => request.pushed(number, commit)),
    ];
    expect(steps).toHaveLength(moves.length);
    const next = Effect.fnUntraced(function* () {
      const n = done++;
      // The registry's own order: a job that ended closes its steps, then itself, and then lets its name go.
      if (!mine && n === stages[0]) {
        yield* w.endings.closing(sender.owner);
        closed = true;
        // No step of a closed job can send any more.
        if (!sent) never = true;
      }
      if (!mine && n === stages[0]! + stages[1]!) {
        if (!closed) yield* w.endings.closing(sender.owner);
        closed = true;
        yield* w.endings.released(sender.owner);
      }
      if (n < steps.length && !never) yield* steps[n]!;
      if (n === ends) {
        yield* w.endings.closing(writer);
        writerGone = true;
        // Nothing of it was taken up, and now nothing can be.
        if (sent && done <= 2) never = true;
      }
    }, Effect.orDie);
    // The job that asks waits for its own request to be saved. Only an earlier job can still have one that no row tells of.
    for (let n = 0; n < Math.max(start, mine ? 1 : 0); n++) yield* next();
    let reads = 0;
    const meet: Meet = () =>
      Effect.gen(function* () {
        for (let n = gaps[reads++ % gaps.length]!; n > 0; n--) yield* next();
      });
    for (let looks = 0; looks < 4; looks++) {
      const found = yield* w.looks(at.ticket, at.asker, meet);
      if (found._tag === "absent") expect(never, "absent after " + done).toBe(true);
      else expect(["waiting", "open"]).toContain(found._tag);
      if (found._tag === "open") expect(found.commit).toBe(commit);
    }
    while (done < 16) yield* next();
    expect(yield* w.looks(at.ticket, at.asker)).toEqual(
      never
        ? { _tag: "absent" }
        : { _tag: "open", change: number, patchSet: 1, commit, others: [] },
    );
  }).pipe(local);

// Plants: read the rows and the sends in two transactions, or ask the host before the records; call a job that ended `gone`; skip
// `os/pending`, or count its rows for every job; end a request at its `opened` row.
it.effect.prop(
  "R3 property: while one `propose` moves a step at a time between any two reads, no look says `absent`, unless that request can never be made",
  {
    by: oneOf("the job that asks", "an earlier job"),
    gaps: Arbitrary.array(upTo(3), { minLength: 12, maxLength: 24 }),
    start: upTo(6),
    job: Arbitrary.array(upTo(7), { minLength: 2, maxLength: 2 }),
    ends: upTo(9),
  },
  moving,
  depth(200, 500),
);
it.effect(
  "R3 vector: the same with one move alone, before each read in turn, and the writer closed at each step",
  () =>
    Effect.gen(function* () {
      for (const start of [1, 2, 3, 4])
        for (const ends of [1, 2, 3, 4])
          for (const at of [0, 1, 2, 3])
            for (const steps of [1, 2]) {
              const gaps = Array.from({ length: 24 }, (_, read) => (read === at ? steps : 0));
              yield* moving({ by: "the job that asks", gaps, start, job: [0, 0], ends });
            }
    }),
);

// The writer is down, so the send is saved as pending. Once its job is stopped nothing takes it up any more, and its row stays: P4 in `Pause.test.ts`.
// Plants: count the pending rows of every job that held the ticket; count nobody's.
it.effect.prop(
  "R3 property: a send that was still pending when a person stopped its job holds nobody up, also once the writer is back",
  {
    from: oneOf(...senders),
    how: oneOf("stopping", "closing", "released"),
    changes: Arbitrary.array(change, { maxLength: 2 }),
    back: flag,
    again: flag,
  },
  ({ from, how, changes, back, again }) =>
    Effect.gen(function* () {
      const w = yield* world;
      const ticket = yield* w.file();
      const about = yield* w.brief(ticket);
      const first = yield* w.job();
      yield* w.take(first, about);
      const writer = yield* w.writer("work/pending");
      yield* w.exited(writer, { down: true, reason: { _tag: "defect", class: "Stop" } });
      yield* w.ask(writer, first[from].id, first.owner.id).held;
      const waits: Look = {
        _tag: "waiting",
        why: [{ _tag: "publishing", writer: writer.name }],
      };
      expect(yield* w.looks(ticket, first.deep.id)).toEqual(waits);
      yield* w.exited(first.owner);
      yield* w.endings[how](first.owner);
      const now = yield* w.job();
      expect(yield* w.take(now, about)).toMatchObject({ _tag: "held" });
      const expected = yield* story(
        w,
        { ticket, jobs: [first, now], now, asker: now.deep.id },
        changes,
      );
      if (back) yield* writer.rise;
      expect(yield* w.looks(ticket, now.deep.id)).toEqual(expected);
      if (!again) return;
      // The same send by the job that asks can still go through, so it is waited for.
      yield* w.ask(writer, now[from].id, now.owner.id).held;
      expect(yield* w.looks(ticket, now.deep.id)).toEqual(waits);
    }).pipe(local),
  depth(30, 300),
);

const cause = Redacted.make("private");
/** Every way the code host fails a read. */
const failures: Record<string, ReturnType<Meet>> = {
  down: Effect.fail(new Errors.HostUnavailable({ cause })),
  refused: Effect.fail(new Errors.HostRefused({ reason: "grant" })),
  unreadable: Effect.fail(new Errors.HostUnreadable({ cause })),
  "too many": Effect.fail(new Errors.TooMany({ most: 1 })),
  dies: Effect.die("private"),
  gone: Effect.succeed("gone"),
};
/** The reads that can say the thing is gone. A list and a head say so with an answer. */
const canBeGone: readonly Read[] = ["place", "patch set"];

// Plants: turn each host failure into an empty list; read a missing place or patch set as no change; let a failed look keep its waits to itself.
it.effect.prop(
  "R4 property: a host read that fails in any way, at any call, is a wait and never an answer, and the next look answers",
  {
    changes: Arbitrary.array(change, { minLength: 1, maxLength: 2 }),
    // One more branch, to have a read of a head as well.
    left: flag,
    how: oneOf("down", "refused", "unreadable", "too many", "dies", "gone"),
    which: upTo(19),
    also: flag,
  },
  ({ changes, left, how, which, also }) =>
    Effect.gen(function* () {
      const w = yield* world;
      const at = yield* held(w);
      const expected = yield* story(w, at, changes);
      if (left) yield* empty(w, "refused by the host", at.now, "work/left");
      const writer = yield* w.writer("work/also");
      const request = w.ask(writer, at.now.owner.id, at.now.owner.id);
      const reads: Read[] = [];
      const meet: Meet = (read) => Effect.sync(() => void reads.push(read));
      expect(yield* w.looks(at.ticket, at.asker, meet)).toEqual(expected);
      if (left) expect(reads).toContain("head");
      // The first read is the project's own, which the law below is about.
      const fit = reads.flatMap((read, n) =>
        n > 0 && (how !== "gone" || canBeGone.includes(read)) ? [n] : [],
      );
      const bad = fit[which % fit.length]!;
      if (also) yield* request.accepted;
      let made = 0;
      const failing: Meet = () =>
        Effect.suspend(() => (made++ === bad ? failures[how]! : Effect.void));
      const found = yield* w.looks(at.ticket, at.asker, failing);
      expect(made).toBe(bad + 1);
      expect(whyOf(found)).toEqual(
        inOrder([
          { _tag: "host" },
          ...(also ? ([{ _tag: "publishing", writer: writer.name }] as const) : []),
        ]),
      );
      yield* request.accepted;
      yield* request.turnedAway;
      expect(yield* w.looks(at.ticket, at.asker)).toEqual(expected);
    }).pipe(local),
  depth(40, 400),
);

const lost = new StorageFailed({ cause });
/** What goes wrong with the project's records: the whole read, or one stream that the look needs. */
const streams = ["reservations/", "processes/", "os/sends", "os/pending", "os/branch-outcomes"];

// Plants: end the step when a read fails; read a stream that cannot be read as an empty one; pass over a publish
// that has no saved send.
it.effect.prop(
  "R4 property: the project's own records that cannot be read are a wait too, and never an answer or an end",
  {
    changes: Arbitrary.array(change, { maxLength: 2 }),
    how: oneOf("fails", "dies", "a bad row"),
    where: upTo(streams.length - 1),
  },
  ({ changes, how, where }) =>
    Effect.gen(function* () {
      const w = yield* world;
      const at = yield* held(w);
      const expected = yield* story(w, at, changes);
      const writer = yield* w.writer("work/held");
      const request = w.ask(writer, at.now.owner.id, at.now.owner.id);
      yield* request.held;
      yield* request.denied;
      const reads: Read[] = [];
      const meet: Meet = (read) => Effect.sync(() => void reads.push(read));
      const broken = Ledger.of({
        ...w.ledger,
        transaction: (step) =>
          how === "fails"
            ? Effect.fail(lost)
            : w.ledger.transaction((tx) =>
                step({
                  ...tx,
                  read: (stream, ...more) => {
                    if (!stream.startsWith(streams[where]!)) return tx.read(stream, ...more);
                    if (how === "dies") throw new Error("private");
                    const page = tx.read(stream, ...more);
                    return {
                      ...page,
                      entries: page.entries.map((row) => ({ ...row, body: "?" })),
                    };
                  },
                }),
              ),
      });
      // With no change nothing was published, so there is no row to spoil.
      const none = where === streams.length - 1 && changes.length === 0 && how === "a bad row";
      const found = yield* w.looks(at.ticket, at.asker, meet, broken);
      if (!none) expect(found).toEqual({ _tag: "waiting", why: [{ _tag: "records" }] });
      if (!none) expect(reads).toEqual(["records"]);
      expect(yield* w.looks(at.ticket, at.asker)).toEqual(expected);
      // A publish that no saved send tells of: nobody can say whose it is.
      const unsent = yield* w.writer("work/unsent");
      yield* w.ask(unsent, at.now.owner.id, at.now.owner.id).asked;
      expect(yield* w.looks(at.ticket, at.asker)).toEqual({
        _tag: "waiting",
        why: [{ _tag: "records" }],
      });
    }).pipe(local),
  depth(40, 400),
);

const ends = ["absent", "open", "queued", "merged", "closed", "denied", "invalid"] as const;
const isBrief = Schema.is(brief);
// Plants: emit an event on a wait; make one event not final; tell the refusal as `closed`.
it.effect.prop(
  "R6 the installed program publishes one ending and no other word, across every restart of its journal",
  {
    waits: upTo(3),
    end: oneOf(...ends),
    lives: Arbitrary.array(upTo(2), { minLength: 1, maxLength: 3 }),
    about: Arbitrary.schema(brief),
  },
  ({ waits, end, lives, about }) =>
    Effect.gen(function* () {
      const name = "/packs/fabrika/work/read_change_request";
      const { declaration, implementation } = reader;
      const program = yield* Effect.fromResult(
        Program.bind({ declaration, implementation }, { name }),
      );
      const commit = commitOf(0xc1);
      const at = { change: 3, patchSet: 1, commit, others: [] };
      const last: Look =
        end === "absent"
          ? { _tag: end }
          : end === "denied" || end === "invalid"
            ? { _tag: "refused", reason: end }
            : { _tag: end, ...at };
      const looks: Look[] = [
        ...Array.from({ length: waits }, (_, change): Look => ({
          _tag: "waiting",
          why: [{ _tag: "missing", change: change + 1 }],
        })),
        last,
      ];
      const calls: Parameters<reader.Follow["Service"]["call"]>[0][] = [];
      const id = Program.DeliveryId.make("asked");
      const asking = Program.deliver({ _tag: "read", data: { brief: about } } as const, { id });
      /** One life of the process: its question, or this many answers of the host to the last thing it asked. */
      const life = (count: number | "asked") =>
        Stream.fromIterable(count === "asked" ? [asking] : Array.from({ length: count })).pipe(
          Stream.rechunk(1),
          Stream.map((given) => {
            if (given) return asking;
            const look = looks.shift() ?? last;
            const data = Tool.succeed(calls.at(-1)!.token, { id, look });
            return { _tag: "@followed", data } as const;
          }),
          program(),
          Stream.runDrain,
          Effect.provideService(reader.Follow, {
            contract: reader.follow,
            call: (input) => Effect.sync(() => void calls.push(input)),
          }),
        );
      const told = Effect.gen(function* () {
        for (const count of ["asked", ...lives, looks.length, 1] as const) yield* life(count);
      });
      const { events } = yield* runWithJournal(name, told);
      if (last._tag === "refused")
        expect(events).toEqual([{ _tag: "ended", reason: { _tag: "defect", class: "Refused" } }]);
      else {
        const [event, ...more] = Schema.decodeUnknownSync(Schema.Array(Schema.JsonObject))(events);
        expect(more).toEqual([]);
        expect(event).toMatchObject({ _tag: "ending", name: last._tag });
        if (last._tag !== "absent" && last._tag !== "closed")
          expect(event).toMatchObject({ data: { commit } });
        if (last._tag === "absent")
          expect(isBrief((event!["data"] as Schema.JsonObject)["brief"])).toBe(true);
      }
      // A restart asks the open question again under its own token, and never one that has its answer.
      expect(new Set(calls.map(({ token }) => token.id)).size).toBe(waits + 1);
    }),
  depth(20, 150),
);

const makers = [
  ...["now", "earlier"].flatMap((job) => senders.map((from) => job + " " + from)),
  "another ticket's job",
  "a job of another kind of work",
  "a stranger that names our job",
] as const;

// Plants: trust the job in the text; count only the requests of the present holder, or only its own script's; skip the check of the holder.
it.effect.prop(
  "R5 property: the work of every job that held the ticket counts, by who sent it, and the work of nobody else does",
  {
    maker: Arbitrary.schema(Schema.Literals(makers)),
    asker: oneOf("owner", "helper", "deep", "earlier job", "another ticket's job", "other work"),
    state: oneOf(...states),
  },
  ({ maker, asker, state }) =>
    Effect.gen(function* () {
      const w = yield* world;
      const at = yield* held(w, ["closing", "released"]);
      const other = yield* held(w, []);
      const translate = yield* w.job("translate");
      yield* w.take(translate, yield* w.brief(at.ticket));
      const [when, from] = maker.split(" ");
      const known = when === "now" ? at.now : at.jobs[0]!;
      const counts = when === "now" || when === "earlier";
      const job = counts
        ? known
        : maker === "another ticket's job"
          ? other.now
          : maker === "a job of another kind of work"
            ? translate
            : { ...other.now, named: at.now.owner.id };
      const answer = yield* story(w, { ...at, jobs: [job] }, [
        { state, by: 0, from: Math.max(0, senders.indexOf(from as never)), again: false },
      ]);
      const asks = {
        owner: at.now.owner.id,
        helper: at.now.helper.id,
        deep: at.now.deep.id,
        "earlier job": at.jobs[1]!.deep.id,
        "another ticket's job": other.asker,
        "other work": translate.deep.id,
      }[asker];
      const holds = asker === "owner" || asker === "helper" || asker === "deep";
      expect(yield* w.looks(at.ticket, asks)).toEqual(
        !holds ? { _tag: "refused", reason: "denied" } : counts ? answer : { _tag: "absent" },
      );
    }).pipe(local),
  depth(30, 300),
);

const did = ["nothing", "refused first", "asked", "opened", "pushed", "under way"] as const;
type Did = (typeof did)[number];
/** Whether a request that got this far may have written to the branch. */
const wrote = (what: Did) => what !== "nothing" && what !== "refused first";
/** Whose change stood beside a branch that an earlier job of ours left, by what the rows say. */
const whose = ["ours", "another ticket's", "both", "opened by hand", "none"] as const;
const stood = new Set<string>();

// Plants: take every change on the branch for ours; leave a foreign change out also when we wrote there; trust the job in the text; answer
// while another ticket's request on our branch is under way. Of S3 in https://github.com/kamp-us/tea-fabrika/issues/4595: pass over the left branch
// beside another ticket's change; wait for it beside one that a person opened by hand.
it.effect.prop(
  "R5 property: a change is told only when no other ticket wrote it, and one that two tickets wrote ends the step",
  {
    ours: oneOf("refused first", "refused first", "asked", "opened", "pushed", "under way"),
    theirs: oneOf(...did),
    // Another ticket's job by its own word only: the request came from elsewhere, so it proves nothing.
    proven: Arbitrary.schema(Schema.Literals([true, true, true, false])),
    exists: flag,
    waits: flag,
    oursFirst: flag,
    /** An earlier job of ours also left a branch with only our own commits. */
    left: oneOf("no", "no", "yes"),
  },
  ({ ours, theirs, proven, exists, waits, oursFirst, left }) =>
    Effect.gen(function* () {
      const w = yield* world;
      const at = yield* held(w);
      const other = yield* held(w, []);
      const elsewhere = yield* w.job();
      const branch = "work/shared";
      const writers = { ours: yield* w.writer(branch), theirs: yield* w.writer(branch) };
      const commit = yield* w.commit(branch);
      const number = exists ? (yield* w.open(branch)).number : 0;
      const run = Effect.fnUntraced(function* (who: "ours" | "theirs", what: Did) {
        if (what === "nothing") return;
        const { owner, deep } = who === "ours" ? at.now : other.now;
        const issuer = who === "ours" || proven ? deep.id : elsewhere.deep.id;
        const request = w.ask(writers[who], issuer, owner.id);
        yield* request.accepted;
        if (what === "refused first") return yield* request.turnedAway;
        yield* request.asked;
        if (what === "under way") return;
        if (exists && what === "opened") yield* request.opened(number);
        if (exists && what === "pushed") yield* request.pushed(number, commit);
        else yield* request.refused;
      });
      const both = [run("ours", ours), run("theirs", theirs)];
      for (const each of oursFirst ? both : both.toReversed()) yield* each;
      const expected: Why[] = [];
      if (waits) expected.push(yield* reasons["a request just accepted"](w, at));
      if (ours === "under way") expected.push({ _tag: "publishing", writer: writers.ours.name });
      const made = (what: Did) => exists && (what === "opened" || what === "pushed");
      const foreign = proven && made(theirs);
      // Nobody's yet: the one under way may turn out to have made it.
      const open = exists && !foreign && !made(ours);
      if (theirs === "under way" && (wrote(ours) || open))
        expected.push({ _tag: "publishing", writer: writers.theirs.name });
      if (!exists && !(proven && wrote(theirs))) expected.push({ _tag: "branch", branch });
      if (left === "yes") {
        const why = yield* leaves(w, at, "leftover");
        // It is passed over beside a change that would answer, so not beside one that another ticket wrote, alone or with us.
        if (!exists || foreign) expected.push(why);
        const by = foreign ? (made(ours) ? "both" : "another ticket's") : undefined;
        stood.add(!exists ? "none" : (by ?? (made(ours) ? "ours" : "opened by hand")));
      }
      const found = yield* w.looks(at.ticket, at.asker);
      if (expected.length) return expect(whyOf(found)).toEqual(inOrder(expected));
      const shared = foreign || !exists;
      expect(found).toEqual(
        !shared
          ? { _tag: "open", change: number, patchSet: 1, commit, others: [] }
          : wrote(ours)
            ? { _tag: "refused", reason: "invalid" }
            : { _tag: "absent" },
      );
    }).pipe(local),
  depth(120, 600),
);
it("R5 the law above met every kind of change beside a branch that was left", () => {
  expect(whose.filter((each) => !stood.has(each))).toEqual([]);
});

/** How far a request got under the repository's former name, and what that leaves for the ticket. */
const elsewhere = {
  pending: "waits",
  accepted: "waits until its writer is gone",
  "turned away": "nothing",
  "refused by its own writer": "nothing",
  asked: "waits",
  committed: "waits",
  opened: "waits",
  refused: "may have left work",
  pushed: "may have left work",
} as const;
type Elsewhere = keyof typeof elsewhere;

// Plants: read the publish rows of today's name alone; pass over a request under another name; end the step before the waits; end it for one that
// wrote nothing, or for another ticket's.
it.effect.prop(
  "R5 property: a request of the ticket under another repository name is waited for, and ends the step once it may have left work there",
  {
    stage: oneOf(...(Object.keys(elsewhere) as [Elsewhere, ...Elsewhere[]])),
    ours: Arbitrary.schema(Schema.Literals([true, true, true, false])),
    by: upTo(1),
    from: oneOf(...senders),
    gone: flag,
    sameBranch: flag,
    waits: flag,
    changes: Arbitrary.array(change, { maxLength: 2 }),
  },
  ({ stage, ours, by, from, gone, sameBranch, waits, changes }) =>
    Effect.gen(function* () {
      const w = yield* world;
      const at = yield* held(w);
      const other = yield* held(w, []);
      const answer = yield* story(w, at, changes);
      const writer = yield* w.writer(sameBranch ? "work/0" : "work/former", {
        repository: "local/former",
      });
      // An earlier job that is gone has no pending send that counts: that is the law above.
      const job = ours ? (stage === "pending" ? at.now : at.jobs[by]!) : other.now;
      const request = w.ask(writer, job[from].id, job.owner.id);
      if (stage === "pending") yield* request.held;
      else yield* request.accepted;
      if (stage === "turned away") yield* request.turnedAway;
      if (stage === "refused by its own writer") yield* request.refusedAlone;
      if (["asked", "committed", "opened", "refused", "pushed"].includes(stage))
        yield* request.asked;
      if (["committed", "opened", "pushed"].includes(stage)) yield* request.settled(w.root);
      if (stage === "opened" || stage === "pushed") yield* request.opened(14);
      if (stage === "refused") yield* request.refused;
      if (stage === "pushed") yield* request.pushed(14, w.root);
      if (gone) {
        yield* w.endings.closing(writer);
        yield* w.endings.released(writer);
      }
      const expected: Why[] = [];
      if (waits) expected.push(yield* reasons["a request just accepted"](w, at));
      const leaves = ours ? elsewhere[stage] : "nothing";
      if (leaves === "waits" || (leaves === "waits until its writer is gone" && !gone))
        expected.push({ _tag: "publishing", writer: writer.name });
      const found = yield* w.looks(at.ticket, at.asker);
      if (expected.length) return expect(whyOf(found)).toEqual(inOrder(expected));
      expect(found).toEqual(
        leaves === "may have left work" ? { _tag: "refused", reason: "invalid" } : answer,
      );
    }).pipe(local),
  depth(60, 400),
);

// Plant: fold the reservations again for each job.
it.effect.prop(
  "R9 one look reads the project's reservations once, however many jobs held the ticket and published",
  { jobs: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 }))) },
  ({ jobs }) =>
    Effect.gen(function* () {
      const w = yield* world;
      const at = yield* held(
        w,
        Array.from({ length: jobs - 1 }, () => "released"),
      );
      const told = at.jobs.map((_, by) => ({ state: "open", by, from: 0, again: false }) as const);
      const expected = yield* story(w, at, told);
      let reads = 0;
      const counted = Ledger.of({
        ...w.ledger,
        transaction: (step) =>
          w.ledger.transaction((tx) =>
            step({
              ...tx,
              // A long stream comes in pages, so only a read from its first row counts.
              read: (stream, after, ...more) => {
                if (stream.startsWith("reservations/") && !after) reads++;
                return tx.read(stream, after, ...more);
              },
            }),
          ),
      });
      expect(yield* w.looks(at.ticket, at.asker, undefined, counted)).toEqual(expected);
      expect(reads).toBe(1);
    }).pipe(local),
  depth(10, 60),
);

const stages = [
  "held",
  "accepted",
  "turned away",
  "asked",
  "settled",
  "opened",
  "pushed",
  "refused",
] as const;
const kinds = ["now", "earlier", "another ticket", "no ticket", "another job's name"] as const;
/** One request of a writer that was not told where it publishes. */
const Unnamed = Schema.Struct({
  stage: Schema.Literals(stages),
  who: Schema.Literals(["now", "now", ...kinds]),
  from: within(2),
  /** Its writer took a branch before, for a ticket that its job held then. */
  claimed: Schema.Boolean,
  /** What the host has under the name when the request itself made nothing. */
  host: Schema.Literals(["nothing", "branch", "change"]),
  gone: Schema.Boolean,
  /** Its job takes one more ticket, before it asks or after. */
  more: Schema.Literals(["no", "before", "after"]),
});
/** Plays these requests, with writers that were told everything or that saved `args`, and looks. */
const played = (told: readonly (typeof Unnamed.Type)[], args?: Schema.JsonObject | null) =>
  Effect.gen(function* () {
    const w = yield* world;
    const at = yield* held(w);
    const other = yield* held(w, []);
    const free = yield* w.job();
    /** The ticket that each job took last. */
    const newest = { now: at.ticket, earlier: at.ticket, other: other.ticket };
    for (const { stage, who, from, claimed, host, gone, more } of told) {
      const job =
        { "another ticket": other.now, "no ticket": free, earlier: at.jobs[0]! }[who as string] ??
        at.now;
      const of = who === "another ticket" ? "other" : who === "earlier" ? "earlier" : "now";
      const takesMore = more !== "no" && (who === "now" || who === "another ticket");
      const next = takesMore ? yield* w.file() : 0;
      const take = Effect.gen(function* () {
        expect(yield* w.take(job, yield* w.brief(next))).toMatchObject({ _tag: "held" });
      });
      if (takesMore && more === "before") {
        yield* take;
        newest[of] = next;
      }
      const ticket = newest[of];
      const isNamed = claimed || (who !== "no ticket" && who !== "another job's name");
      const nameOf = (id: string) =>
        !isNamed
          ? // The app refuses it before any write, as it does a branch that is no name.
            "a branch..with no name"
          : claimed
            ? "fabrikalfa/99-" + id.slice(0, 8)
            : `fabrikalfa/${ticket}-${id.slice(0, 8)}`;
      const writer = yield* w.writer(nameOf, args === undefined ? {} : { args });
      const { branch } = writer;
      if (claimed) yield* writer.claims(branch);
      const ask = w.ask(
        writer,
        job[senders[from]!].id,
        who === "another job's name" ? other.now.owner.id : job.owner.id,
      );
      const far = isNamed ? stages.indexOf(stage) : Math.min(stages.indexOf(stage), 2);
      if (far === 0) yield* ask.held;
      else yield* ask.accepted;
      if (takesMore && more === "after") {
        yield* take;
        newest[of] = next;
      }
      if (far === 2) yield* ask.turnedAway;
      if (far > 2) yield* ask.asked;
      if (far > 3 && stage !== "refused") {
        const commit = yield* w.commit(branch);
        yield* ask.settled(commit);
        if (far > 4) {
          const { number } = yield* w.open(branch);
          yield* ask.opened(number);
          if (stage === "pushed") yield* ask.pushed(number, commit);
        }
      } else if (isNamed && host !== "nothing") {
        yield* w.commit(branch);
        if (host === "change") yield* w.open(branch);
      }
      if (stage === "refused" && isNamed) yield* ask.refused;
      if (gone) {
        yield* w.endings.closing(writer);
        yield* w.endings.released(writer);
      }
    }
    return yield* w.looks(at.ticket, at.asker);
  }).pipe(local);

// N2 of https://github.com/kamp-us/tea-fabrika/issues/3833. Plants: need both words in what a writer was started with; name the branch anew over a
// claim; name it after the ticket that its job holds now; pass over a request that has no saved row yet.
it.effect.prop(
  "N2 property: a look says the same of writers that were told nothing as of the same writers told the names the app gives, at every stage of their requests",
  {
    told: Arbitrary.array(Arbitrary.schema(Unnamed), { minLength: 1, maxLength: 3 }),
    args: Arbitrary.schema(
      Schema.Literals(["no arguments", "none saved", "a target", "a repository"]),
    ),
  },
  ({ told, args }) =>
    Effect.gen(function* () {
      const saved = {
        "no arguments": {},
        "none saved": null,
        "a target": { target: "main" },
        "a repository": { repository },
      }[args];
      expect(yield* played(told, saved)).toEqual(yield* played(told));
    }),
  depth(60, 400),
);

// Plant: turn a request whose message is not there into one with no branch.
it.effect(
  "N2 scenario: a request of an unnamed writer that did not write yet is waited for, one turned away shows the branch that is there, and one whose message cannot be found is a wait",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const at = yield* held(w);
      const nameOf = (id: string) => `fabrikalfa/${at.ticket}-${id.slice(0, 8)}`;
      const writer = yield* w.writer(nameOf, { args: {} });
      const request = w.ask(writer, at.now.deep.id, at.now.owner.id);
      yield* request.accepted;
      const coming: Look = { _tag: "waiting", why: [{ _tag: "publishing", writer: writer.name }] };
      expect(yield* w.looks(at.ticket, at.asker)).toEqual(coming);
      yield* request.turnedAway;
      expect(yield* w.looks(at.ticket, at.asker)).toEqual({ _tag: "absent" });
      const commit = yield* w.commit(writer.branch);
      expect(yield* w.looks(at.ticket, at.asker)).toEqual({
        _tag: "waiting",
        why: [{ _tag: "branch", branch: writer.branch }],
      });
      const { number } = yield* w.open(writer.branch);
      const open: Look = { _tag: "open", change: number, patchSet: 1, commit, others: [] };
      expect(yield* w.looks(at.ticket, at.asker)).toEqual(open);
      // The message is saved with the send, so a send without one is a record that does not read.
      const lost = w.ask(yield* w.writer(nameOf, { args: {} }), at.now.deep.id, at.now.owner.id);
      yield* lost.sent;
      expect(yield* w.looks(at.ticket, at.asker)).toEqual({
        _tag: "waiting",
        why: [{ _tag: "records" }],
      });
    }).pipe(local),
);
