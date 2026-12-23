// F1 and F2: what a job starts from, and what each of its sessions gets. The repository and the Ledger are in memory.
import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import type { Origin } from "@kalfa/agents/program";
import { Errors, RepositoryPath } from "@kalfa/codehost";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import {
  GitUnavailable,
  NotStarted,
  Repository,
  TooLarge,
  UnreadableCommit,
} from "@kalfa/git/Repository";
import { AgentId, HumanId, ProjectId } from "@kalfa/identity";
import { EntryId, Ledger, Revision } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { BranchHosts } from "@kalfa/os";
import { Process, Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Deferred, Effect, Option, Redacted, Schema, Stream, Tracer } from "effect";
import { Digest } from "effect/crypto";

import { nowhere, sources, target } from "./SessionFiles.test-support.ts";
import { memory, project, wrap } from "./Tracker.test-support.ts";
import { tracker } from "./Tracker.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 10 }) } };
const id = (n: number) => Process.Id.make("00000000-0000-4000-8000-" + String(n).padStart(12, "0"));
const other = ProjectId.make("other");
type Step = Parameters<Parameters<ReturnType<typeof tracker>["files"]>[0]["jobOf"]>[0];
/** One saved request of a step. The project alone knows which job it is for. */
const step = (n: number): Step => [
  Program.make("plan", {
    args: {},
    inputs: {},
    events: {},
    outputs: {},
    startup: { actions: [] },
    needs: [],
  }).name,
  "a".repeat(64),
  Program.DeliveryId.make("ask-" + n),
  {},
];
const prompt = { _tag: "prompt", text: "work" } as const;

const world = Effect.gen(function* () {
  const store = yield* memory;
  const source = yield* sources;
  const provide = <A, E>(
    run: Effect.Effect<A, E, Ledger | Repository | BranchHosts | Digest.Digest>,
    branches: BranchHosts["Service"] = source.branches,
    ledger = store.ledger,
    git = source.git,
  ) =>
    run.pipe(
      Effect.provideService(Ledger, ledger),
      Effect.provideService(Repository, git),
      Effect.provideService(BranchHosts, branches),
      Effect.provide(Digest.layerWebCrypto),
    );
  /** The job behind each request, as the project's saved starts say. */
  const jobs = new Map<string, typeof Process.Id.Type>();
  const at = (where = project, host = store.host) =>
    host.files({
      project: where,
      jobOf: ([, , request]) =>
        Effect.suspend(() => {
          const job = jobs.get(request);
          return job ? Effect.succeed(job) : Effect.die("no such request");
        }),
    });
  const rowsOf = (where = project) =>
    Stream.runCollect(store.ledger.read("session-files/" + where, Revision.make(0)));
  /** Every private prompt that came to exist, with what was saved for its session by then. */
  const issued: { origin: Origin; saved: unknown }[] = [];
  const issue = (origin: Origin) =>
    Effect.gen(function* () {
      const saved = yield* at().of(origin);
      issued.push({ origin, saved: Option.getOrUndefined(saved) });
      return { reference: "turn-" + issued.length };
    });
  const ask = (
    origin: Origin,
    commit: CommitId,
    { n = 1, edits = true, job = id(1) } = {},
    ...given: Parameters<typeof provide> extends [unknown, ...infer Rest] ? Rest : never
  ) => {
    jobs.set("ask-" + n, job);
    return provide(at().ask(step(n), origin, prompt, { commit, edits }, issue), ...given);
  };
  return { ...source, store, provide, at, rowsOf, issued, ask, jobs };
}).pipe(Effect.provide(Digest.layerWebCrypto));

const origin: Origin = {
  start: id(50),
  work: {
    starter: HumanId.make("ada"),
    room: "team",
    agent: AgentId.make("scout"),
    role: "reviewer",
    job: "t7",
  },
  caller: "signed",
};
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
        const files = { job: id(1), commit, edits };
        expect(yield* ask(commit)).toEqual({ reference: "turn-1" });
        const { start, work } = origin;
        const row = { _tag: "session", start, work, ...files };
        expect(w.issued).toEqual([{ origin, saved: { ...row } }]);
        expect(yield* w.rowsOf()).toMatchObject([{ type: "session", body: row }]);
        // The next prompt of the same session, from another step of the job.
        expect(yield* ask(commit, { n: 2 })).toEqual({ reference: "turn-2" });
        // The home was filled once, so other files would never get there.
        const changed = [
          ask(w.commits[pick], { n: 3 }),
          ask(commit, { n: 4, edits: !edits }),
          // Its removal after the merge goes by the job.
          ask(commit, { n: 5, job: id(2) }),
        ];
        for (const run of changed) expect(yield* reason(run)).toBe("denied");
        expect(w.issued).toHaveLength(2);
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
            }),
          );
        }
        expect(Option.getOrThrow(yield* w.at().of(origin).pipe(w.provide))).toMatchObject(files);
        expect(yield* w.at(other).of(origin).pipe(w.provide)).toEqual(Option.none());
      }),
    ),
  depth,
);

it.effect("F2 two at once for one session with two commits: one is asked, the other refused", () =>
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
      const files = { commit: w.commits[0], edits: false };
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
      const files = { commit: w.commits[0], edits: false };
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
        { _tag: "session", job: id(1), start, work, commit: forged, edits: false },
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
