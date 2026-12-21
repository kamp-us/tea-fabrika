// LJ1 to LJ7: the listener's provider over a real project file and the real local code host. Each law builds the pack, opens the project
// host on an SQLite file, and stops and starts it as a computer does. No process of the operating system, no network and no GitHub.
import { createRequire } from "node:module";

import { NodeServices } from "@effect/platform-node";
import { beforeAll, expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, FileSystem, Layer, type Schema, type Scope } from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import type * as Project from "./Listener.project.test-support.ts";
import type { Kind } from "./Listener.test-support.ts";

const load = createRequire(import.meta.url);
const {
  defects,
  KINDS,
  pick,
  readErrors,
  REPO,
  SEED,
}: typeof import("./Listener.test-support.ts") = load("./Listener.test-support.ts");
const { failed, scene, until }: typeof Project = load("./Listener.project.test-support.ts");
const { buildPacks }: typeof import("./Packs.ts") = load("./Packs.ts");

let pack: Effect.Success<ReturnType<typeof buildPacks>>;
beforeAll(async () => {
  pack = await Effect.runPromise(
    buildPacks("es2022").pipe(
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
    ),
  );
});

const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 4 }), seed: SEED } };

/** One law's project, on a file of its own, on the live clock. */
const lab = <A, E>(
  law: (f: Effect.Success<ReturnType<typeof scene>>) => Effect.Effect<A, E, Scope.Scope>,
) =>
  Effect.gen(function* () {
    const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    return yield* law(yield* scene(dir + "/project.db", pack));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive);

type Lab = Effect.Success<ReturnType<typeof scene>>;
type App = Effect.Success<ReturnType<Lab["open"]>>;
type Started = Effect.Success<ReturnType<App["start"]>>;

const watchOf = (subject: Schema.Json, every?: Schema.Json) => ({
  _tag: "watch",
  data: every === undefined ? { subject } : { subject, every },
});
const millis = (value: number) => ({ _tag: "Millis", value });

/** Waits until a watch was told `count` answers, and gives them. */
const told = (app: App, listener: Started, watch: string, count: number) =>
  Effect.map(app.told(listener, [watch], count), ([all]) => all);

/** Waits until something the recorder keeps is so. */
const when = (is: () => boolean) => until(Effect.sync(() => is() || undefined));

/** Sends one more watch and waits for its answer: whatever was offered before it has been read by then. */
const settle = Effect.fnUntraced(function* (f: Lab, app: App, listener: Started, id: string) {
  const watch = yield* app.send(listener, id, watchOf({ ...f.local.subjects.checks }));
  yield* told(app, listener, watch, 1);
});

/** (f) The stored forms of one watch request: every one is admitted, and each reads as the same request. */
const forms = (subject: { readonly _tag: Kind }, every: number) => {
  const other = subject._tag === "checks" ? { number: 4 } : { commit: "c1" };
  const nanos = { _tag: "Nanos", value: "00" + every + "000001" };
  return {
    plain: watchOf({ ...subject }, millis(every)),
    reordered: {
      data: {
        every: { value: every, _tag: "Millis" },
        subject: Object.fromEntries(Object.entries(subject).toReversed()),
      },
      _tag: "watch",
    },
    "a key in the request": {
      _tag: "watch",
      data: { subject: { ...subject }, every: millis(every), note: "x" },
    },
    "a key in the subject": watchOf({ ...subject, note: "x" }, millis(every)),
    "a key in the interval": watchOf({ ...subject }, { ...millis(every), note: "x" }),
    "a key beside the request": { ...watchOf({ ...subject }, millis(every)), note: "x" },
    "another kind's key": watchOf({ ...subject, ...other }, millis(every)),
    "leading zeros": watchOf({ ...subject }, nanos),
  } satisfies Record<string, Schema.Json>;
};

/** The same message for a watch with no interval of its own. */
const shared = (message: Schema.JsonObject): Schema.Json => {
  const { every: _every, ...data } = message["data"] as Schema.JsonObject;
  return { ...message, data };
};

// LJ1. Plant: give `bind` the message rebuilt from the read's request, and the forms with a key of their own are never answered.
// (four forms at a time: every watch the listener keeps makes each of its steps slower)
for (const from of [0, 4])
  it.effect.prop(
    `LJ1 property (forms ${from + 1} to ${from + 4}): over the local host, a watch request in each form it can be stored in is told its first answer, and after the host changes the next read a timer starts is told too, for a shared and an early watch`,
    { offset: pick([0, 1, 2]), flip: pick([true, false]) },
    ({ offset, flip }) =>
      lab((f) =>
        Effect.gen(function* () {
          const app = yield* f.open();
          const listener = yield* app.start("2sec");
          const watches: Array<{ id: string; kind: Kind; label: string }> = [];
          for (const [n, label] of Object.keys(forms(f.local.subjects.checks, 1)).entries()) {
            if (n < from || n >= from + 4) continue;
            const kind = KINDS[(n + offset) % KINDS.length]!;
            const message = Object.entries(forms(f.local.subjects[kind], 1500))[n]![1];
            const early =
              label.includes("interval") || label.includes("zeros") || (n % 2 === 0) === flip;
            const id = yield* app.send(listener, "w" + n, early ? message : shared(message));
            watches.push({ id, kind, label: label + (early ? ", early" : ", shared") });
          }
          const ids = watches.map(({ id }) => id);
          const before = yield* Effect.forEach(watches, ({ kind }) => f.local.answer(kind));
          for (const [n, all] of (yield* app.told(listener, ids, 1)).entries())
            expect(all, watches[n]!.label).toEqual([before[n]]);
          for (const kind of KINDS) yield* f.local.change(kind);
          const after = yield* Effect.forEach(watches, ({ kind }) => f.local.answer(kind));
          for (const [n, all] of (yield* app.told(listener, ids, 2)).entries())
            expect(all, watches[n]!.label + ", changed").toEqual([before[n], after[n]]);
          expect(
            app.asked.some(({ read }) => read.step.startsWith("timer:")),
            "a timer read",
          ).toBe(true);
          expect(
            app.offers.filter(({ took }) => took === "failed"),
            "no offer failed",
          ).toEqual([]);
        }),
      ),
    depth,
  );

// LJ2. Plant: have the listener's shell emit `canceled` where `step` says `answered`.
it.effect.prop(
  "LJ2 property: a change made while the computer is stopped is told as `answered` exactly once after it starts, and a start with no change tells nothing, for a shared and an early watch stopped idle or with its read in flight",
  {
    kind: pick(KINDS),
    pace: pick(["shared", "early"] as const),
    stopped: pick(["idle", "in flight"] as const),
  },
  ({ kind, pace, stopped }) =>
    lab((f) =>
      Effect.gen(function* () {
        const first = yield* f.local.answer(kind);
        const { listener, watch } = yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.open();
            const listener = yield* app.start("1sec");
            const watch = yield* app.send(
              listener,
              "w",
              watchOf({ ...f.local.subjects[kind] }, pace === "early" ? millis(900) : undefined),
            );
            expect(yield* told(app, listener, watch, 1), "the first answer").toEqual([first]);
            if (stopped === "in flight") {
              f.gate.before = Effect.never;
              const reads = f.reads.length;
              yield* when(() => f.reads.length > reads);
            }
            return { listener, watch };
          }),
        );
        f.gate.before = Effect.void;
        yield* f.local.change(kind);
        const second = yield* f.local.answer(kind);
        for (const start of ["after the change", "with no change"])
          yield* Effect.scoped(
            Effect.gen(function* () {
              const app = yield* f.open();
              expect(yield* told(app, listener, watch, 2), start).toEqual([first, second]);
              // (a watch is read again only once the answer before it was read, so the third answer proves two were)
              yield* when(() => app.offers.filter(({ took }) => took === true).length > 2);
              expect(yield* app.answered(listener, watch), start + ", read again").toEqual([
                first,
                second,
              ]);
            }),
          );
      }),
    ),
  depth,
);

// LJ3. Plant: answer the listener only when the read gave an answer; or send every reason as `unavailable`.
it.effect.prop(
  "LJ3 property: every read that fails, dies, hangs or has a subject codehost refuses ends with its own reason: the watch is due again and unchecked, and a later good read is told",
  {
    kind: pick(KINDS),
    refusal: pick(readErrors.filter(([error]) => error._tag === "HostRefused")),
  },
  ({ kind, refusal }) =>
    lab((f) =>
      Effect.gen(function* () {
        const app = yield* f.open();
        const listener = yield* app.start("10min");
        // (every kind of end, and one drawn reason of a refusal; LA1 holds the reasons apart)
        const ways = [
          ...readErrors
            .filter((each) => each === refusal || each[0]._tag !== "HostRefused")
            .map(([error, reason]) => [error._tag, Effect.fail(error), reason] as const),
          ...Object.entries(defects).map(([name, way]) => [name, way, "unreadable"] as const),
          ["never", Effect.never, "unavailable"] as const,
        ];
        const healed: string[] = [];
        /** The answer offered for a watch's one read says why there is none, in the listener's own words. */
        const says = (watch: string, reason: string, label: string) => {
          const { read, token } = app.asked.find((input) => input.read.watch === watch)!;
          const sent = app.offers.filter((offer) => offer.watch === watch);
          expect(
            sent.map(({ message }) => message),
            label + ": its reason",
          ).toEqual([
            {
              _tag: "@read",
              data: {
                _tag: "tool_answer",
                token,
                result: { _tag: "failure", error: { read, reason } },
              },
            },
          ]);
        };
        for (const [n, [label, way, reason]] of ways.entries()) {
          f.gate.before = way;
          const watch = yield* app.send(
            listener,
            "bad" + n,
            watchOf({ ...f.local.subjects[kind] }),
          );
          expect((yield* app.due(listener, watch)).checked, label + ": unchecked").toBeUndefined();
          says(watch, reason, label);
          healed.push(watch);
        }
        f.gate.before = Effect.void;
        const reads = f.reads.length;
        const refused = yield* app.send(
          listener,
          "refused",
          watchOf({ _tag: "checks", repository: REPO, commit: "abc123" }),
        );
        expect(
          (yield* app.due(listener, refused)).checked,
          "a refused subject: unchecked",
        ).toBeUndefined();
        says(refused, "subject", "a refused subject");
        expect(f.reads.length, "the host is not asked for a refused subject").toBe(reads);
        expect(yield* app.events(listener), "nothing is told").toEqual([]);
        yield* app.send(listener, "again", { _tag: "catch_up", data: {} });
        const answer = yield* f.local.answer(kind);
        expect(yield* app.told(listener, healed, 1)).toEqual(healed.map(() => [answer]));
        yield* app.due(listener, refused);
        expect(yield* app.answered(listener, refused)).toEqual([]);
      }),
    ),
  depth,
);

// LJ4. Plant: end the work when the host answers `false`; or read the host again before each try.
it.effect.prop(
  "LJ4 property: an answer the project host does not take is offered again with the same key and message until it is, from one read of the host, and is told once",
  {
    kind: pick(KINDS),
    refusals: Arbitrary.array(pick(["false", "failed", "defect"] as const), {
      minLength: 1,
      maxLength: 4,
    }),
  },
  ({ kind, refusals }) =>
    lab((f) =>
      Effect.gen(function* () {
        const left = [...refusals];
        const app = yield* f.open((call) => {
          const next = left.shift();
          return next === undefined
            ? call
            : next === "false"
              ? Effect.succeed(false)
              : next === "failed"
                ? failed
                : Effect.die(new Error("the door broke"));
        });
        const listener = yield* app.start("10min");
        const watch = yield* app.send(listener, "w", watchOf({ ...f.local.subjects[kind] }));
        const answer = yield* f.local.answer(kind);
        expect(yield* told(app, listener, watch, 1)).toEqual([answer]);
        expect(f.reads.length, "one read of the host").toBe(1);
        expect(app.offers.map(({ took }) => took)).toEqual([
          ...refusals.map((each) => (each === "false" ? false : "failed")),
          true,
        ]);
        for (const { key, message } of app.offers)
          expect({ key, message }).toEqual({
            key: app.offers[0]!.key,
            message: app.offers[0]!.message,
          });
        yield* settle(f, app, listener, "after");
        expect(yield* app.answered(listener, watch), "told once").toEqual([answer]);
      }),
    ),
  depth,
);

// LJ5. Plant: use the token alone as the answer's key, and the changed answer is a conflict for good.
it.effect.prop(
  "LJ5 property: a read answered before a stop and handed over again after it is taken, whether the host answers the same or not, and the listener keeps the first answer",
  { kind: pick(KINDS), changed: pick(["first", "second"] as const) },
  ({ kind, changed }) =>
    lab((f) =>
      Effect.gen(function* () {
        const answer = yield* f.local.answer(kind);
        const { listener, asked } = yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.open();
            const listener = yield* app.start("10min");
            for (const id of ["one", "two"]) {
              const watch = yield* app.send(listener, id, watchOf({ ...f.local.subjects[kind] }));
              yield* told(app, listener, watch, 1);
            }
            return { listener, asked: [...app.asked] };
          }),
        );
        const app = yield* f.open();
        const order = changed === "first" ? asked : asked.toReversed();
        for (const [n, input] of order.entries()) {
          if (n === 0) yield* f.local.change(kind);
          yield* app.hand(listener.target.id, input);
          yield* when(() => app.offers.filter(({ took }) => took === true).length === n + 1);
          yield* f.local.change(kind);
        }
        expect(
          app.offers.map(({ took }) => took),
          "no offer failed",
        ).toEqual([true, true]);
        yield* settle(f, app, listener, "after");
        for (const input of asked)
          expect(yield* app.answered(listener, input.read.watch), "the first answer stays").toEqual(
            [answer],
          );
      }),
    ),
  depth,
);

// LJ6. Plant: note the reads in work by their watch, and a second read of a watch is never answered.
it.effect.prop(
  "LJ6 property: a read handed over more than once while in work is one read of the host and one answer, two reads of one watch are two of each, and a canceled watch's late answer tells nothing",
  { kind: pick(KINDS), copies: pick([1, 2, 3]) },
  ({ kind, copies }) =>
    lab((f) =>
      Effect.gen(function* () {
        const app = yield* f.open();
        const listener = yield* app.start("10min");
        const { id } = listener.target;
        let released = false;
        const held = Effect.gen(function* () {
          while (!released) yield* Effect.sleep("5 millis");
        });
        f.gate.before = held;
        const watch = yield* app.send(listener, "w", watchOf({ ...f.local.subjects[kind] }));
        yield* when(() => f.reads.length === 1);
        const input = app.asked[0]!;
        yield* Effect.all(
          Array.from({ length: copies }, () => app.hand(id, input)),
          { concurrency: "unbounded" },
        );
        const other = {
          ...input,
          read: { ...input.read, step: input.read.watch },
          token: { ...input.token, id: crypto.randomUUID() as typeof input.token.id },
        };
        yield* app.hand(id, other);
        yield* when(() => f.reads.length > 1);
        const canceled = yield* app.send(listener, "c", watchOf({ ...f.local.subjects[kind] }));
        yield* when(() => f.reads.length > 2);
        yield* app.send(listener, "cancel", { _tag: "cancel", data: { watch: canceled } });
        yield* app.event(listener, "canceled");
        released = true;
        yield* when(() => app.offers.filter(({ took }) => took === true).length === 3);
        yield* settle(f, app, listener, "after");
        expect(f.reads.length, "one read of the host for each token, and the last watch's").toBe(4);
        expect(app.offers.map((offer) => offer.watch).toSorted()).toEqual(["after", "c", "w", "w"]);
        expect(yield* app.answered(listener, watch), "told once").toEqual([
          yield* f.local.answer(kind),
        ]);
        expect((yield* app.events(listener)).filter((event) => event.watch === canceled)).toEqual([
          { name: "canceled", watch: canceled },
        ]);
      }),
    ),
  depth,
);

// LJ7. Plant: skip the check that the stored message is the read's request; or try again without asking whether the listener ended.
it.effect(
  "LJ7 scenario: an answer for a request that is not the stored one is never offered, and the work for a listener that ended stops",
  () =>
    lab((f) =>
      Effect.gen(function* () {
        let refusing = false;
        const app = yield* f.open((call) => (refusing ? Effect.succeed(false) : call));
        const listener = yield* app.start("10min");
        const { id } = listener.target;
        yield* app.send(listener, "w", watchOf({ ...f.local.subjects.checks }, millis(600_000)));
        yield* when(() => app.offers[0]?.took === true);
        const input = app.asked[0]!;
        /** Hands one read over until its work has ended and begun again, which a new read of the host shows. */
        const ends = Effect.fnUntraced(function* (bad: typeof input, to = id) {
          const reads = f.reads.length;
          yield* until(
            Effect.andThen(
              app.hand(to, bad),
              Effect.sync(() => f.reads.length >= reads + 3 || undefined),
            ),
          );
        });
        const { subject } = input.request;
        const token = () => ({ ...input.token, id: crypto.randomUUID() as typeof input.token.id });
        const { watch } = input.read;
        const other = { ...input.request, subject: f.local.subjects.reviews };
        // (no interval, another subject, another watch)
        for (const bad of [
          { ...input, request: { subject } },
          { ...input, request: other },
          { ...input, read: { ...input.read, watch: ("no-" + watch) as typeof watch } },
        ])
          yield* ends({ ...bad, token: token() });
        expect(app.offers.length, "nothing more is offered").toBe(1);
        expect(app.binds.length, "nor asked of the host's door").toBe(1);

        yield* ends({ ...input, token: token() }, crypto.randomUUID() as typeof id);
        refusing = true;
        const waits = { ...input, token: token() };
        yield* app.hand(id, waits);
        yield* when(() => app.offers.length > 3);
        yield* app.close(listener);
        yield* ends(waits);
        const { length } = app.offers;
        yield* ends(waits);
        expect(app.offers.length, "nothing is offered to a listener that ended").toBe(length);
      }),
    ),
);

// LJ7. Plant: skip the check of the program, or of the version, that holds the listener's name: `bind` refuses every try, and there is no end.
it.effect.each(["name", "version"] as const)(
  "LJ7 scenario: after a restart with another program %s, a read of the listener that ran before is never offered, and its work stops",
  (other) =>
    lab((f) =>
      Effect.gen(function* () {
        const { listener, input } = yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.open();
            const listener = yield* app.start("10min");
            yield* app.send(listener, "w", watchOf({ ...f.local.subjects.checks }));
            yield* when(() => app.offers[0]?.took === true);
            return { listener, input: app.asked[0]! };
          }),
        );
        const app = yield* f.open(undefined, other);
        const reads = f.reads.length;
        // (a new read of the host for the same token shows that the work before it ended)
        yield* until(
          Effect.andThen(
            app.hand(listener.target.id, input),
            Effect.sync(() => app.binds.length > 0 || f.reads.length >= reads + 3 || undefined),
          ),
        );
        expect(app.binds.length, "the host's door is not asked").toBe(0);
        expect(app.offers.length, "nothing is offered").toBe(0);
      }),
    ),
);
