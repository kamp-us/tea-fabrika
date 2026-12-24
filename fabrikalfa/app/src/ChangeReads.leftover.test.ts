// S2 and S4 of https://github.com/kamp-us/tea-fabrika/issues/4595: a branch that a stopped job left with no change request. When a look may
// say that every commit on it is ours, and what the host's log says of it. What a look answers beside a change is law R2 in `ChangeReads.test.ts`.
import { formatWithOptions } from "node:util";

import { expect, it } from "@effect/vitest";
import { Errors } from "@kalfa/codehost";
import * as changerequest from "@kalfa/fabrika/changerequest";
import type { Why } from "@kalfa/fabrika/work/read_change_request";
import * as reader from "@kalfa/fabrika/work/read_change_request";
import type { CommitId } from "@kalfa/git/CommitId";
import { Change, Membership, Signed } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { RemoteLedger } from "@kalfa/ledger";
import { BranchHosts, ChangeHosts, QueueHosts, SendFailed, Tree } from "@kalfa/os";
import { Program, Tool } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Console, Context, Duration, Effect, Logger, Redacted, Schema } from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import { type Meet, type World, world } from "./ChangeReads.test-support.ts";
import { installChangeReads } from "./ChangeReads.ts";
import { key as keyOf } from "./CI.test-support.ts";
import { repository } from "./Merges.test-support.ts";
import { project } from "./Tracker.test-support.ts";

const depth = (fast: number, full: number) => ({
  arbitrary: { seed: 4595, runs: runsFor({ fast, full }) },
});
const oneOf = <const A extends string>(...all: readonly [A, ...A[]]) =>
  Arbitrary.schema(Schema.Literals(all));
const flag = Arbitrary.schema(Schema.Boolean);
const from = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
const local = <A, E>(effect: Effect.Effect<A, E, Effect.Services<typeof world>>) =>
  effect.pipe(Effect.scoped, Effect.provide(Digest.layerWebCrypto));

/** A ticket, the job that held it and is gone, and the one that holds it now. */
const stopped = Effect.fnUntraced(function* (w: World) {
  const ticket = yield* w.file();
  const about = yield* w.brief(ticket);
  const take = Effect.gen(function* () {
    const job = yield* w.job();
    expect(yield* w.take(job, about)).toMatchObject({ _tag: "held" });
    return job;
  });
  const before = yield* take;
  for (const end of ["ended", "closing", "released"] as const) yield* w.endings[end](before.owner);
  return { ticket, about, before, now: yield* take };
});

const people = [
  "nothing",
  "moved it back",
  "moved it to the start",
  "a commit on top",
  "our last commit once more on top",
  "a commit below",
  "rebased",
  "other words",
  "more words after ours",
  "other files",
  "squashed",
  "squashed with our last words",
  "one left out",
  "our first push left out",
  "two in another order",
  "merged",
  "a merge with our words and files",
] as const;
type Person = (typeof people)[number];
/** Everything that S2 must meet at least once. */
const met = new Set<string>();
const classes = [
  ...people.map((each) => "person: " + each),
  ...[1, 2, 3, 4].map((n) => "commits: " + n),
  ...["none", "some", "all"].flatMap((each) => ["landed: " + each, "settled: " + each]),
  "one push",
  "two pushes",
  "two commits that hold the same",
  "made by us",
  "taken over",
  "taken over with no commit",
  "answered",
  "no answer",
  "no text",
  "host down",
  "pushed to another branch",
  "loose host, all ours",
  "loose host, a person's commit too",
];

// Plants: trust the last settled commit alone; pass over the parent, the tree or the words of a commit; take a commit with two parents; take a branch
// that was taken over; compare only how a message begins; take the pushes of the ticket's other branches for this one; take one with no commit of ours; take our commits in any order, or with one left out; take a push that does not stand on its own
// parent; stop at
// the first of two commits that hold the same; go by the commits also on a host that cannot promise where a branch moves from.
it.effect.prop(
  "S2 property: a branch without a change is a leftover only when each commit on it is one that a push of ours made, back to where that push began",
  {
    commits: from(1, 4),
    /** How many of them never landed. */
    missing: oneOf("none", "none", "one", "two", "all"),
    settled: oneOf("none", "some", "all"),
    two: flag,
    /** The third commit has the files and the message of the first, so neither can be told from what it holds alone. */
    twins: flag,
    /** Whether a person made the branch and a push of ours took it over. */
    taken: oneOf("no", "no", "no", "yes"),
    /** The project saved our push to another branch of the ticket, and only a push of nothing to this one. */
    elsewhere: oneOf("no", "no", "no", "no", "yes"),
    // Those that few draws of commits fit come more than once.
    person: oneOf(
      ...(["nothing", "nothing", "nothing", "nothing"] as const),
      ...([
        "one left out",
        "one left out",
        "our first push left out",
        "two in another order",
      ] as const),
      ...people,
    ),
    answered: oneOf("yes", "yes", "no"),
    /** One read of a commit that goes wrong, and which one. */
    fault: oneOf("none", "none", "none", "no text", "host down"),
    at: from(0, 3),
    lease: oneOf("exact", "exact", "exact", "loose"),
  },
  ({
    commits,
    missing,
    settled,
    two,
    twins,
    taken,
    elsewhere,
    person,
    answered,
    fault,
    at,
    lease,
  }) =>
    Effect.gen(function* () {
      const w = yield* world;
      const { ticket, before, now } = yield* stopped(w);
      const branch = "work/left";
      const isTaken = taken === "yes";
      const isElsewhere = elsewhere === "yes";
      const theirs = yield* w.write({ parents: [w.root], message: "theirs" });
      const base = isTaken ? theirs.id : w.root;
      if (isTaken) yield* w.point(branch, base);

      // What the bot makes of the edit, one commit on the other. The last ones may never reach the branch.
      const made: Effect.Success<ReturnType<World["write"]>>[] = [];
      for (let n = 1; n <= commits; n++) {
        const { tree, message } = (n === 3 && twins && made[0]) || { message: "work " + n };
        const on = made.at(-1)?.id ?? base;
        made.push(yield* w.write({ parents: [on], message, ...(tree ? { tree } : {}) }));
      }
      const landed = Math.max(0, commits - { none: 0, one: 1, two: 2, all: commits }[missing]);
      const known = { none: 0, some: Math.floor(landed / 2), all: landed }[settled];
      if (isElsewhere) {
        const nothing = w.ask(yield* w.writer(branch), before.deep.id, before.owner.id);
        yield* nothing.accepted;
        yield* nothing.askedOn("new", base);
        yield* nothing.refused;
      }
      const writer = yield* w.writer(isElsewhere ? "work/other" : branch);
      const ask = (some: typeof made) =>
        w.ask(
          writer,
          before.deep.id,
          before.owner.id,
          some.map(({ tree, message }) => ({ tree, message })),
        );
      // A push goes on where the one before it ended, so it comes only once all of that one is there.
      const cut =
        two && commits > 1 && landed >= Math.floor(commits / 2) ? Math.floor(commits / 2) : 0;
      const parts = [
        ...(isTaken ? [[]] : []),
        ...(cut ? [made.slice(0, cut), made.slice(cut)] : isTaken && landed === 0 ? [] : [made]),
      ];
      let sent = 0;
      for (const [n, part] of parts.entries()) {
        const request = ask(part);
        yield* request.accepted;
        const isFirst = n === 0 && !isTaken;
        yield* request.askedOn(isFirst ? "new" : "held", made[sent - 1]?.id ?? base);
        for (const [step, { id }] of part.entries())
          if (sent + step < known) yield* request.settled(id, step + 1);
        sent += part.length;
        if (n < parts.length - 1 || answered === "yes") yield* request.refused;
      }
      const last = made[landed - 1];
      if (last) yield* w.point(branch, last.id);

      // ---- what a person did to it since
      const parentOf = (n: number) => made[n - 1]?.id ?? base;
      const there = made.slice(0, landed);
      const again = Effect.fnUntraced(function* (on: CommitId, sameFiles = true, these = there) {
        let head = on;
        for (const { tree, message } of these)
          head = (yield* w.write({ parents: [head], message, ...(sameFiles ? { tree } : {}) })).id;
        return head;
      });
      const fits =
        last !== undefined &&
        // On the start, that one is our first commit again.
        (person !== "squashed with our last words" || !twins || landed !== 3) &&
        (!["moved it back", "squashed with our last words", "two in another order"].includes(
          person,
        ) ||
          landed > 1) &&
        (person !== "one left out" || landed > 2) &&
        (person !== "our first push left out" || (cut > 0 && landed > cut)) &&
        (person !== "our last commit once more on top" || landed === commits);
      const did: Person = fits ? person : "nothing";
      if (last && did !== "nothing") {
        const { id, tree, message } = last;
        const mine = yield* w.write({ parents: [base], message: "mine" });
        const parent = parentOf(landed - 1);
        const to = {
          "moved it back": Effect.succeed(parent),
          "moved it to the start": Effect.succeed(base),
          "a commit on top": w.write({ parents: [id], message: "mine" }),
          "our last commit once more on top": w.write({ parents: [id], tree, message }),
          "a commit below": again(mine.id),
          rebased: again(mine.id, false),
          "other words": w.write({ parents: [parent], tree, message: "mine" }),
          "more words after ours": w.write({
            parents: [parent],
            tree,
            message: message + ", and mine",
          }),
          "other files": w.write({ parents: [parent], message }),
          squashed: w.write({ parents: [base], tree, message: "all of it" }),
          "squashed with our last words": w.write({ parents: [base], tree, message }),
          // The last one stays, so the files on the branch are the ones we made.
          "one left out": again(base, true, there.toSpliced(at % (landed - 1), 1)),
          "our first push left out": again(base, true, there.slice(cut)),
          "two in another order": again(base, true, [
            ...there.slice(0, -2),
            ...there.slice(-2).toReversed(),
          ]),
          merged: w.write({ parents: [id, mine.id], message: "merge" }),
          "a merge with our words and files": w.write({
            parents: [parent, mine.id],
            tree,
            message,
          }),
        }[did];
        const head = yield* to as Effect.Effect<CommitId | { readonly id: CommitId }, unknown>;
        yield* w.point(branch, typeof head === "string" ? head : head.id);
      }

      // ---- the look, with one bad read
      const left = did === "moved it back" ? landed - 1 : landed;
      const fitsOurs = !isTaken && (did === "nothing" || did === "moved it back") && left > 0;
      const isWhole = fitsOurs && !isElsewhere;
      const isOurs = isWhole && lease === "exact";
      let reads = 0;
      let asked = 0;
      let isHit = false;
      const meet: Meet = (read) =>
        Effect.suspend((): ReturnType<Meet> => {
          if (read === "commit") asked++;
          if (read !== "commit" || fault === "none" || reads++ !== at) return Effect.void;
          isHit = true;
          return fault === "no text"
            ? Effect.succeed("gone")
            : Effect.fail(new Errors.HostUnavailable({ cause: Redacted.make("private") }));
        });
      const found = yield* w.looks(ticket, now.deep.id, meet, undefined, lease);
      if (lease === "loose") expect(asked).toBe(0);
      const why: Why[] = [];
      if (answered === "no") why.push({ _tag: "publishing", writer: writer.name });
      if (isHit && fault === "host down") why.unshift({ _tag: "host" });
      else if (landed || isTaken)
        why.push(isOurs && !isHit ? { _tag: "leftover", branch } : { _tag: "branch", branch });
      expect(found).toEqual(why.length ? { _tag: "waiting", why } : { _tag: "absent" });
      // Each commit of ours is read once. Where somebody else's comes first, the walk may stop before the bad read.
      if (isOurs && fault !== "none") expect(isHit).toBe(at < left);

      if (lease === "loose") {
        if (isWhole) met.add("loose host, all ours");
        else if (landed && !isTaken && !isElsewhere) met.add("loose host, a person's commit too");
      } else if (isElsewhere) {
        if (fitsOurs) met.add("pushed to another branch");
      } else if (isHit) met.add(fault);
      else {
        met.add("person: " + did).add("commits: " + commits);
        met.add("landed: " + (landed === commits ? "all" : landed ? "some" : "none"));
        if (landed) met.add("settled: " + (known === landed ? "all" : known ? "some" : "none"));
        if (isOurs && twins && left > 2) met.add("two commits that hold the same");
        met.add(cut ? "two pushes" : "one push").add(answered === "yes" ? "answered" : "no answer");
        met.add(!isTaken ? "made by us" : landed ? "taken over" : "taken over with no commit");
      }
    }).pipe(local),
  depth(360, 1000),
);
it("S2 the law above met every class of branch", () => {
  expect(classes.filter((each) => !met.has(each))).toEqual([]);
});

/** Makes the person of every row here a member of the project, so an answer may reach what they asked. */
const joins = Effect.fnUntraced(function* ({ ledger, origin }: World) {
  const [sender] = origin.senders;
  if (sender._tag !== "command") return yield* Effect.die(sender);
  const { key, actsFor: human } = sender;
  const [device, sheet] = [yield* keyOf("device"), yield* keyOf("sheet")];
  const members = yield* Membership.make.pipe(
    Effect.provide(Identity.layer),
    Effect.provideService(RemoteLedger, ledger),
  );
  for (const change of [
    Change.Created.make({ project, human, device: device.key, sheet: sheet.key }),
    Change.Granted.make({ project, key, kind: "command" }),
  ])
    yield* members.submit(yield* Signed.make(change, device));
});
/** The next look comes, and what it hashes gets the real time that takes. */
const passing = TestClock.adjust("1 second").pipe(
  Effect.andThen(TestClock.withLive(Effect.sleep("1 millis"))),
);
const states = ["none", "open", "queued", "merged", "closed"] as const;
const told = new Set<string>();
/** The real installer, with a pack that holds the two programs it asks for. The reader is a step of the job that holds the ticket. */
const installed = Effect.fnUntraced(function* (w: World, version: string) {
  const programs = {
    read_change_request: { ...reader, name: "/packs/fabrika/work/pickup", version },
    changerequest: { ...changerequest, name: "/packs/fabrika/changerequest", version: "installed" },
  };
  const pack = {
    inspect: (_path: string, name: keyof typeof programs) =>
      Effect.succeed({ name, read: { project, computer: "local" } }),
    resolve: ({ name }: { readonly name: keyof typeof programs }) =>
      Effect.succeed({
        ...programs[name],
        program: name === "changerequest" ? w.writes : undefined,
      }),
  };
  return yield* installChangeReads(pack as never, { repository, poll: Duration.seconds(1) }).pipe(
    Effect.provideContext(
      w.hosts(() => Effect.void) as Context.Context<BranchHosts | ChangeHosts | QueueHosts>,
    ),
    // The pack above reads no file.
    Effect.provideService(Tree, {} as never),
  );
});

// Plants: put the names back inside `look`; name the branches of one tag alone; log nothing when a change answers; log before the answer is through; log
// also when the answer was not taken.
it.effect.prop(
  "S4 property: the host's own log line prints the name of every branch without a change, once for each answer, also when a change answers",
  {
    branches: Arbitrary.array(oneOf("leftover", "branch"), { maxLength: 3 }),
    state: oneOf(...states),
    /** A push that is not over, so nothing can be answered yet. */
    pending: flag,
    /** How often the answer does not reach the reader. */
    lost: from(0, 2),
    /** Whether the try fails, or the project does not take the answer. */
    how: oneOf("fails", "not taken"),
  },
  ({ branches, state, pending, lost, how }) =>
    Effect.gen(function* () {
      const w = yield* world;
      const { about, before, now } = yield* stopped(w);
      const names: string[] = [];
      for (const [n, tag] of branches.entries()) {
        const branch = "fabrikalfa/left-" + n;
        names.push(branch);
        const { id, ...made } = yield* w.write({ parents: [w.root], message: "work" });
        const request = w.ask(yield* w.writer(branch), before.deep.id, before.owner.id, [made]);
        yield* request.accepted;
        yield* request.asked;
        yield* request.refused;
        yield* w.point(branch, id);
        if (tag === "branch") yield* w.commit(branch);
      }
      if (state !== "none") {
        const writer = yield* w.writer("work/change");
        const request = w.ask(writer, before.deep.id, before.owner.id);
        yield* request.accepted;
        yield* request.asked;
        const commit = yield* w.commit("work/change");
        yield* request.settled(commit);
        const change = yield* w.open("work/change");
        yield* request.opened(change.number);
        yield* request.pushed(change.number, commit);
        if (state === "queued" || state === "merged") yield* w.queue(change, commit);
        if (state === "merged") expect(yield* w.merge).not.toBeUndefined();
        if (state === "closed") yield* w.close(change);
      }
      if (pending)
        yield* w.ask(yield* w.writer("work/pending"), now.deep.id, now.owner.id).accepted;

      const { helper } = now;
      const version = w.origin.writer;
      const { services } = yield* installed(w, version);
      const data = { brief: about };
      yield* joins(w);
      const args = { repository, branch: "", target: "main" };
      const asked = w.ask(
        { ...helper, room: "public", branch: "", version, args },
        now.owner.id,
        now.owner.id,
        [],
        { _tag: "read", data } as never,
      );
      yield* asked.accepted;
      const answers: reader.Look[] = [];
      let tries = 0;
      const context = yield* services({
        ledger: w.ledger,
        bind: () =>
          Effect.succeed({
            answer: (_key: string, reply: { readonly data: ReturnType<typeof Tool.succeed> }) =>
              Effect.suspend(() => {
                if (tries++ < lost)
                  return how === "fails"
                    ? Effect.fail(new SendFailed({ reason: "unavailable" }))
                    : Effect.succeed(false);
                answers.push(
                  (reply.data as never as { result: { value: { look: reader.Look } } }).result.value
                    .look,
                );
                return Effect.succeed(true);
              }),
          }),
      } as never);
      const lines: string[] = [];
      const log = (...line: unknown[]) => void lines.push(formatWithOptions({}, ...line));
      const id = Program.DeliveryId.make(asked.id);
      yield* Context.get(context, reader.Follow)
        .call({
          id,
          brief: about,
          seen: null,
          token: { tool: "read_change_request.follow", id: "token" } as never,
        })
        .pipe(
          Effect.andThen(Effect.repeat(passing, { until: () => answers.length > 0, times: 500 })),
          // Time for anything that would come after the answer.
          Effect.andThen(Effect.repeat(passing, { times: 5 })),
          Effect.provideService(ProcessLedger.Recipient, helper.id),
          Effect.provide(Logger.layer([Logger.defaultLogger])),
          Effect.provideService(Console.Console, { ...console, log, error: log } as never),
        );
      expect(answers, lines.join("\n")).toHaveLength(1);
      const [answer] = answers;
      const passes = ["open", "queued", "merged"].includes(state);
      const waits = pending || branches.some((tag) => tag === "branch" || !passes);
      expect(answer!._tag).toBe(waits ? "waiting" : state === "none" ? "absent" : state);
      for (const name of names)
        expect(
          lines.filter((line) => line.includes(name)),
          lines.join("\n"),
        ).toHaveLength(1);

      told.add(`${names.length} branches`).add(`lost ${lost}, ${how}`);
      for (const tag of new Set(branches))
        told.add(`${tag}, ${state}, ${waits ? "waits" : "answers"}`);
    }).pipe(local),
  depth(180, 360),
);
it("S4 the law above met every class of branch", () => {
  const all = [0, 1, 2, 3]
    .map((n) => n + " branches")
    .concat(
      [1, 2].flatMap((n) => [`lost ${n}, fails`, `lost ${n}, not taken`]),
      "lost 0, fails",
    );
  for (const state of states) all.push(`leftover, ${state}, waits`, `branch, ${state}, waits`);
  for (const state of ["open", "queued", "merged"]) all.push(`leftover, ${state}, answers`);
  expect(all.filter((each) => !told.has(each))).toEqual([]);
});

/** What a person did to main after a job began on their newest commit there. */
const mains = ["nothing", "one more commit", "moved it back", "put another commit in its place"];
const besides = ["none", "open"];
const seenMains = new Set<string>();
// The proof of a branch ends where the job began. When main no longer has that commit, the left branch may be the only one that holds it.
// Plant once it is green: end the proof at the start of a push, whatever main holds.
it.effect.prop(
  "S7 property: a left branch is ours only while main still has the commit that the job began on, also beside an open change",
  {
    main: Arbitrary.schema(Schema.Literals(mains)),
    beside: Arbitrary.schema(Schema.Literals(besides)),
    /** How many commits of the person are on main before the job begins. */
    count: from(1, 2),
  },
  ({ main, beside, count }) =>
    Effect.gen(function* () {
      const w = yield* world;
      const { ticket, before, now } = yield* stopped(w);
      let start = w.root;
      for (let n = 1; n <= count; n++)
        start = (yield* w.write({ parents: [start], message: "theirs " + n })).id;
      yield* w.point("main", start);

      // The job is stopped after its first write.
      const branch = "work/left";
      const { id, ...made } = yield* w.write({ parents: [start], message: "work" });
      const request = w.ask(yield* w.writer(branch), before.deep.id, before.owner.id, [made]);
      yield* request.accepted;
      yield* request.askedOn("new", start);
      yield* request.refused;
      yield* w.point(branch, id);

      let change = 0;
      if (beside === "open") {
        const opening = w.ask(yield* w.writer("work/change"), before.deep.id, before.owner.id);
        yield* opening.accepted;
        yield* opening.asked;
        const commit = yield* w.commit("work/change");
        yield* opening.settled(commit);
        change = (yield* w.open("work/change")).number;
        yield* opening.opened(change);
        yield* opening.pushed(change, commit);
      }

      if (main === "one more commit")
        yield* w.point("main", (yield* w.write({ parents: [start], message: "more" })).id);
      if (main === "moved it back") yield* w.point("main", w.root);
      if (main === "put another commit in its place")
        yield* w.point("main", (yield* w.write({ parents: [w.root], message: "other" })).id);

      const isThere = main === "nothing" || main === "one more commit";
      const found = yield* w.looks(ticket, now.deep.id);
      const has = beside === "open" ? { beside: true } : {};
      if (isThere && beside === "open") expect(found).toMatchObject({ _tag: "open", change });
      else
        expect(found).toEqual({
          _tag: "waiting",
          why: [{ _tag: isThere ? "leftover" : "branch", branch, ...has }],
        });
      seenMains.add(main + ", " + beside);
    }).pipe(local),
  depth(40, 200),
);
it("S7 the law above met everything that a person did to main", () => {
  const all = mains.flatMap((main) => besides.map((beside) => main + ", " + beside));
  expect(all.filter((each) => !seenMains.has(each))).toEqual([]);
});
