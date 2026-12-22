import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Schema } from "effect";

import {
  changed,
  commitOf,
  repository,
  scene,
  type Scene,
  unrelated,
  unverified,
  absent,
} from "./Merges.test-support.ts";
import { request } from "./Tracker.test-support.ts";

const c1 = commitOf(0xc1);
const c2 = commitOf(0xc2);
const m1 = commitOf(0xa1);
const m2 = commitOf(0xa2);
const change = 14;
const depth = { arbitrary: { seed: 3858, runs: runsFor({ fast: 3, full: 15 }) } };
const flag = Arbitrary.schema(Schema.Boolean);

type Job = Effect.Success<ReturnType<Scene["job"]>>;
const own = (job: Job) => ({ job: job.owner.id, issuer: job.owner.id });
const code = (ticket: number, opening = 1) => ({ ticket, criterion: 1, opening });
/** A ticket, a job that holds it, its push and the verified merge of that push. */
const landed = Effect.fnUntraced(function* (s: Scene) {
  const ticket = yield* s.file();
  const job = yield* s.job();
  yield* s.take(job, yield* s.brief(ticket));
  yield* s.push(change, c1, own(job));
  yield* s.deliver(change, c1, m1);
  return { ticket, job };
});

const move = Arbitrary.schema(
  Schema.Struct({
    does: Schema.Literals(["push", "push again", "reword", "read"]),
    // Our own job most of the time: any push of another ticket's job hides what the openings do.
    who: Schema.Literals([0, 1, 2, 3, 4, 5, 6, 7, "other", "both", "translate", "none"]),
    from: Schema.Literals(["job", "deep", "prompt"]),
  }),
);
// Plants: leave out the job, the asking process, the kind of work or the ticket, each in turn; take a reading from after the change began.
it.effect.prop(
  "V1 property: a merge is evidence exactly when the pushes up to the landed commit prove one ticket, for the opening its job had read before the change was first published",
  {
    moves: Arbitrary.array(move, { minLength: 1, maxLength: 7 }),
    again: flag,
    // Which push the host landed, counted from the newest, or none of them: a commit pushed by hand.
    lands: Arbitrary.schema(Schema.Literals([0, 1, 2, "by hand"])),
  },
  ({ moves: drawn, lands, again }) =>
    Effect.gen(function* () {
      // Half the histories end as a reopened criterion does: a rewording, a new reading and one more push.
      const [one] = drawn;
      const moves = again
        ? [...drawn, ...(["reword", "read", "push"] as const).map((does) => ({ ...one!, does }))]
        : drawn;
      const s = yield* scene;
      const ticket = yield* s.file();
      const others = [yield* s.file(), yield* s.file(), yield* s.file()] as const;
      const jobs = {
        own: yield* s.job(),
        other: yield* s.job(),
        both: yield* s.job(),
        translate: yield* s.job("translate"),
        none: yield* s.job(),
      };
      // The model: which tickets each job holds for landing, and the opening of our ticket it read last.
      let opening = 1;
      let read = 1;
      yield* s.take(jobs.own, yield* s.brief(ticket));
      yield* s.take(jobs.other, yield* s.brief(others[0]));
      yield* s.take(jobs.both, yield* s.brief(others[1]));
      yield* s.take(jobs.both, yield* s.brief(others[2]));
      yield* s.take(jobs.translate, yield* s.brief(ticket));
      const proves = { own: [ticket], other: [others[0]], both: others.slice(1) };
      // The opening our job had read when the change was first published.
      let began: number | undefined;
      const pushes: { commit: string; tickets: readonly number[] }[] = [];
      for (const next of moves) {
        if (next.does === "reword") {
          yield* s.edit("reword" + ++opening, {
            _tag: "reword",
            ...code(ticket, opening - 1),
            version: opening - 1,
            words: "code " + opening,
          });
        } else if (next.does === "read") {
          yield* s.take(jobs.own, yield* s.brief(ticket));
          read = opening;
        } else {
          const who = typeof next.who === "number" ? "own" : next.who;
          const job = jobs[who];
          const issuer = { job: job.owner.id, deep: job.deep.id, prompt: jobs.none.owner.id };
          const again = next.does === "push again" ? pushes.at(-1)?.commit : undefined;
          const commit = again ?? commitOf(0xc100 + pushes.length);
          yield* s.push(change, commit, { job: job.owner.id, issuer: issuer[next.from] });
          const linked = next.from !== "prompt" && who !== "translate" && who !== "none";
          const holds = linked ? proves[who] : [];
          began ??= read;
          pushes.push({ commit, tickets: holds });
        }
      }
      const named = lands === "by hand" ? undefined : pushes.at(-1 - lands)?.commit;
      yield* s.deliver(change, named ?? commitOf(0xb1), m1);
      const ages = pushes.map(({ commit }) => commit);
      const counted = named
        ? pushes.filter(({ commit }) => ages.indexOf(commit) <= ages.indexOf(named))
        : pushes;
      const tickets = new Set(counted.flatMap((push) => push.tickets));
      const target = code(ticket, opening);
      const evidence = s.evidence(target, m1, opening);
      const fits = tickets.size === 1 && tickets.has(ticket);
      const expected = !fits
        ? unrelated
        : began === opening
          ? { _tag: "checked", evidence }
          : changed;
      expect(yield* s.check(target, m1)).toEqual(expected);
      const before = yield* s.rows;
      const answer = yield* s.meet(target, evidence);
      expect(answer._tag).toBe(expected._tag === "checked" ? "remaining" : "rejected");
      expect(yield* s.rows).toHaveLength(before.length + (expected._tag === "checked" ? 1 : 0));
    }),
  { arbitrary: { seed: 3858, runs: runsFor({ fast: 60, full: 200 }) } },
);

const prompt = "00000000-0000-4000-8000-00000000ffff";
type Built = Effect.Success<ReturnType<typeof landed>>;
/** Each changes one thing of a merge that would count, and says what is told instead. */
const wrong: Record<
  string,
  readonly [unknown, (s: Scene, at: Pick<Built, "job">) => Effect.Effect<unknown, unknown>]
> = {
  "no delivery": [unverified, (s, { job }) => s.push(change, c1, own(job))],
  "a delivery that still waits": [
    unverified,
    (s, { job }) => Effect.andThen(s.push(change, c1, own(job)), s.deliver(change, c1, undefined)),
  ],
  "the commit that was asked for, not its merge": [
    unverified,
    (s, { job }) => Effect.andThen(s.push(change, c1, own(job)), s.deliver(change, m1, m2)),
  ],
  "a delivery in another repository": [
    unverified,
    (s, { job }) =>
      Effect.andThen(
        s.push(change, c1, own(job)),
        s.deliver(change, c1, m1, { repository: "local/other" }),
      ),
  ],
  "a delivery of another project": [
    unverified,
    (s, { job }) =>
      Effect.andThen(s.push(change, c1, own(job)), s.deliver(change, c1, m1, { project: "other" })),
  ],
  "one merge that two changes claim": [
    unverified,
    (s, { job }) =>
      Effect.all([
        s.push(change, c1, own(job)),
        s.deliver(change, c1, m1),
        s.deliver(change + 1, c1, m1),
      ]),
  ],
  "one merge that two commits claim": [
    unverified,
    (s, { job }) =>
      Effect.all([
        s.push(change, c1, own(job)),
        s.deliver(change, c1, m1),
        s.deliver(change, m2, m1),
      ]),
  ],
  "a push of another change": [
    unrelated,
    (s, { job }) => Effect.andThen(s.push(change + 1, c1, own(job)), s.deliver(change, c1, m1)),
  ],
  "a push in another repository": [
    unrelated,
    (s, { job }) =>
      Effect.andThen(
        s.push(change, c1, own(job), { repository: "local/other" }),
        s.deliver(change, c1, m1),
      ),
  ],
  "a push of another project": [
    unrelated,
    (s, { job }) =>
      Effect.andThen(s.push(change, c1, own(job), { project: "other" }), s.deliver(change, c1, m1)),
  ],
  "a push the host refused": [
    unrelated,
    (s, { job }) =>
      Effect.andThen(
        s.push(change, c1, own(job), { answer: { _tag: "refused", why: "denied", head: null } }),
        s.deliver(change, c1, m1),
      ),
  ],
  "a line at a prompt that names the job": [
    unrelated,
    (s, { job }) =>
      Effect.andThen(
        s.push(change, c1, { job: job.owner.id, issuer: prompt }),
        s.deliver(change, c1, m1),
      ),
  ],
  "a job named by its alias": [
    unrelated,
    (s, { job }) =>
      Effect.andThen(
        s.push(change, c1, { job: "t7", issuer: job.owner.id }),
        s.deliver(change, c1, m1),
      ),
  ],
  "a request addressed to another process": [
    unrelated,
    (s, { job }) =>
      Effect.andThen(s.push(change, c1, own(job), { to: prompt }), s.deliver(change, c1, m1)),
  ],
};
for (const [name, [answer, build]] of Object.entries(wrong))
  // Plant: drop the check this row is named for.
  it.effect(`V2 ${name} is no evidence, and the same merge made right is`, () =>
    Effect.gen(function* () {
      const s = yield* scene;
      const ticket = yield* s.file();
      const job = yield* s.job();
      yield* s.take(job, yield* s.brief(ticket));
      yield* build(s, { job });
      const evidence = s.evidence(code(ticket), m1);
      expect(yield* s.check(code(ticket), m1)).toEqual(answer);
      expect(yield* s.meet(code(ticket), evidence)).toMatchObject({ _tag: "rejected" });
      if (name.startsWith("one merge that two")) return;
      yield* s.push(change, c1, own(job));
      yield* s.deliver(change, c1, m1);
      expect(yield* s.check(code(ticket), m1)).toEqual({ _tag: "checked", evidence });
    }),
  );

// Plants: count a `busy` take; pass over the second job's ticket.
it.effect(
  "V2 a job that was told the work is taken proves nothing, and two tickets prove none",
  () =>
    Effect.gen(function* () {
      const s = yield* scene;
      const ticket = yield* s.file();
      const holder = yield* s.job();
      const late = yield* s.job();
      const brief = yield* s.brief(ticket);
      yield* s.take(holder, brief);
      expect(yield* s.take(late, brief)).toMatchObject({ _tag: "busy" });
      yield* s.push(change, c1, own(late));
      yield* s.deliver(change, c1, m1);
      expect(yield* s.check(code(ticket), m1)).toEqual(unrelated);
      yield* s.push(change, c1, own(holder));
      expect(yield* s.check(code(ticket), m1)).toMatchObject({ _tag: "checked" });
      const second = yield* s.file();
      yield* s.take(late, yield* s.brief(second));
      // The late job published here too, and now holds another ticket.
      for (const each of [ticket, second])
        expect(yield* s.check(code(each), m1)).toEqual(unrelated);
    }),
);

// Plants: take the opening from the ticket as it stands; pass over the opening that is asked about; take the job's newest brief instead
// of the one it had when it pushed.
it.effect.prop(
  "V3 a merge from before the line was opened again or reworded cannot meet it, and a late receipt shows its old result alone",
  { rewords: flag, reads: flag },
  ({ rewords, reads }) =>
    Effect.gen(function* () {
      const s = yield* scene;
      const { ticket, job } = yield* landed(s);
      const old = code(ticket);
      const evidence = s.evidence(old, m1);
      const receipt = yield* s.meet(old, evidence, "receipt");
      expect(receipt).toMatchObject({ _tag: "remaining" });
      if (rewords)
        yield* s.edit("reword", { _tag: "reword", ...old, version: 1, words: "other code" });
      else yield* s.reopen("reopen", old);
      if (reads) yield* s.take(job, yield* s.brief(ticket));
      const now = code(ticket, 2);
      const version = rewords ? 2 : 1;
      const open = yield* s.brief(ticket);
      expect(open.criteria[0]).toMatchObject({ state: "open", opening: 2, version });
      const rows = yield* s.rows;
      expect(yield* s.meet(old, evidence, "receipt")).toEqual(receipt);
      for (const target of [old, now]) {
        expect(yield* s.check(target, m1)).toEqual(changed);
        for (const offered of [evidence, s.evidence(now, m1, version)])
          expect(yield* s.meet(target, offered)).toMatchObject({ _tag: "rejected" });
      }
      expect(yield* s.rows).toEqual(rows);
      expect(yield* s.brief(ticket)).toEqual(open);
      // New work under the new opening counts.
      if (!reads) yield* s.take(job, open);
      yield* s.push(change + 1, c2, own(job));
      yield* s.deliver(change + 1, c2, m2);
      expect(yield* s.check(now, m2)).toEqual({
        _tag: "checked",
        evidence: s.evidence(now, m2, version),
      });
      // The old opening stays closed to it.
      expect(yield* s.check(old, m2)).toEqual(changed);
      expect(yield* s.meet(now, s.evidence(now, m2, version))).toMatchObject({ _tag: "remaining" });
    }),
  depth,
);

// Plant: let the reading before the landed commit count, though the change is older.
for (const rewords of [true, false])
  for (const second of [true, false])
    it.effect(
      `V3 of two pushes to one change, before and after the line was ${rewords ? "reworded" : "opened again"}, the ${second ? "second" : "first"} is no evidence`,
      () =>
        Effect.gen(function* () {
          const s = yield* scene;
          const ticket = yield* s.file();
          const job = yield* s.job();
          yield* s.take(job, yield* s.brief(ticket));
          yield* s.push(change, c1, own(job));
          const old = code(ticket);
          if (rewords)
            yield* s.edit("reword", { _tag: "reword", ...old, version: 1, words: "other code" });
          else {
            yield* s.push(change + 1, c1, own(job));
            yield* s.deliver(change + 1, c1, m2);
            yield* s.meet(old, s.evidence(old, m2));
            yield* s.reopen("reopen", old);
          }
          yield* s.take(job, yield* s.brief(ticket));
          yield* s.push(change, c2, own(job));
          // The branch is put back and the first commit is published once more, with nothing new in it.
          yield* s.push(change, c1, own(job));
          yield* s.push(change, c1, { job: job.owner.id, issuer: prompt });
          const merged = commitOf(0xa3);
          yield* s.deliver(change, second ? c2 : c1, merged);
          const now = code(ticket, 2);
          const evidence = s.evidence(now, merged, rewords ? 2 : 1);
          expect(yield* s.check(now, merged)).toEqual(changed);
          expect(yield* s.meet(now, evidence)).toMatchObject({
            _tag: "rejected",
          });
        }),
    );

/** Each publishes c1 by the job after it read the line again, though the request or the commit is older than that. */
const older: Record<
  string,
  (s: Scene, job: Job, again: Effect.Effect<unknown, unknown>) => Effect.Effect<unknown, unknown>
> = {
  "a push that waited for the host": (s, job, again) =>
    Effect.gen(function* () {
      const request = yield* s.send(change, own(job));
      yield* again;
      yield* s.push(change, c1, own(job), { request });
    }),
  "a commit first published at a prompt": (s, job, again) =>
    Effect.gen(function* () {
      yield* s.push(change, c1, { job: job.owner.id, issuer: prompt });
      yield* again;
      yield* s.push(change, c1, own(job));
    }),
  "a commit first published to another change": (s, job, again) =>
    Effect.gen(function* () {
      yield* s.push(change + 1, c1, own(job));
      yield* again;
      yield* s.push(change, c1, own(job));
    }),
  "a commit whose first request was refused after it was made": (s, job, again) =>
    Effect.gen(function* () {
      yield* s.push(change, c1, own(job), {
        answer: { _tag: "refused", why: "host", head: c1 },
      });
      yield* again;
      yield* s.push(change, c1, own(job));
    }),
  "a commit of another change that the branch was pointed at by hand": (s, job, again) =>
    Effect.gen(function* () {
      yield* s.push(change + 1, c1, own(job));
      yield* again;
      yield* s.push(change, commitOf(0xc4), own(job));
    }),
  "a commit from a prompt on a branch put back by hand": (s, job, again) =>
    Effect.gen(function* () {
      yield* s.push(change, commitOf(0xc3), own(job));
      yield* again;
      yield* s.push(change, commitOf(0xc4), own(job));
      yield* s.push(change, c1, { job: job.owner.id, issuer: prompt });
    }),
  "the same push sent again, which finds its own commit": (s, job, again) =>
    Effect.gen(function* () {
      yield* s.push(change, c1, own(job));
      yield* again;
      yield* s.push(change, c1, own(job), { settled: true });
    }),
  "a commit made by hand that the job published after": (s, job, again) =>
    Effect.gen(function* () {
      yield* s.push(change, commitOf(0xc3), own(job));
      yield* again;
      yield* s.push(change, c1, own(job), { found: true });
    }),
  "a commit by hand on a change whose first publish ended as moved": (s, job, again) =>
    Effect.gen(function* () {
      const c3 = commitOf(0xc3);
      yield* s.push(change, c3, own(job), {
        opened: true,
        answer: { _tag: "moved", expected: c3, found: null, head: c3 },
      });
      yield* again;
      yield* s.push(change, c1, own(job), { found: true });
    }),
  "a commit by hand on a change that began with another change's commit": (s, job, again) =>
    Effect.gen(function* () {
      yield* s.push(change + 1, commitOf(0xc3), own(job));
      yield* again;
      yield* s.push(change, commitOf(0xc3), own(job));
    }),
};
for (const [name, publish] of Object.entries(older))
  // Plants: leave out the first publication, the landed commit's date or the pushed commits' dates; take a commit that was found as made;
  // take one from anywhere as the job's.
  it.effect(`V3 ${name} before the line was reworded is no evidence, and new work is`, () =>
    Effect.gen(function* () {
      const s = yield* scene;
      const ticket = yield* s.file();
      const job = yield* s.job();
      yield* s.take(job, yield* s.brief(ticket));
      const again = Effect.gen(function* () {
        const words = { version: 1, words: "other code" };
        yield* s.edit("reword", { _tag: "reword", ...code(ticket), ...words });
        yield* s.take(job, yield* s.brief(ticket));
      });
      yield* publish(s, job, again);
      yield* s.deliver(change, c1, m1);
      const now = code(ticket, 2);
      expect(yield* s.check(now, m1)).toEqual(changed);
      expect(yield* s.meet(now, s.evidence(now, m1, 2))).toMatchObject({ _tag: "rejected" });
      yield* s.push(change + 2, c2, own(job));
      yield* s.deliver(change + 2, c2, m2);
      const evidence = s.evidence(now, m2, 2);
      expect(yield* s.check(now, m2)).toEqual({ _tag: "checked", evidence });
    }),
  );

// Plant: count nothing for a commit whose first request was refused.
it.effect("V3 a refused request that is asked again with no rewording between still counts", () =>
  Effect.gen(function* () {
    const s = yield* scene;
    const ticket = yield* s.file();
    const job = yield* s.job();
    yield* s.take(job, yield* s.brief(ticket));
    yield* s.push(change, c1, own(job), {
      answer: { _tag: "refused", why: "host", head: c1 },
    });
    yield* s.take(job, yield* s.brief(ticket));
    yield* s.push(change, c1, own(job));
    yield* s.deliver(change, c1, m1);
    const evidence = s.evidence(code(ticket), m1);
    expect(yield* s.check(code(ticket), m1)).toEqual({ _tag: "checked", evidence });
  }),
);

// Plant: date a commit by the job's own push.
it.effect("V3 a commit the job published before it held the ticket is not made for it later", () =>
  Effect.gen(function* () {
    const s = yield* scene;
    const ticket = yield* s.file();
    const job = yield* s.job();
    yield* s.push(change, c1, own(job));
    yield* s.take(job, yield* s.brief(ticket));
    yield* s.push(change, c1, own(job));
    yield* s.deliver(change, c1, m1);
    expect(yield* s.check(code(ticket), m1)).toEqual(unrelated);
  }),
);

// Plant: count what was pushed after the landed commit.
it.effect("V2 another ticket's push after the landed commit takes nothing from it", () =>
  Effect.gen(function* () {
    const s = yield* scene;
    const { ticket } = yield* landed(s);
    const other = yield* s.job();
    yield* s.take(other, yield* s.brief(yield* s.file()));
    yield* s.push(change, c2, own(other));
    const evidence = s.evidence(code(ticket), m1);
    expect(yield* s.check(code(ticket), m1)).toEqual({ _tag: "checked", evidence });
  }),
);

// Plant: say of it what is said of another ticket's merge.
it.effect("V3 a criterion added after the work was read needs new evidence", () =>
  Effect.gen(function* () {
    const s = yield* scene;
    const { ticket } = yield* landed(s);
    const { revision } = yield* s.brief(ticket);
    yield* s.edit("add", { _tag: "add", ticket, expected: revision, words: "docs" });
    const added = { ...code(ticket), criterion: 3 };
    expect((yield* s.brief(ticket)).criteria).toHaveLength(3);
    expect(yield* s.check(added, m1)).toEqual(changed);
    expect(yield* s.meet(added, s.evidence(added, m1))).toMatchObject({ _tag: "rejected" });
  }),
);

// Plant: take any landed merge as evidence.
it.effect(
  "V4 scenario: an unrelated merge, then the right one, meets the code line alone, and the missing screenshot keeps the ticket open",
  () =>
    Effect.gen(function* () {
      const s = yield* scene;
      const ticket = yield* s.file();
      const other = yield* s.file();
      const [job, stranger] = [yield* s.job(), yield* s.job()];
      yield* s.take(job, yield* s.brief(ticket));
      yield* s.take(stranger, yield* s.brief(other));
      const before = yield* s.rows;
      yield* s.push(change, c1, own(job));
      yield* s.push(change + 1, c1, own(stranger));
      yield* s.deliver(change + 1, c1, m2);
      const target = code(ticket);
      expect(yield* s.check(target, m2)).toEqual(unrelated);
      expect(yield* s.meet(target, s.evidence(target, m2))).toMatchObject({ _tag: "rejected" });
      expect(yield* s.check(target, m1)).toEqual(unverified);
      yield* s.deliver(change, c1, m1);
      // Landing alone changes no ticket.
      expect(yield* s.rows).toEqual(before);
      const evidence = s.evidence(target, m1);
      expect(yield* s.check(target, m1)).toEqual({ _tag: "checked", evidence });
      const screenshot = { id: 2, words: "screenshot", state: "open" };
      expect(yield* s.meet(target, evidence)).toMatchObject({
        _tag: "remaining",
        remaining: { ticket, criteria: [screenshot] },
      });
      expect(yield* s.brief(ticket)).toMatchObject({
        status: "triage",
        criteria: [{ id: 1, state: "met", evidence: [evidence] }, screenshot],
      });
      const { status, criteria } = yield* s.brief(other);
      expect([status, criteria.map(({ state }) => state)]).toEqual(["triage", ["open", "open"]]);
    }),
);

// Plant: take any landed merge of the change, whichever commit is named.
it.effect("V5 evidence a caller made up is refused at the write", () =>
  Effect.gen(function* () {
    const s = yield* scene;
    const { ticket } = yield* landed(s);
    const target = code(ticket);
    const evidence = s.evidence(target, m1);
    const rows = yield* s.rows;
    for (const lie of [
      { reference: m2 },
      { reference: c1 },
      { reference: m1.toUpperCase() },
      { source: "local/other" },
      { kind: "screenshot" },
      { version: 2 },
      { criterion: 2 },
      { opening: 2 },
      { project: "other" },
    ])
      expect(yield* s.meet(target, { ...evidence, ...lie }), JSON.stringify(lie)).toMatchObject({
        _tag: "rejected",
      });
    expect(yield* s.rows).toEqual(rows);
    expect(yield* s.meet(target, evidence)).toMatchObject({ _tag: "remaining" });
  }),
);

// Plants: read a row that does not read as absence; look the ticket up without asking whether this person may see it.
it.effect(
  "V6 rows that cannot be read are no answer, and a refusal does not tell a ticket from none",
  () =>
    Effect.gen(function* () {
      for (const stream of ["os/deliveries", "os/branch-outcomes"]) {
        const s = yield* scene;
        const { ticket } = yield* landed(s);
        yield* s.append(stream, "broken", stream === "os/deliveries" ? "landed" : "answered", {});
        expect(yield* s.check(code(ticket), m1), stream).toEqual({ _tag: "unavailable" });
        expect(yield* s.meet(code(ticket), s.evidence(code(ticket), m1))).toEqual({
          _tag: "failed",
          reason: "unavailable",
        });
      }
      const s = yield* scene;
      const { ticket } = yield* landed(s);
      expect(yield* s.check(code(99), m1)).toEqual(absent);
      expect(yield* s.check({ ...code(ticket), criterion: 9 }, m1)).toEqual({
        _tag: "rejected",
        why: "Ticket or criterion changed",
      });
      // A ticket in a room this person may not use or read is not there for them.
      const elsewhere = { ...s.origin, room: "elsewhere" };
      const other = yield* s.connect(s.db, elsewhere).fileTicket(request("elsewhere"));
      const hidden = other._tag === "filed" ? other.ticket : 0;
      expect(yield* s.check(code(hidden), m1)).toEqual(unrelated);
      for (const action of ["use", "read"] as const) {
        s.deny(action, s.origin.senders[0], "elsewhere");
        expect(yield* s.check(code(hidden), m1)).toEqual(absent);
        expect(yield* s.check({ ...code(hidden), criterion: 9 }, m1)).toEqual(absent);
        s.clear();
      }
      s.deny("read");
      for (const each of [code(ticket), code(99)]) expect(yield* s.check(each, m1)).toEqual(absent);
      s.clear();
      expect(yield* s.check(code(ticket), m1)).toMatchObject({ _tag: "checked" });
    }),
);

// Plants: look for the landed commit among the pushes; count a change with no push of a job.
it.effect(
  "V9 a commit pushed by hand onto the job's change counts once it lands, and in a change the job never published to it does not",
  () =>
    Effect.gen(function* () {
      const s = yield* scene;
      const ticket = yield* s.file();
      const job = yield* s.job();
      yield* s.take(job, yield* s.brief(ticket));
      yield* s.push(change, c1, own(job));
      const byHand = commitOf(0xc6);
      yield* s.deliver(change, byHand, m1);
      yield* s.deliver(change + 1, byHand, m2);
      const evidence = s.evidence(code(ticket), m1);
      expect(yield* s.check(code(ticket), m1)).toEqual({ _tag: "checked", evidence });
      expect(evidence.source).toBe(repository);
      expect(yield* s.check(code(ticket), m2)).toEqual(unrelated);
      // Nothing saved says whether a commit pushed by hand holds the work from before the rewording or after it.
      yield* s.edit("reword", { _tag: "reword", ...code(ticket), version: 1, words: "other code" });
      yield* s.take(job, yield* s.brief(ticket));
      yield* s.push(change, c2, own(job));
      expect(yield* s.check(code(ticket, 2), m1)).toEqual(changed);
      const later = commitOf(0xa4);
      yield* s.deliver(change, commitOf(0xc7), later);
      expect(yield* s.check(code(ticket, 2), later)).toEqual(changed);
    }),
);
