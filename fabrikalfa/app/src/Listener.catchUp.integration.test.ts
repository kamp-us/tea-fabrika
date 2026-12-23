// RC1 to RC7 of ticket 3521: a dropped delivery and a listener that stops, on the real project host over an SQLite file, with the real listener,
// the real receiver, the local code host and a scripted GitHub. The listener stops by a close and reopen of the project host in this process,
// or by a real crash its supervisor restarts; a killed process of the operating system and a person who approves one more attempt are left
// out. Deliveries and secrets are made up, and nothing reaches GitHub.
import { createRequire } from "node:module";

import { NodeServices } from "@effect/platform-node";
import { beforeAll, expect, it } from "@effect/vitest";
import { Errors } from "@kalfa/codehost";
import { Setting } from "@kalfa/config";
import { Revision } from "@kalfa/ledger";
import { SendDoor } from "@kalfa/os";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, FileSystem, Layer, Schema, type Scope, Stream } from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import type * as Scripted from "./Listener.catchUp.test-support.ts";
import type * as Support from "./Listener.deliveries.test-support.ts";
import type * as Project from "./Listener.project.test-support.ts";
import type { Kind } from "./Listener.test-support.ts";

const load = createRequire(import.meta.url);
const { scene, until, values }: typeof Project = load("./Listener.project.test-support.ts");
const { changing, inboxOf, receiving }: typeof Support = load(
  "./Listener.deliveries.test-support.ts",
);
const { scriptedGitHub }: typeof Scripted = load("./Listener.catchUp.test-support.ts");
const { catchingUp }: typeof import("./Listener.ts") = load("./Listener.ts");
const { buildPacks }: typeof import("./Packs.ts") = load("./Packs.ts");
type App = Support.App;
type Started = Support.Started;
type Open = Parameters<Support.Lab["open"]>;
type Checking = NonNullable<Open[2]>;

let pack: Effect.Success<ReturnType<typeof buildPacks>>;
beforeAll(async () => {
  pack = await Effect.runPromise(
    buildPacks("es2022").pipe(
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
    ),
  );
});

/** One law's project and its GitHub, on a file of its own, on the live clock. */
const lab = <A, E>(
  law: (
    f: Support.Lab,
    github: Effect.Success<typeof scriptedGitHub>,
  ) => Effect.Effect<A, E, Scope.Scope>,
  given: Omit<Project.Given, "github"> = {},
) =>
  Effect.gen(function* () {
    const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    const github = yield* scriptedGitHub;
    return yield* law(
      yield* scene(dir + "/project.db", pack, { ...given, github: github.service }),
      github,
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive);

const watchOf = (subject: Schema.Json, every?: number) => ({
  _tag: "watch",
  data: every === undefined ? { subject } : { subject, every: { _tag: "Millis", value: every } },
});
/** Waits until something the recorder keeps is so. */
const when = (is: () => boolean) => until(Effect.sync(() => is() || undefined));
/** Pull request 41 and commit 42 of the laws: two watches of one listener, on two kinds of subject. */
const FORTY_ONE = "reviews" satisfies Kind;
const FORTY_TWO = "checks" satisfies Kind;

const Death = { call: 0 };
/** A host whose check of a delivery dies, and the listener's step with it, for the next `Death.call` deliveries, before that step did anything. */
const dying: Checking = {
  read: Effect.void,
  call: (check) =>
    Effect.suspend(() => {
      if (Death.call <= 0) return check;
      Death.call -= 1;
      return Effect.die(new Error("the listener crashed"));
    }),
};

/** Opens the project host as the app does: the listener under its name, the receiver over it, and the follower that wakes each new life. */
const opened = Effect.fnUntraced(function* (
  f: Support.Lab,
  github: Effect.Success<typeof scriptedGitHub>,
  before?: Started,
) {
  const passes = github.passes.length;
  const app = yield* f.open(undefined, undefined, dying);
  const listener = before ?? (yield* app.start("10min"));
  const { deliver } = yield* receiving(f, app, listener.to.name);
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      github.world.receiver = (id, telling) => deliver(id, telling).pipe(Effect.orDie);
    }),
    () =>
      Effect.sync(() => {
        delete github.world.receiver;
      }),
  );
  yield* catchingUp(app.runner, app.ledger, listener.to.name, values).pipe(
    Effect.provideService(SendDoor, f.door),
  );
  // (a new life's catch-up asks for the pass in the same step as its reads)
  const caughtUp = when(() => github.passes.length > passes).pipe(
    Effect.timeoutOrElse({
      duration: "20 seconds",
      orElse: () => Effect.die(new Error("the new life never asked for a catch-up")),
    }),
  );
  return { app, listener, caughtUp };
});

/** The distinct reads asked of one watch, by token, in order: a read sent again after a stop keeps its token. */
const readsOf = (app: App, watch: string) => [
  ...new Set(app.asked.filter(({ read }) => read.watch === watch).map(({ token }) => token.id)),
];
/** How often the host took an answer under this read's token. */
const taken = (app: App, token: string) =>
  app.offers.filter(({ key, took }) => took === true && key.includes(token)).length;

/** The pids of the lives the listener has had, by the facts the project host wrote. */
const livesOf = (app: App, { to }: Started) =>
  Stream.runCollect(app.ledger.read(ProcessLedger.streamOf(to.name), Revision.make(0))).pipe(
    Effect.map((rows) =>
      rows
        .map(({ body }) => body)
        .filter(Schema.is(ProcessLedger.Started))
        .map(({ pid }) => pid),
    ),
  );

/** Lets one more watch be asked and answered: whatever the listener was sent before it has been read by then. */
const settle = Effect.fnUntraced(function* (
  f: Support.Lab,
  app: App,
  listener: Started,
  id: string,
) {
  const watch = yield* app.send(listener, id, watchOf({ ...f.local.subjects.changeRequest }));
  yield* app.told(listener, [watch], 1);
});

// RC1. Plants: put back `now + every` after a failed read, and 41's next try is an interval away; emit on every success, and the late timer and
// the redelivery each tell the change again.
it.effect(
  "RC1 scenario: with every delivery dropped, 41's due read fails and 42's answers unchanged: 42 moves on alone, 41 is tried again well within its interval and its change is told once; a later timer and the redelivery of that change tell nothing more",
  () =>
    lab((f, github) =>
      Effect.gen(function* () {
        const every = 6000;
        const { app, listener, caughtUp } = yield* opened(f, github);
        yield* caughtUp;
        const change = changing(f.local);
        const w41 = yield* app.send(
          listener,
          "w41",
          watchOf({ ...f.local.subjects[FORTY_ONE] }, every),
        );
        const w42 = yield* app.send(
          listener,
          "w42",
          watchOf({ ...f.local.subjects[FORTY_TWO] }, every),
        );
        yield* app.told(listener, [w41, w42], 1);
        const zero = yield* app.due(listener, w41);

        // The next read of 41, which its own deadline asks, finds the host out.
        let failures = 0;
        f.gate.before = Effect.suspend(() => {
          if (f.reads.at(-1) !== FORTY_ONE || failures > 0) return Effect.void;
          failures += 1;
          return Effect.fail(new Errors.HostUnavailable({}));
        });
        const telling = yield* change(FORTY_ONE, 41);
        expect(yield* github.drops("d41", telling), "nobody answered GitHub").toBe(0);
        yield* when(() => failures === 1);
        yield* when(() => readsOf(app, w42).length === 2);
        const [, failed] = readsOf(app, w41);
        yield* when(() => taken(app, failed!) === 1);
        const after = yield* app.due(listener, w41);
        expect(after.checked, "a failed read is no check").toBe(zero.checked);
        const next = Date.parse(after.due!) - Date.parse(zero.checked!);
        expect(next, "41 is tried again").toBeGreaterThan(every);
        expect(next, "well before another interval has gone by").toBeLessThan(2 * every);
        const other = yield* app.due(listener, w42);
        expect(Date.parse(other.checked!), "42 is checked").toBeGreaterThan(
          Date.parse(zero.checked!),
        );
        yield* app.told(listener, [w41], 2);
        expect(yield* app.answered(listener, w42), "42 is told nothing").toHaveLength(1);

        // The next deadline, late to the news, and then GitHub's own copy of it.
        const reads = readsOf(app, w41).length;
        yield* when(() => readsOf(app, w41).length > reads);
        yield* app.send(listener, "catch", { _tag: "catch_up", data: {} });
        yield* when(() => github.asked.length === 1);
        yield* when(() => github.rows.length === 2);
        expect(github.rows.at(-1), "the redelivery got through").toMatchObject({
          guid: "d41",
          redelivery: true,
          code: 202,
        });
        yield* settle(f, app, listener, "settle");
        expect(yield* app.answered(listener, w41), "one change, told once").toHaveLength(2);
        expect(yield* app.answered(listener, w42)).toHaveLength(1);
      }),
    ),
);

// RC2. Plant: never call `redeliver`, and GitHub is asked for nothing.
it.effect(
  "RC2 scenario: a delivery that nobody took while the listener was down is asked for once after the reopen; GitHub sends the signed bytes to the real receiver again, and the change is told once",
  () =>
    lab((f, github) =>
      Effect.gen(function* () {
        const change = changing(f.local);
        const { listener, watch } = yield* Effect.scoped(
          Effect.gen(function* () {
            const { app, listener, caughtUp } = yield* opened(f, github);
            yield* caughtUp;
            const watch = yield* app.send(listener, "w", watchOf({ ...f.local.subjects.checks }));
            yield* app.told(listener, [watch], 1);
            return { listener, watch };
          }),
        );
        const code = yield* github.happens("down", yield* change("checks", 21));
        expect(code, "GitHub was told no").not.toBe(202);
        const { app, caughtUp } = yield* opened(f, github, listener);
        yield* caughtUp;
        yield* when(() => github.rows.length === 2);
        expect(github.asked, "asked for, once").toEqual(["down"]);
        expect(github.rows[1], "and taken").toMatchObject({ redelivery: true, code: 202 });
        yield* app.told(listener, [watch], 2);
        // A later pass finds it done.
        const passes = github.passes.length;
        yield* app.send(listener, "again", { _tag: "catch_up", data: {} });
        yield* when(() => github.passes.length > passes);
        yield* settle(f, app, listener, "settle");
        expect(github.asked, "never twice").toEqual(["down"]);
        expect(yield* app.answered(listener, watch), "one change, told once").toHaveLength(2);
        const saved = (yield* inboxOf(app, listener.to.name)).filter(
          ({ send }) => send.local === "github:down",
        );
        expect(saved, "one saved message").toHaveLength(1);
      }),
    ),
);

const HELD = { restarts: 4, readTimeout: Setting.DurationText.make("40 seconds") };

// RC3. Plants: send a new life's `catch_up` without `again`, and 41 has no second read; read the idle watches at once, and 42 is asked before
// 41's old read has ended; send only when the host opens, and the crash case has to wait for the timer.
for (const how of ["close", "crash"] as const)
  for (const left of ["unfinished", "none"] as const)
    it.effect(
      `RC3 scenario: a missed delivery and a listener that stops by a ${how}, with ${left === "none" ? "no read in flight" : "41's read unfinished"}, long before its timer: ${left === "none" ? "" : "the old read ends first, once, and then "}every watch is read once at once, and each change is told once`,
      () =>
        lab(
          (f, github) =>
            Effect.gen(function* () {
              const change = changing(f.local);
              let holding = false;
              /** Holds every read of 41 from now on until `holding` is false. */
              f.gate.before = Effect.suspend(() =>
                f.reads.at(-1) === FORTY_ONE && holding
                  ? when(() => !holding).pipe(Effect.asVoid)
                  : Effect.void,
              );
              // GitHub's own copies wait until the new life's reads were counted: each of them wakes a read too.
              let through = false;
              github.world.before = when(() => through).pipe(Effect.asVoid);
              const first = Effect.gen(function* () {
                const { app, listener, caughtUp } = yield* opened(f, github);
                yield* caughtUp;
                const w41 = yield* app.send(
                  listener,
                  "w41",
                  watchOf({ ...f.local.subjects[FORTY_ONE] }),
                );
                const w42 = yield* app.send(
                  listener,
                  "w42",
                  watchOf({ ...f.local.subjects[FORTY_TWO] }),
                );
                yield* app.told(listener, [w41, w42], 1);
                if (left === "unfinished") {
                  holding = true;
                  const reads = f.reads.length;
                  yield* github.happens("d1", yield* change(FORTY_ONE, 31));
                  yield* when(() => f.reads.length > reads);
                }
                // Both change, and neither delivery comes.
                yield* github.drops("d2", yield* change(FORTY_ONE, 32));
                yield* github.drops("d3", yield* change(FORTY_TWO, 33));
                return { app, listener, w41, w42 };
              });
              // (a crash leaves the project host open)
              const before = how === "close" ? yield* Effect.scoped(first) : yield* first;
              const { listener, w41, w42 } = before;
              const old = { w41: readsOf(before.app, w41), w42: readsOf(before.app, w42) };
              const passes = github.passes.length;
              let app = before.app;
              if (how === "close") app = (yield* opened(f, github, listener)).app;
              else {
                // A delivery nobody watches crashes the listener's step, once.
                Death.call = 1;
                yield* github.happens("crash", yield* change("changeRequest", 34));
                yield* until(
                  Effect.map(livesOf(app, listener), (lives) =>
                    lives.length > 1 ? true : undefined,
                  ),
                );
              }
              yield* when(() => github.passes.length > passes);
              const fresh = () => ({
                w41: readsOf(app, w41).filter((token) => !old.w41.includes(token)),
                w42: readsOf(app, w42).filter((token) => !old.w42.includes(token)),
              });
              const unfinished = old.w41.at(-1)!;
              if (left === "unfinished") {
                // (the new life's step is done; what it did not ask by now, it does not ask while 41's old read is open)
                yield* Effect.sleep("500 millis");
                expect(fresh(), "nothing is read before the old read has ended").toEqual({
                  w41: [],
                  w42: [],
                });
                holding = false;
              }
              yield* app.told(listener, [w41, w42], 2);
              yield* when(() => fresh().w41.length > 0 && fresh().w42.length > 0);
              yield* when(() =>
                [...fresh().w41, ...fresh().w42].every((token) => taken(app, token) > 0),
              );
              if (left === "unfinished")
                expect(taken(app, unfinished), "the old read, answered once").toBe(1);
              yield* settle(f, app, listener, "settle");
              expect(fresh().w41, "41 is read once for the new life").toHaveLength(1);
              expect(fresh().w42, "42 is read once for the new life").toHaveLength(1);

              through = true;
              yield* when(() => github.rows.filter(({ redelivery }) => redelivery).length === 2);
              yield* settle(f, app, listener, "settle-again");
              expect(github.asked.toSorted(), "each missed delivery, once").toEqual(["d2", "d3"]);
              expect(yield* app.answered(listener, w41), "41's change, once").toHaveLength(2);
              expect(yield* app.answered(listener, w42), "42's change, once").toHaveLength(2);
            }),
          HELD,
        ),
    );

// RC4. Plant: keep the choice in memory only, asking for every failed original of a new host life, and the one GitHub took is asked for twice.
it.effect(
  "RC4 scenario: the project host closes in the middle of a pass over three failed deliveries: after the reopen all three were asked for, and the one GitHub already lists again is not asked for a second time",
  () =>
    lab((f, github) =>
      Effect.gen(function* () {
        const change = changing(f.local);
        const listener = yield* Effect.scoped(
          Effect.gen(function* () {
            const { app, listener, caughtUp } = yield* opened(f, github);
            yield* caughtUp;
            for (const [n, guid] of ["one", "two", "three"].entries())
              yield* github.drops(guid, yield* change("checks", 40 + n));
            let asks = 0;
            github.world.before = Effect.suspend(() =>
              (asks += 1) > 1 ? Effect.never : Effect.void,
            );
            yield* app.send(listener, "pass", { _tag: "catch_up", data: {} });
            yield* when(() => asks === 2);
            yield* when(() => github.rows.length === 4);
            return listener;
          }),
        );
        expect(github.asked, "the pass had asked for one").toHaveLength(1);
        github.world.before = Effect.void;
        yield* opened(f, github, listener);
        yield* when(() => github.rows.length === 6);
        expect(github.asked.toSorted(), "each once").toEqual(["one", "three", "two"]);
      }),
    ),
);

const LIVES = 4;

// RC5. Plants: ask each open read again on every new life, and the queued messages add up; send on every fact about the process and not only a
// new life, and there are more passes than lives; make the redeliverer anew for each pass, and a later pass walks the whole window; save the
// end whoever is at fault, and the next open starts nothing.
it.effect(
  "RC5 scenario: a listener that crashes in a loop, supervised with four restarts: the messages of three lives that wait together ask at most two reads of each watch and a pass per life at most, each short, and every watch is read after the last life began; once the policy gives up nothing more is read or asked while the host is open; the trouble was the host's, so the next open starts the listener once more, and it reads every watch again",
  () =>
    lab(
      (f, github) =>
        Effect.gen(function* () {
          const change = changing(f.local);
          const { listener, w41, w42 } = yield* Effect.scoped(
            Effect.gen(function* () {
              // (a window with several pages, all of them fine)
              for (let n = 0; n < 6; n += 1) {
                github.world.receiver = () => Effect.succeed(202);
                yield* github.happens(`old${n}`, yield* change("changeRequest", 50 + n));
              }
              yield* github.age;
              const { app, listener, caughtUp } = yield* opened(f, github);
              yield* caughtUp;
              const w41 = yield* app.send(
                listener,
                "w41",
                watchOf({ ...f.local.subjects[FORTY_ONE] }),
              );
              const w42 = yield* app.send(
                listener,
                "w42",
                watchOf({ ...f.local.subjects[FORTY_TWO] }),
              );
              yield* app.told(listener, [w41, w42], 1);
              yield* when(() => (github.passes[0] ?? 0) >= 3);
              expect(github.passes, "the first pass of a host reads the whole window").toEqual([3]);
              const tokens = () => readsOf(app, w41).length + readsOf(app, w42).length;
              const read = tokens();

              // Three lives die of one message before any of them reads its own.
              Death.call = 3;
              yield* change(FORTY_ONE, 60);
              yield* github.happens("loop", yield* change("changeRequest", 61));
              yield* until(
                Effect.map(livesOf(app, listener), (all) =>
                  all.length === LIVES ? true : undefined,
                ),
              );
              yield* app.told(listener, [w41], 2);
              yield* settle(f, app, listener, "settle");
              yield* settle(f, app, listener, "settle-again");
              // (the last life's pass may still wait for its turn, and it is to be counted before the end)
              yield* when(github.isQuiet);
              const last = (yield* livesOf(app, listener)).at(-1)!;
              const inbox = (yield* inboxOf(app, listener.to.name)).map(({ send }) => send.local);
              expect(inbox, "the last life sent its own").toContain("life:" + last);
              for (const watch of [w41, w42]) {
                const reads = readsOf(app, watch).length - 1;
                expect(reads, "read after the last life began").toBeGreaterThan(0);
                expect(reads, "however many lives waited").toBeLessThanOrEqual(2);
              }
              expect(github.passes.length - 1, "a pass per life at most").toBeLessThanOrEqual(3);
              expect(
                github.passes.slice(1).every((pages) => pages === 1),
                "and none walks the old window again",
              ).toBe(true);
              expect(yield* app.answered(listener, w41), "the change, once").toHaveLength(2);

              // Now it dies for good.
              Death.call = 1000;
              const before = { reads: tokens(), passes: github.passes.length };
              yield* github.happens("poison", yield* change("changeRequest", 62));
              yield* until(
                Effect.map(app.runner.whereis(listener.to.name), (found) =>
                  found._tag === "None" ? true : undefined,
                ),
              );
              const lives = yield* until(
                Effect.map(livesOf(app, listener), (all) =>
                  all.length === LIVES + HELD.restarts ? all.length : undefined,
                ),
              );
              yield* Effect.sleep("2 seconds");
              expect((yield* livesOf(app, listener)).length, "it stays ended").toBe(lives);
              expect(tokens(), "no read").toBe(before.reads);
              expect(github.passes.length, "no pass").toBe(before.passes);
              expect(read).toBe(2);
              return { listener, w41, w42 };
            }),
          );
          Death.call = 0;
          const passes = github.passes.length;
          const { app } = yield* opened(f, github, listener);
          yield* when(
            () =>
              github.passes.length > passes &&
              [w41, w42].every((watch) => readsOf(app, watch).length > 0),
          );
          // (and nothing more starts)
          yield* Effect.sleep("2 seconds");
          expect((yield* livesOf(app, listener)).length, "the reopen starts it once").toBe(
            LIVES + HELD.restarts + 1,
          );
          for (const watch of [w41, w42])
            expect([1, 2], "and it reads each watch").toContain(readsOf(app, watch).length);
          const more = github.passes.length - passes;
          expect(more, "and asks for a pass").toBeGreaterThan(0);
          expect(more, "one per life that waited at most").toBeLessThanOrEqual(HELD.restarts + 1);
        }),
      HELD,
    ),
);

// RC6. Plants: run a pass without waiting for its turn, and the list is asked for again while the first request is open; let every request
// wait its own turn, and three more passes run where one is enough.
it.effect(
  "RC6 scenario: three `catch_up` that arrive while a pass waits for GitHub's list make one more pass between them: no second request for the list while the first is open, and the missed delivery is asked for once",
  () =>
    lab(
      (f, github) =>
        Effect.gen(function* () {
          const change = changing(f.local);
          const { app, listener, caughtUp } = yield* opened(f, github);
          yield* caughtUp;
          yield* github.drops("d", yield* change("checks", 21));
          const passes = github.passes.length;
          const send = (id: string) => app.send(listener, id, { _tag: "catch_up", data: {} });
          let holding = true;
          let requests = 0;
          github.world.listing = Effect.suspend(() => {
            requests += 1;
            return when(() => !holding).pipe(Effect.asVoid);
          });
          yield* send("first");
          yield* when(() => requests === 1);
          for (const id of ["second", "third", "fourth"]) yield* send(id);
          yield* settle(f, app, listener, "settle");
          yield* settle(f, app, listener, "settle-again");
          expect(requests, "one request for the list while it is open").toBe(1);

          holding = false;
          yield* when(() => github.rows.length === 2);
          yield* when(() => github.passes.length >= passes + 2);
          // (a later request's own pass comes after every pass that already waited)
          yield* send("last");
          yield* when(() => github.passes.length >= passes + 3);
          yield* settle(f, app, listener, "settle-last");
          expect(github.passes.length - passes, "the held pass, one more, and the last one's").toBe(
            3,
          );
          expect(github.asked, "the missed delivery, once").toEqual(["d"]);
        }),
      // (the list is held open while the listener takes five more messages, so one request may take long)
      HELD,
    ),
);

// RC7. Plant: let the scripted GitHub number an attempt before it waits for the receiver, without taking the number: the held redelivery and
// the second dropped delivery get one id, which GitHub never gives twice.
it.effect(
  "RC7 scenario: two bursts of three `catch_up`, each while a pass waits for GitHub's list, and a second delivery dropped while the first is still on its way again: four passes with one last request, each delivery asked for once and taken, every attempt under its own id",
  () =>
    lab(
      (f, github) =>
        Effect.gen(function* () {
          const change = changing(f.local);
          const { app, listener, caughtUp } = yield* opened(f, github);
          yield* caughtUp;
          const passes = github.passes.length;
          const send = (id: string) => app.send(listener, id, { _tag: "catch_up", data: {} });
          /** The receiver keeps the first delivery's second attempt until the law lets it in. */
          let entered = false;
          let admitted = false;
          const receiver = github.world.receiver!;
          github.world.receiver = (id, telling) =>
            Effect.suspend(() => {
              if (id !== "d1") return receiver(id, telling);
              entered = true;
              return Effect.andThen(
                when(() => admitted),
                receiver(id, telling),
              );
            });
          /** The first two requests for the list are each held until the law returns it. */
          let requests = 0;
          let returned = 0;
          github.world.listing = Effect.suspend(() => {
            const request = (requests += 1);
            return request > 2 ? Effect.void : when(() => returned >= request).pipe(Effect.asVoid);
          });
          const burst = Effect.fnUntraced(function* (ids: ReadonlyArray<string>) {
            for (const id of ids) yield* send(id);
            yield* settle(f, app, listener, "settle-" + ids[0]);
          });

          yield* github.drops("d1", yield* change("checks", 21));
          yield* send("first");
          yield* when(() => requests === 1);
          yield* burst(["second", "third"]);
          returned = 1;
          yield* when(() => entered && requests === 2);
          yield* burst(["fourth", "fifth", "sixth"]);
          yield* github.drops("d2", yield* change("checks", 22));
          admitted = true;
          yield* when(() => github.rows.length === 3);
          expect(
            new Set(github.rows.map(({ id }) => id)).size,
            "every attempt has its own id",
          ).toBe(github.rows.length);

          returned = 2;
          yield* when(() => github.rows.length === 4);
          yield* when(() => github.passes.length >= passes + 3);
          yield* send("last");
          yield* when(() => github.passes.length >= passes + 4);
          yield* settle(f, app, listener, "settle-last");
          expect(github.passes.length - passes, "two, one more, and the last one's").toBe(4);
          expect(github.asked, "each delivery, once").toEqual(["d1", "d2"]);
          expect(
            github.rows
              .filter(({ redelivery }) => redelivery)
              .map(({ guid, code }) => [guid, code]),
            "and both taken",
          ).toEqual([
            ["d1", 202],
            ["d2", 202],
          ]);
          expect(new Set(github.rows.map(({ id }) => id)).size).toBe(4);
        }),
      HELD,
    ),
);
