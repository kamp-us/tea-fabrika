// P1 to P4 of ticket 3841: a person types `prepare_change`, and it finds the work a ticket has already before it asks for a plan. The real
// runner, the real script and the real programs under it run here, on a real project file.
import { createRequire } from "node:module";

import { NodeServices } from "@effect/platform-node";
import { beforeAll, expect, inject, it } from "@effect/vitest";
import { Clock, Duration, Effect, Fiber, FileSystem, Layer, type Scope, Schema } from "effect";
import { Digest } from "effect/crypto";

import { BRANCH, first } from "./ChangeReads.process.test-support.ts";
import { repository } from "./LocalHosts.test-support.ts";
import type * as PrepareChange from "./PrepareChange.test-support.ts";

// Keep Node's versioned module and the host in a single ESM graph, outside Vitest's module cache.
const load = createRequire(import.meta.url);
const { loadPack }: typeof import("@kalfa/os/build") = load("@kalfa/os/build");
const { COMMIT, desk, passes, until, world }: typeof PrepareChange = load(
  "./PrepareChange.test-support.ts",
);

type Pack = Effect.Success<ReturnType<typeof loadPack>>;
let pack: Pack;
/** The same pack with the script of a job that pushes a change, since `land` does not exist yet (3848). */
let withFirst: Pack;
beforeAll(async () => {
  const compiled = inject("pack");
  const bytes = new TextEncoder().encode(first(repository));
  const both = Effect.all([
    loadPack(compiled),
    loadPack({ ...compiled, files: [...compiled.files, { path: "first.fab", bytes }] }),
  ]);
  [pack, withFirst] = await Effect.runPromise(both.pipe(Effect.provide(Digest.layerWebCrypto)));
});

/** The test clock, which wakes a sleeper on a whole millisecond as a computer's clock does. A saved row takes no part of one. */
const wholeMillis = <A, E, R>(law: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Clock.Clock, (clock) =>
    Effect.provideService(law, Clock.Clock, {
      ...clock,
      sleep: (duration) => clock.sleep(Duration.millis(Math.ceil(Duration.toMillis(duration)))),
    }),
  );
const run = <A, E>(
  law: Effect.Effect<A, E, Layer.Success<typeof NodeServices.layer> | Digest.Digest | Scope.Scope>,
) =>
  law.pipe(
    Effect.scoped,
    Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
    wholeMillis,
  );
const deskOf = Effect.fnUntraced(function* (says: Partial<PrepareChange.Says>) {
  const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  return yield* desk(dir + "/project.db", pack, { ...passing, ...says });
});
/** Every host lets the script go on, up to a paid turn. Each row changes some of these. */
const passing: PrepareChange.Says = {
  ticket: "found",
  slot: "held",
  owner: "assigned",
  change: "absent",
  plan: "none",
  turn: "ready",
};

const ending = (name: string, data: object) => [{ _tag: "ending", name, data }];
const stopped = ending("stopped", {});
const delivering = ending("delivering", { commit: COMMIT });
const open = ending("open", { commit: COMMIT });
/** A plan by its version, for the ticket as it is at this revision. */
const ready = (version: string, revision: number) =>
  ending("ready", { brief: { ticket: 12, revision }, plan: { version } });

// The calls of each row, by hand. `r1` is the ticket as it was found, `r2` is the ticket once it has an assignee.
const taken = ["ticket 12", "reserve land r1", "assign r1"];
const row = (
  what: string,
  says: Partial<PrepareChange.Says>,
  calls: readonly string[],
  ends: readonly object[],
) => ({ what, says, calls, ends });
const rows = [
  row("a missing ticket", { ticket: "missing" }, ["ticket 12"], stopped),
  row("work that another job has", { slot: "busy" }, ["ticket 12", "reserve land r1"], stopped),
  row("a refused reservation", { slot: "failed" }, ["ticket 12", "reserve land r1"], stopped),
  row("a failed assignment", { owner: "failed" }, taken, stopped),
  row("a new assignee, open", { change: "open" }, [...taken, "look r2"], open),
  row("a new assignee, queued", { change: "queued" }, [...taken, "look r2"], delivering),
  row("a new assignee, merged", { change: "merged" }, [...taken, "look r2"], delivering),
  row("a new assignee, closed", { change: "closed" }, [...taken, "look r2"], stopped),
  row("a kept assignee, open", { owner: "kept", change: "open" }, [...taken, "look r1"], open),
  row(
    "a kept assignee, queued",
    { owner: "kept", change: "queued" },
    [...taken, "look r1"],
    delivering,
  ),
  row(
    "a kept assignee, merged",
    { owner: "kept", change: "merged" },
    [...taken, "look r1"],
    delivering,
  ),
  row(
    "a kept assignee, closed",
    { owner: "kept", change: "closed" },
    [...taken, "look r1"],
    stopped,
  ),
  row(
    "no change and a plan that fits",
    { plan: "fits" },
    [...taken, "look r2", "check r2 by scribe"],
    ready("saved", 2),
  ),
  row(
    "a kept assignee, no change and a plan that fits",
    { owner: "kept", plan: "fits" },
    [...taken, "look r1", "check r1 by scribe"],
    ready("saved", 1),
  ),
  row(
    "no change and a plan nobody can judge",
    { plan: "unsure" },
    [...taken, "look r2", "check r2 by scribe"],
    stopped,
  ),
  row(
    "no change and no plan",
    {},
    [...taken, "look r2", "check r2 by scribe", "prepare r2 by scribe"],
    ready("new", 2),
  ),
  row(
    "a kept assignee, no change and no plan",
    { owner: "kept" },
    [...taken, "look r1", "check r1 by scribe", "prepare r1 by scribe"],
    ready("new", 1),
  ),
  row(
    "no change and a turn that is cut off",
    { turn: "cut" },
    [...taken, "look r2", "check r2 by scribe", "prepare r2 by scribe"],
    stopped,
  ),
  row(
    "no change and a planner that needs a plan twice",
    { turn: "again" },
    [...taken, "look r2", "check r2 by scribe", "prepare r2 by scribe", "check r2 by scribe"],
    stopped,
  ),
  row(
    "no change and a planner with a question",
    { turn: "asks" },
    [...taken, "look r2", "check r2 by scribe", "prepare r2 by scribe", "answer support"],
    ready("support", 2),
  ),
];
const named = (what: string) => rows.find((each) => each.what === what)!;
const asking = named("no change and a planner with a question");

// Plants: `kept` or `held` to `@planner.check`; `held` also to `@change.read`; `queued` to `open!`; `max 2`; `absent` to `@planner.prepare`.
for (const { what, says, calls, ends } of rows)
  it.effect(`P1 scenario: ${what} goes one way, and each host is asked once, in order`, () =>
    run(
      Effect.gen(function* () {
        const f = yield* deskOf(says);
        const life = yield* f.open;
        const job = yield* f.start(life);
        if (says.turn === "again") {
          yield* f.heard("prepare");
          yield* f.askAgain(life, job);
        }
        if (says.turn === "asks") yield* f.choose(life, job, "support");
        expect(yield* life.ends(job)).toMatchObject(ends);
        expect(f.calls).toEqual(calls);
      }),
    ),
  );

const waits: readonly PrepareChange.Quiet[] = [
  { _tag: "publishing", writer: "writer" },
  { _tag: "ending", job: "job" },
  { _tag: "records" },
  { _tag: "branch", branch: "fabrikalfa/help" },
  { _tag: "missing", change: 3 },
  { _tag: "host" },
];
const found = named("a new assignee, open");
/** Who cannot answer and how, and the row that follows once it can. */
const silences: readonly (readonly [
  PrepareChange.Step,
  readonly PrepareChange.Quiet[],
  typeof asking,
])[] = [
  ["ticket", ["says so", "is silent"], found],
  ["reserve", ["says so", "is silent"], found],
  ["assign", ["says so", "is silent"], found],
  ["look", [...waits, "is silent"], found],
  ["look", [{ _tag: "host" }], named("a kept assignee, no change and a plan that fits")],
  ["check", ["says so", "is silent"], named("no change and a plan that fits")],
  ["prepare", ["is silent"], named("no change and no plan")],
  ["answer", ["says so", "is silent"], asking],
];
/** Repeated asks of the same thing count once here: how often a host is asked again is not this law's. */
const once = (calls: readonly string[]) => calls.filter((call, n) => call !== calls[n - 1]);
// Plants: a reader that says `absent` while it waits; `@change: ended -> @planner.check`.
for (const [step, hows, after] of silences)
  for (const how of hows)
    it.effect(
      `P2 scenario: ${step} ${typeof how === "string" ? how : "waits for " + how._tag}, also after a restart, and then ${after.what}`,
      () =>
        run(
          Effect.gen(function* () {
            const f = yield* deskOf(after.says);
            const at = after.calls.findIndex((call) => call.startsWith(step + " "));
            const before = after.calls.slice(0, at + 1);
            f.hush(step, how);
            /** This host is asked, after the calls that were there, and no other one is. */
            const nothing = Effect.fnUntraced(function* (asked = 0) {
              yield* f.heard(step, asked);
              yield* passes(25);
              expect(once(f.calls)).toEqual(before);
            });
            const job = yield* Effect.scoped(
              Effect.gen(function* () {
                const life = yield* f.open;
                const started = yield* f.start(life);
                if (step === "answer") yield* f.choose(life, started, "support");
                yield* nothing();
                expect(yield* life.told(started)).toEqual([]);
                return started;
              }),
            );
            const asked = f.calls.length;
            // Known fault: a project does not finish opening while a restarted step waits for its host, so this law opens it beside the
            // moving clock. It shows only that no planner is asked meanwhile: https://github.com/kamp-us/tea-fabrika/issues/4493
            const opening = yield* Effect.forkScoped(f.open);
            yield* nothing(asked);
            f.speak();
            yield* until(
              "the open project",
              Effect.sync(() => opening.pollUnsafe()),
            );
            const life = yield* Fiber.join(opening);
            expect(yield* life.ends(job)).toMatchObject(after.ends);
            expect(once(f.calls)).toEqual(after.calls);
          }),
        ),
    );

/** The end of a job whose step was refused. Only its starter reads why. */
const refused = [{ _tag: "ended", reason: { _tag: "defect", class: "Refused" } }];
const refusals: readonly (readonly [
  string,
  Partial<PrepareChange.Says>,
  PrepareChange.Step | undefined,
  readonly string[],
])[] = [
  ["a ticket record that is silent for a minute", {}, "ticket", ["ticket 12"]],
  ["an assignment without an answer for a minute", {}, "assign", taken],
  ["a reader that this job may not ask", { change: "denied" }, undefined, [...taken, "look r2"]],
  ["a reader that can never tell", { change: "invalid" }, undefined, [...taken, "look r2"]],
];
for (const [what, says, silent, calls] of refusals)
  it.effect(`P2 scenario: ${what} ends the job, and no planner is asked`, () =>
    run(
      Effect.gen(function* () {
        const f = yield* deskOf(says);
        if (silent) f.hush(silent, "says so");
        const life = yield* f.open;
        const job = yield* f.start(life);
        expect(yield* life.ends(job)).toMatchObject(refused);
        expect(once(f.calls)).toEqual(calls);
      }),
    ),
  );

/** The project is closed once these calls came, counted over all its lives. `answered`: the host's answer had left by then. */
const stops: readonly (readonly [readonly number[], answered: boolean])[] = [
  ...asking.calls.flatMap((_, n) => [[[n + 1], false] as const, [[n + 1], true] as const]),
  [[3, 6], false],
];
// Plant: a stand-in host that forgets the request it saw and does the work again.
for (const [at, answered] of stops)
  it.effect(
    `P3 scenario: a stop ${answered ? "after" : "in the middle of"} call ${at.join(" and ")} loses nothing and does nothing twice`,
    () =>
      run(
        Effect.gen(function* () {
          const f = yield* deskOf(asking.says);
          let job: Effect.Success<ReturnType<typeof f.start>> | undefined;
          let chosen = false;
          /** One life of the project. A person answers the question once it is there, in whichever life that is. */
          const live = Effect.fnUntraced(function* (stop?: number) {
            const life = yield* f.open;
            const reached = stop === undefined ? undefined : yield* f.stopAt(stop, answered);
            job ??= yield* f.start(life);
            if (!chosen && (stop === undefined || stop === asking.calls.length)) {
              yield* f.choose(life, job, "support");
              chosen = true;
            }
            if (reached) return yield* reached;
            expect(yield* life.ends(job)).toMatchObject(asking.ends);
          });
          for (const stop of at) yield* Effect.scoped(live(stop));
          yield* live();
          expect(f.done).toEqual(asking.calls);
          expect(once(f.calls)).toEqual(asking.calls);
        }),
      ),
  );

/** What the planner's agent answers. `good` is the one file of the first commit. */
const PLAN = "# Plan\n\nAdd the link.\n\n# Files this plan relies on\n\n- good\n";
/** Every row in `os/turns` of one planning turn that `@scribe` ran to its end for this job. */
const oneTurn = (job: string) => [
  {
    _tag: "job",
    job,
    step: { program: "/packs/fabrika/work/plan_work" },
    agent: { _tag: "agent", id: "scribe" },
    payer: "member",
    work: '{"ticket":1,"kind":"land"}',
  },
  { _tag: "yes" },
  { _tag: "told", report: { _tag: "ended", reason: "end_turn" } },
  { _tag: "told", report: { _tag: "cost", count: 0, cost: { amount: 0.5, currency: "USD" } } },
];
const plannedWith = Schema.decodeUnknownSync(
  Schema.Tuple([
    Schema.Struct({
      data: Schema.Struct({
        plan: Schema.Struct({ parts: Schema.Array(Schema.Struct({ text: Schema.String })) }),
      }),
    }),
  ]),
);
/** What the first job left behind, and how the next job ends. Only `none` may buy a planning turn. */
const stories: Record<PrepareChange.Left, (commit: string) => readonly object[]> = {
  none: () => ending("ready", { brief: { ticket: 1 }, plan: { ticket: 1 } }),
  open: (commit) => ending("open", { commit }),
  queued: (commit) => ending("delivering", { commit }),
  merged: (commit) => ending("delivering", { commit }),
  closed: () => stopped,
};
const NOOR = { _tag: "human", id: "noor" };
// Plants: take the assignee over; let the reader skip requests with no end; say `absent` for a change that is there; pay twice for one request.
for (const [left, ends] of Object.entries(stories))
  it.effect(`P4 scenario: a job after one that was stopped finds its change: ${left}`, () =>
    run(
      Effect.gen(function* () {
        const f = yield* world(withFirst, BRANCH, PLAN);
        // SAFETY: the keys of `stories` are these.
        const what = left as PrepareChange.Left;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const life = yield* f.open;
            yield* f.file(life);
            yield* f.works(life, what);
          }),
        );
        yield* f.moves(what);
        const life = yield* f.open;
        const job = yield* f.start(life);
        const commit = what === "none" ? "" : yield* f.commit;
        const ended = yield* life.ends(job);
        const turns = (yield* f.turns(life)).map(({ body }) => body);
        if (what === "none") expect(turns).toMatchObject(oneTurn(job.id));
        else expect(turns).toEqual([]);
        expect(ended).toMatchObject(ends(commit));
        expect((yield* f.ticketOf(life)).assignee).toEqual(NOOR);
        if (what !== "none") return;
        const [{ data }] = plannedWith(ended);
        expect(data.plan.parts.map(({ text }) => text).join("")).toBe(PLAN);
      }),
    ),
  );
const waiting = Effect.fnUntraced(function* (
  f: Effect.Success<ReturnType<typeof world>>,
  gate: keyof typeof f.gates,
  after: "decision" | "settled",
) {
  const life = yield* f.open;
  yield* f.file(life);
  yield* f.gates[gate].close;
  yield* f.works(life, "open", after);
  const job = yield* f.start(life);
  const why = yield* until(
    "the wait",
    Effect.map(f.waits(life, job), (all) => all[0]),
  );
  expect(why).toMatchObject([{ _tag: "publishing" }]);
  yield* passes(25);
  expect(yield* life.told(job)).toEqual([]);
  expect(yield* f.turns(life)).toEqual([]);
  return { life, job };
});
it.effect(
  "P4 scenario: a job waits for the push of a stopped one, and says open once it ended",
  () =>
    run(
      Effect.gen(function* () {
        const f = yield* world(withFirst, BRANCH, PLAN);
        const { life, job } = yield* waiting(f, "opened", "settled");
        yield* f.gates.opened.open;
        const ended = yield* life.ends(job);
        expect(yield* f.turns(life)).toEqual([]);
        expect(ended).toMatchObject(ending("open", { commit: yield* f.commit }));
        expect((yield* f.ticketOf(life)).assignee).toEqual(NOOR);
      }),
    ),
);
// It stops at the wait. Once such a push goes on, it leaves a branch that no job can finish: https://github.com/kamp-us/tea-fabrika/issues/4595
it.effect(
  "P4 scenario: a push of a stopped job that the code host has nothing of yet buys no plan",
  () =>
    run(
      Effect.gen(function* () {
        yield* waiting(yield* world(withFirst, BRANCH, PLAN), "push", "decision");
      }),
    ),
);
