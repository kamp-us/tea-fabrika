// F1 and F2: what a job starts from, and what each of its sessions gets. The repository and the Ledger are in memory.
import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import type { Origin } from "@kalfa/agents/program";
import { Errors, RepositoryPath } from "@kalfa/codehost";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { GitUnavailable, NotStarted, TooLarge, UnreadableCommit } from "@kalfa/git/Repository";
import { AgentId, HumanId } from "@kalfa/identity";
import { EntryId, Ledger, Revision } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { runsFor } from "@kalfa/quality/vitest";
import { Deferred, Effect, Option, Redacted, Schema, Stream, Tracer } from "effect";

import { versionOf } from "./RoleBriefs.test-support.ts";
import {
  id,
  nowhere,
  origin,
  other,
  prompt,
  step,
  target,
  world,
} from "./SessionFiles.test-support.ts";
import { project, wrap } from "./Tracker.test-support.ts";
import { tracker } from "./Tracker.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 10 }) } };
const reason = <A, R>(run: Effect.Effect<A, { readonly reason: unknown }, R>) =>
  Effect.map(Effect.flip(run), (failure) => failure.reason);
const down = new Errors.HostUnavailable({ cause: Redacted.make("down") });

it.effect.prop(
  "F1 a job has one starting commit, whoever asks first and wherever the branch goes meanwhile",
  { callers: Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 4 })) },
  ({ callers }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const w = yield* world;
        const [first, second, third] = w.commits;
        yield* w.move(first);
        // Each has read the branch before any has saved, and the branch moves after each read.
        const all = yield* Deferred.make<void>();
        const seen: CommitId[] = [];
        const racing = {
          ...w.branches,
          head: (...args: Parameters<typeof w.branches.head>) =>
            Effect.gen(function* () {
              const head = yield* w.branches.head(...args);
              seen.push(Option.getOrThrow(head));
              yield* Effect.orDie(w.move(w.commits[seen.length % 4]!));
              if (seen.length === callers) yield* Deferred.succeed(all, undefined);
              yield* Deferred.await(all);
              return head;
            }),
        };
        const answers = yield* Effect.all(
          Array.from({ length: callers }, () => w.provide(w.at().pin(id(1), target), racing)),
          { concurrency: "unbounded" },
        );
        expect(new Set(seen).size).toBe(callers);
        expect(new Set(answers).size).toBe(1);
        const [saved] = answers;
        expect(seen).toContain(saved);
        const row = { _tag: "pinned", job: id(1), ...target, commit: saved };
        expect(yield* w.rowsOf()).toMatchObject([{ type: "pinned", body: row }]);
        // The branch goes on, goes away, or cannot be read. The job's answer stays.
        yield* w.move(saved === third ? second : third);
        expect(yield* w.provide(w.at().pin(id(1), target))).toBe(saved);
        const gone = { ...w.branches, head: () => Effect.succeed(Option.none()) };
        const away = { ...w.branches, head: () => Effect.fail(down) };
        for (const branches of [gone, away])
          expect(yield* w.provide(w.at().pin(id(1), target), branches)).toBe(saved);
        // Another job starts from the branch as it is now.
        const next = yield* w.provide(w.at().pin(id(2), target));
        expect(next).toBe(saved === third ? second : third);
        expect(yield* w.provide(w.at().pin(id(1), target))).toBe(saved);
        expect(yield* w.rowsOf()).toHaveLength(2);
      }),
    ),
  depth,
);

it.effect("F1 a branch that is not there, or cannot be read, gives no starting commit", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const w = yield* world;
      const pin = (to = target, branches = w.branches) =>
        w.provide(w.at().pin(id(1), to), branches);
      expect(yield* reason(pin())).toBe("invalid");
      yield* w.move(w.commits[0], Ref.BranchName.make("main2"));
      expect(yield* reason(pin())).toBe("invalid");
      yield* w.move(w.commits[1]);
      const elsewhere = RepositoryPath.RepositoryPath.make("local/elsewhere");
      expect(yield* reason(pin({ ...target, repository: elsewhere }))).toBe("invalid");
      const away = { ...w.branches, head: () => Effect.fail(down) };
      expect(yield* reason(pin(target, away))).toBe("unavailable");
      expect(yield* w.rowsOf()).toEqual([]);
      expect(yield* pin()).toBe(w.commits[1]);
    }),
  ),
);

it.effect("F1 a job that names another branch or repository later keeps its starting commit", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const w = yield* world;
      const branch = Ref.BranchName.make("release");
      yield* w.move(w.commits[0]);
      yield* w.move(w.commits[1], branch);
      const pin = (to = target, branches = w.branches) =>
        w.provide(w.at().pin(id(1), to), branches);
      expect(yield* pin()).toBe(w.commits[0]);
      expect(yield* pin({ ...target, branch })).toBe(w.commits[0]);
      // Another repository that is there, with a commit of its own on the branch.
      const repository = RepositoryPath.RepositoryPath.make("local/elsewhere");
      const there = { ...w.branches, head: () => Effect.succeed(Option.some(w.commits[2])) };
      expect(yield* pin({ ...target, repository }, there)).toBe(w.commits[0]);
      const body = { _tag: "pinned", job: id(1), ...target, commit: w.commits[0] };
      expect((yield* w.rowsOf()).map((row) => row.body)).toEqual([body]);
    }),
  ),
);

/** Every part of what names a session's home, changed alone. */
const elsewhere: Record<string, Origin> = {
  "the agent was stopped and summoned again": { ...origin, start: id(51) },
  "another person's": { ...origin, work: { ...origin.work, starter: HumanId.make("noor") } },
  "the same names in another room": { ...origin, work: { ...origin.work, room: "other" } },
  "another agent": { ...origin, work: { ...origin.work, agent: AgentId.make("forge") } },
  "another role": { ...origin, work: { ...origin.work, role: "builder" } },
  "another job name": { ...origin, work: { ...origin.work, job: "t7/2" } },
};

it.effect.prop(
  "F2 a session keeps the commit it was first asked for with, and its prompt comes after its row",
  { edits: Schema.Boolean, pick: Schema.Literals([1, 2, 3]) },
  ({ edits, pick }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const w = yield* world;
        const [commit] = w.commits;
        const ask = (to: CommitId, more = {}) => w.ask(origin, to, { edits, ...more });
        const files = { job: id(1), commit, edits, roleBrief: null };
        expect(yield* ask(commit)).toEqual({ reference: "turn-1" });
        const { start, work } = origin;
        const row = { _tag: "session", start, work, ...files };
        expect(w.issued).toEqual([{ origin, saved: { ...row } }]);
        expect(yield* w.rowsOf()).toMatchObject([{ type: "session", body: row }]);
        // The next prompt of the same session, from another step of the job.
        expect(yield* ask(commit, { n: 2 })).toEqual({ reference: "turn-2" });
        const changed = [
          ask(commit, { n: 4, edits: !edits }),
          // Its removal after the merge goes by the job.
          ask(commit, { n: 5, job: id(2) }),
          ask(w.commits[pick], { n: 7, job: id(2) }),
          ask(w.commits[pick], { n: 8, edits: !edits }),
        ];
        for (const run of changed) expect(yield* reason(run)).toBe("denied");
        expect(w.issued).toHaveLength(2);
        // Work to publish stands on the commit it began from. A session without any may go on to another one.
        const onward = ask(w.commits[pick], { n: 3 });
        if (edits) {
          expect(yield* reason(onward)).toBe("denied");
          expect(w.issued).toHaveLength(2);
        } else {
          expect(yield* onward).toEqual({ reference: "turn-3" });
          // Only a move changes the files.
          expect(w.issued.at(-1)).toEqual({ origin, saved: row });
        }
        expect(yield* w.rowsOf()).toHaveLength(1);
        for (const [what, from] of Object.entries(elsewhere)) {
          expect(yield* w.at().of(from).pipe(w.provide), what).toEqual(Option.none());
          yield* w.ask(from, w.commits[pick], { n: 6, edits, job: id(2) });
          expect(yield* w.at().of(from).pipe(w.provide), what).toEqual(
            Option.some({
              _tag: "session",
              start: from.start,
              work: from.work,
              job: id(2),
              commit: w.commits[pick],
              edits,
              roleBrief: null,
            }),
          );
        }
        expect(Option.getOrThrow(yield* w.at().of(origin).pipe(w.provide))).toMatchObject(files);
        expect(yield* w.at(other).of(origin).pipe(w.provide)).toEqual(Option.none());
      }),
    ),
  depth,
);

it.effect.prop(
  "Q5 a mention's session is saved with no commit, together with whose prompt it is, and neither is ever another session's",
  { again: Schema.Boolean, taken: Schema.Literals(["nothing", "the prompt", "the session"]) },
  ({ again, taken }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const w = yield* world;
        const files = w.at();
        const [one, two] = [id(61), id(62)];
        const mention = (reference: string, of: Origin) =>
          files.mentioned(reference, of).pipe(w.provide);
        const { start, work } = origin;
        const next = elsewhere["another person's"]!;
        // Its folder was filled with a commit, or its name was given to somebody else's prompt.
        if (taken === "the session") yield* w.ask(origin, w.commits[0]);
        if (taken === "the prompt") yield* mention(one, next);
        const before = yield* w.rowsOf();
        if (taken !== "nothing") {
          expect(yield* reason(mention(one, origin))).toBe("denied");
          return expect(yield* w.rowsOf()).toEqual(before);
        }
        yield* mention(one, origin);
        if (again) yield* mention(one, origin);
        yield* mention(two, origin);
        const session = { _tag: "bare-session", job: start, start, work };
        const prompt = (reference: string) => ({ _tag: "prompt", reference, ...origin });
        expect((yield* w.rowsOf()).map(({ body }) => body)).toEqual([
          session,
          prompt(one),
          prompt(two),
        ]);
        expect(yield* files.of(origin).pipe(w.provide)).toEqual(Option.some(session));
        expect(yield* files.briefOf(origin).pipe(w.provide)).toEqual(Option.none());
        expect(yield* files.of(next).pipe(w.provide)).toEqual(Option.none());
        // A job never works in the folder of a talk.
        expect(yield* reason(w.ask(origin, w.commits[0]))).toBe("denied");
      }),
    ),
  { arbitrary: { runs: runsFor({ fast: 8, full: 20 }) } },
);

it.effect(
  "F2 two at once for one session with two commits and work to publish: one is asked, the other refused",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const w = yield* world;
        const answers = yield* Effect.all(
          [
            w.ask(origin, w.commits[0], { n: 1 }).pipe(Effect.result),
            w.ask(origin, w.commits[1], { n: 2 }).pipe(Effect.result),
          ],
          { concurrency: "unbounded" },
        );
        expect(answers.map(({ _tag }) => _tag).toSorted()).toEqual(["Failure", "Success"]);
        expect(w.issued).toHaveLength(1);
        expect(yield* w.rowsOf()).toHaveLength(1);
      }),
    ),
);

it.effect("F2 the project finds the job, whatever the session calls its own", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const w = yield* world;
      // A caller that names another job's id gets no other job's row.
      const claims = { ...origin, work: { ...origin.work, job: String(id(9)) } };
      yield* w.ask(claims, w.commits[0], { n: 1, job: id(3) });
      expect(Option.getOrThrow(yield* w.at().of(claims).pipe(w.provide)).job).toBe(id(3));
      // A step whose job cannot be found asks for nothing.
      w.jobs.clear();
      const files = { commit: w.commits[0], edits: false, roleBrief: null };
      const asked: unknown[] = [];
      const run = w.at().ask(step(7), origin, prompt, files, () =>
        Effect.sync(() => {
          asked.push(origin);
          return { reference: "never" };
        }),
      );
      expect(yield* reason(w.provide(run))).toBe("unavailable");
      expect(asked).toEqual([]);
      expect(yield* w.rowsOf()).toHaveLength(1);
    }),
  ),
);

it.effect("F2 a commit that the project's repository does not hold asks for nothing", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const w = yield* world;
      const { git } = w;
      // No such object, and an object that is there and is no commit.
      for (const commit of [nowhere, w.tree])
        expect(yield* reason(w.ask(origin, commit))).toBe("invalid");
      // Past the types: a step that names no commit at all.
      for (const commit of [undefined, "main", ""])
        expect(yield* reason(w.ask(origin, commit as CommitId))).toBe("invalid");
      const away = new GitUnavailable({
        reason: new NotStarted({ cause: Redacted.make("away") }),
      });
      const broken = { ...git, readCommit: () => Effect.fail(away) };
      const { branches, store } = w;
      expect(yield* reason(w.ask(origin, w.commits[0], {}, branches, store.ledger, broken))).toBe(
        "unavailable",
      );
      expect(w.issued).toEqual([]);
      expect(yield* w.rowsOf()).toEqual([]);
      // The same step goes on once the commit is there.
      expect(yield* w.ask(origin, w.commits[0])).toEqual({ reference: "turn-1" });
    }),
  ),
);

it.effect.each([
  { what: "is too large to read", failure: (id: CommitId) => new TooLarge({ id, most: 1 }) },
  {
    what: "has a message that cannot be read",
    failure: (id: CommitId) => new UnreadableCommit({ id, reason: "message" }),
  },
])("F2 a commit that is there and $what is still what the session gets", ({ failure }) =>
  Effect.scoped(
    Effect.gen(function* () {
      const w = yield* world;
      const [commit] = w.commits;
      const git = { ...w.git, readCommit: (at: CommitId) => Effect.fail(failure(at)) };
      expect(yield* w.ask(origin, commit, {}, w.branches, w.store.ledger, git)).toEqual({
        reference: "turn-1",
      });
      expect(w.issued).toHaveLength(1);
      const body = { job: id(1), commit, edits: true };
      expect(yield* w.rowsOf()).toMatchObject([{ type: "session", body }]);
    }),
  ),
);

it.effect("F2 a trace tells nothing of a session, whatever its prompt's issue ends with", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const w = yield* world;
      yield* w.move(w.commits[0]);
      const spans: Tracer.Span[] = [];
      const tracer = Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options);
          spans.push(span);
          return span;
        },
      });
      const secret = {
        ...origin,
        work: {
          ...origin.work,
          starter: HumanId.make("private-starter"),
          room: "private-room",
          job: "private-job",
        },
      };
      const text = "private-prompt";
      const failure = { _tag: "IssueFailed", text, origin: secret };
      const files = { commit: w.commits[0], edits: false, roleBrief: null };
      w.jobs.set("ask-1", id(1));
      const ask = <A, E>(issue: Effect.Effect<A, E>) =>
        w
          .provide(w.at().ask(step(1), secret, { ...prompt, text }, files, () => issue))
          .pipe(Effect.withTracer(tracer));
      // The caller gets what `issue` ended with, whole.
      expect(yield* Effect.flip(ask(Effect.fail(failure)))).toBe(failure);
      const defect = yield* ask(Effect.die(failure)).pipe(
        Effect.catchDefect((found) => Effect.succeed(found)),
      );
      expect(defect).toBe(failure);
      expect(yield* ask(Effect.succeed(failure))).toBe(failure);
      expect(yield* Effect.flip(ask(Effect.fail(failure).pipe(Effect.withSpan("issue"))))).toBe(
        failure,
      );
      const row = yield* w.provide(w.at().of(secret)).pipe(Effect.withTracer(tracer));
      expect(Option.getOrThrow(row).work).toEqual(secret.work);
      yield* w.provide(w.at().pin(id(1), target)).pipe(Effect.withTracer(tracer));
      // The tracer hears this part, so a name in it would show.
      expect(spans.map(({ name }) => name)).toContain("SessionFiles.pin");
      for (const span of spans)
        expect(inspect(span, { depth: null }), span.name).not.toMatch(/private-/u);
    }),
  ),
);

it.effect("F2 only this part writes the rows, and it writes them only under its own guard", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const w = yield* world;
      const [commit, forged] = w.commits;
      yield* w.move(commit);
      yield* w.ask(origin, commit);
      const [saved] = yield* w.rowsOf();
      const stream = "session-files/" + project;
      const { start, work } = origin;
      const bodies = [
        { _tag: "pinned", job: id(1), ...target, commit: forged },
        { _tag: "session", job: id(1), start, work, commit: forged, edits: false, roleBrief: null },
        { _tag: "role-brief", version: versionOf("forged"), text: "forged" },
      ];
      for (const [n, body] of bodies.entries())
        for (const key of [EntryId.make("pinned:" + id(1)), EntryId.make("forged-" + n)]) {
          const written = w.store.ledger.append(stream, key, { type: body._tag, body });
          expect((yield* Effect.flip(written))._tag).toBe("AdmissionRefused");
        }
      expect(yield* w.rowsOf()).toEqual([saved]);
      expect(yield* w.provide(w.at().pin(id(1), target))).toBe(commit);
      // A Ledger that was opened without the guard gets no row, and so no prompt.
      const open = yield* Ledger.pipe(Effect.provide(Memory.layer()));
      const unguarded = w.at(project, tracker());
      expect(yield* reason(w.provide(unguarded.pin(id(1), target), w.branches, open))).toBe(
        "unavailable",
      );
      expect(yield* reason(w.ask(origin, commit, {}, w.branches, open))).toBe("unavailable");
      expect(w.issued).toHaveLength(1);
      expect(yield* Stream.runCollect(open.read(stream, Revision.make(0)))).toEqual([]);
    }),
  ),
);

it.effect("F2 a row that is not this session's, or cannot be read, is never its answer", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const w = yield* world;
      yield* w.ask(origin, w.commits[0]);
      const [row] = yield* w.rowsOf();
      const body = row!.body as Schema.JsonObject;
      const work = elsewhere["another role"]!.work;
      const bad = [
        { ...row!, body: { ...body, work } },
        { ...row!, body: { ...body, commit: "main" } },
        { ...row!, body: { ...body, more: 1 } },
        { ...row!, type: "pinned" },
      ];
      for (const entry of bad) {
        const ledger = wrap(w.store.ledger, (tx) => ({ ...tx, get: () => Option.some(entry) }));
        const read = w.provide(w.at().of(origin), w.branches, ledger);
        expect(yield* reason(read)).toBe("unavailable");
        expect(yield* reason(w.ask(origin, w.commits[0], {}, w.branches, ledger))).toBe(
          "unavailable",
        );
      }
      expect(w.issued).toHaveLength(1);
    }),
  ),
);

// ---- F3: the same session at another commit

const turns = ["one", "two", "three"] as const;
const Move = Schema.Struct({
  turn: Schema.Literals(turns),
  commit: Schema.Literals([0, 1, 2, 3]),
  /** Whether the turn before it has ended by now. */
  over: Schema.Boolean,
  /** How the fill ends. `lost` is a fill that is done, and a row that is not saved. */
  fill: Schema.Literals(["done", "done", "refused", "dies", "stopped", "lost"]),
});
const starts = Schema.Array(Move).check(Schema.isMinLength(2), Schema.isMaxLength(7));

// Plants: save the row before the fill; ask nobody whether the turn before has ended; fill again for a row that is there; take a turn whose files
// are gone; let edits move; give the first commit for ever; take the same turn with another commit.
it.effect.prop(
  "F3 a session's folder is filled for each turn once, and never while the turn before it may run",
  { edits: Schema.Boolean, moves: starts },
  ({ edits, moves }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const w = yield* world;
        const [begin] = w.commits;
        yield* w.ask(origin, begin, { edits });
        // Another session of the same agent, whose files never change by this.
        const beside = elsewhere["another job name"]!;
        yield* w.ask(beside, begin, { n: 2, edits });
        /** The rows as they should be, oldest first. */
        const saved: { turn: string; commit: CommitId }[] = [];
        /** What the folder holds. Nothing when nobody knows. */
        let folder: CommitId | undefined = begin;
        /** Whether a fill for a later turn began and was not saved. Then the newest saved turn is over, and nobody sends it again. */
        let isLeft = false;
        for (const [n, { turn, commit: at, over, fill }] of moves.entries()) {
          const commit = w.commits[at];
          const last = saved.at(-1);
          const before = saved.find((one) => one.turn === turn);
          const isNew = !edits && !before && (!last || over);
          const filled: CommitId[] = [];
          const asked: string[] = [];
          const run = w.at().move(
            origin,
            { commit, turn },
            {
              isOver: (which) =>
                Effect.sync(() => {
                  asked.push(which);
                  return over;
                }),
              fill: (to) =>
                Effect.gen(function* () {
                  // No row says that the files are there before they are.
                  const rows = yield* w.rowsOf();
                  expect(rows).toHaveLength(2 + saved.length);
                  filled.push(to);
                  if (fill === "refused") return yield* Effect.fail({ reason: "refused" });
                  if (fill === "dies") return yield* Effect.die("the disk");
                  if (fill === "stopped") return yield* Effect.interrupt;
                }),
            },
          );
          const failing = wrap(w.store.ledger, (tx) => ({
            ...tx,
            append: () => {
              throw new Error("the disk is full");
            },
          }));
          const exit = yield* Effect.exit(
            w.provide(run, w.branches, fill === "lost" ? failing : w.store.ledger),
          );
          const shown = JSON.stringify([n, turn, at]);
          expect(filled, shown).toEqual(isNew ? [commit] : []);
          // The turn that is asked about is the newest one, and no turn is asked about itself.
          expect(asked, shown).toEqual(!edits && !before && last ? [last.turn] : []);
          if (filled.length) folder = fill === "done" ? commit : undefined;
          const isDone = isNew && fill === "done";
          if (isDone) saved.push({ turn, commit });
          if (filled.length) isLeft = !isDone;
          const isThere = !edits && last?.turn === turn && last.commit === commit;
          expect(exit._tag, shown).toBe(isDone || isThere ? "Success" : "Failure");
          // A yes means that the folder holds this turn's commit, for a turn that can still be sent.
          if (exit._tag === "Success" && !isLeft) expect(folder, shown).toBe(commit);
          const now = Option.getOrThrow(yield* w.provide(w.at().of(origin)));
          expect(now, shown).toMatchObject({ commit: saved.at(-1)?.commit ?? begin, edits });
          expect(Option.getOrThrow(yield* w.provide(w.at().of(beside)))).toMatchObject({
            commit: begin,
          });
        }
        const { start, work } = origin;
        expect((yield* w.rowsOf()).slice(2).map(({ type, body }) => ({ type, body }))).toEqual(
          saved.map((row) => ({ type: "moved", body: { _tag: "moved", start, work, ...row } })),
        );
      }),
    ),
  { arbitrary: { runs: runsFor({ fast: 60, full: 600 }) } },
);

it.effect.prop(
  "F3 two at once for one session: one fill at a time, the same turn is filled once, and another turn waits",
  { same: Schema.Boolean, first: Schema.Literals([0, 1]), before: Schema.Boolean },
  ({ same, first, before }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const w = yield* world;
        yield* w.ask(origin, w.commits[0], { edits: false });
        const filled: string[] = [];
        let running = 0;
        const over = new Set<string>();
        const move = (turn: string, commit: CommitId, by = w.at()) =>
          w.provide(
            by.move(
              origin,
              { commit, turn },
              {
                isOver: (which) => Effect.sync(() => over.has(which)),
                fill: () =>
                  Effect.gen(function* () {
                    running++;
                    expect(running).toBe(1);
                    for (let n = 0; n < 20; n++) yield* Effect.yieldNow;
                    filled.push(turn);
                    running--;
                  }),
              },
            ),
          );
        if (before) {
          yield* move("zero", w.commits[3]);
          over.add("zero");
        }
        filled.length = 0;
        const pair: readonly (readonly [string, CommitId])[] = [
          ["one", w.commits[1]],
          same ? ["one", w.commits[1]] : ["two", w.commits[2]],
        ];
        // Each program of the project makes its own `files`.
        const answers = yield* Effect.all(
          (first ? pair.toReversed() : pair).map(([turn, commit]) =>
            Effect.result(move(turn, commit, w.at())),
          ),
          { concurrency: "unbounded" },
        );
        expect(filled).toHaveLength(1);
        const failures = answers.flatMap((one) => (one._tag === "Failure" ? [one.failure] : []));
        expect(failures).toMatchObject(same ? [] : [{ reason: "unavailable" }]);
        const commit = same || filled[0] === "one" ? w.commits[1] : w.commits[2];
        expect(Option.getOrThrow(yield* w.provide(w.at().of(origin)))).toMatchObject({ commit });
      }),
    ),
  { arbitrary: { runs: runsFor({ fast: 8, full: 40 }) } },
);

it.effect("F3 what cannot be moved, and why", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const w = yield* world;
      const filled: unknown[] = [];
      const how = {
        isOver: () => Effect.succeed(true),
        fill: (to: CommitId) => Effect.sync(() => void filled.push(to)),
      };
      const move = (commit: CommitId, turn = "one", files = w.at()) =>
        reason(w.provide(files.move(origin, { commit, turn }, how)));
      // Nobody asked for this session, in this project.
      expect(yield* move(w.commits[1])).toBe("denied");
      yield* w.ask(origin, w.commits[0], { edits: false });
      expect(yield* move(w.commits[1], "one", w.at(other))).toBe("denied");
      for (const commit of [nowhere, w.tree, "main"])
        expect(yield* move(commit as CommitId)).toBe("invalid");
      expect(yield* move(w.commits[1], "")).toBe("invalid");
      expect(filled).toEqual([]);
      yield* w.provide(w.at().move(origin, { commit: w.commits[1], turn: "one" }, how));
      // One reference is one turn, so it never has another commit.
      expect(yield* move(w.commits[2])).toBe("denied");
      yield* w.provide(w.at().move(origin, { commit: w.commits[2], turn: "two" }, how));
      // The files of the first turn are gone, so nobody sends it now.
      expect(yield* move(w.commits[1])).toBe("denied");
      expect(filled).toEqual([w.commits[1], w.commits[2]]);
      const edit = elsewhere["another role"]!;
      yield* w.ask(edit, w.commits[0], { n: 2 });
      const moved = w.at().move(edit, { commit: w.commits[1], turn: "one" }, how);
      expect(yield* reason(w.provide(moved))).toBe("denied");
      expect(filled).toHaveLength(2);
    }),
  ),
);

// Plant: take the refusal of a session without a commit out of `move`.
it.effect(
  "F3 the session of a mention is never moved to a commit: nothing is filled, asked or saved",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const w = yield* world;
        yield* w.provide(w.at().mentioned(id(63), origin));
        const before = yield* w.rowsOf();
        const met: string[] = [];
        const how = {
          isOver: () => Effect.sync(() => (met.push("over"), true)),
          fill: () => Effect.sync(() => void met.push("fill")),
        };
        const moved = w.at().move(origin, { commit: w.commits[1], turn: "one" }, how);
        expect(yield* reason(w.provide(moved))).toBe("denied");
        expect(met).toEqual([]);
        expect(yield* w.rowsOf()).toEqual(before);
      }),
    ),
);

it.effect("F3 a moved row that is not this session's, or cannot be read, is never its answer", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const w = yield* world;
      yield* w.ask(origin, w.commits[0], { edits: false });
      const how = { isOver: () => Effect.succeed(true), fill: () => Effect.void };
      yield* w.provide(w.at().move(origin, { commit: w.commits[1], turn: "one" }, how));
      const row = (yield* w.rowsOf()).find(({ type }) => type === "moved")!;
      const body = row.body as Schema.JsonObject;
      const work = elsewhere["another role"]!.work;
      for (const entry of [
        { ...row, body: { ...body, work } },
        { ...row, body: { ...body, commit: "main" } },
        { ...row, body: { ...body, more: 1 } },
        { ...row, type: "session" },
      ]) {
        const ledger = wrap(w.store.ledger, (tx) => ({
          ...tx,
          get: (stream, at) => (at === row.id ? Option.some(entry) : tx.get(stream, at)),
        }));
        const given = [w.branches, ledger] as const;
        expect(yield* reason(w.provide(w.at().of(origin), ...given))).toBe("unavailable");
        const next = w.at().move(origin, { commit: w.commits[2], turn: "two" }, how);
        expect(yield* reason(w.provide(next, ...given))).toBe("unavailable");
      }
      // A trace tells nothing of a move either.
      const spans: Tracer.Span[] = [];
      const tracer = Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options);
          spans.push(span);
          return span;
        },
      });
      const last = w.at().move(origin, { commit: w.commits[2], turn: "two" }, how);
      yield* w.provide(last).pipe(Effect.withTracer(tracer));
      expect(spans).toEqual([]);
    }),
  ),
);
