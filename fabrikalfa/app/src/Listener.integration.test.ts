// LJ1 to LJ9, LJ11 to LJ20, LJ22 and LJ23: the listener's provider over a real project file and the real local code host. Each law builds the pack, opens the project
// host on an SQLite file, and stops and starts it as a computer does. No process of the operating system, no network and no GitHub.
import { createRequire } from "node:module";

import { NodeServices } from "@effect/platform-node";
import { beforeAll, expect, it } from "@effect/vitest";
import { Check, CodeHost } from "@kalfa/codehost";
import { Setting } from "@kalfa/config";
import * as listeners from "@kalfa/fabrika/listener";
import { StorageFailed } from "@kalfa/ledger";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Exit, FileSystem, Layer, Redacted, Schema, Scope } from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import type * as Journal from "./Listener.journal.test-support.ts";
import type * as Project from "./Listener.project.test-support.ts";
import type { Kind } from "./Listener.test-support.ts";

const load = createRequire(import.meta.url);
const {
  defects,
  KINDS,
  LARGEST: CAP,
  pick,
  readErrors,
  REPO,
  SEED,
}: typeof import("./Listener.test-support.ts") = load("./Listener.test-support.ts");
const { appliedIn, partsIn }: typeof Journal = load("./Listener.journal.test-support.ts");
const { failed, lookalikes, scene, until }: typeof Project = load(
  "./Listener.project.test-support.ts",
);
const { jointBytes }: typeof import("./Listener.ts") = load("./Listener.ts");
const { read }: typeof import("./CI.test-support.ts") = load("./CI.test-support.ts");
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
  given: Project.Given = {},
) =>
  Effect.gen(function* () {
    const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    return yield* law(yield* scene(dir + "/project.db", pack, given));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive);

/** A wait no read of a law comes near, for the laws in which no read is slow. */
const LONG = Setting.DurationText.make("30 seconds");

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

/** The bytes of a value's JSON, as the Ledger counts them. */
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
/** The answer about one check with no name. */
const EMPTY = { checks: [{ name: "", state: "Passed" }] };

/**
 * A stand-in host for the laws of size: every commit has one check, whose name fills the answer up to `size` bytes and starts with `turn`, so
 * a new turn is a changed answer. What a real host would say at that size is left out. The nth commit's answer has the size `sizeOf` gives it,
 * when there is one, and `reading` runs before each read.
 */
const sized = (sizeOf?: (n: number) => number, reading?: (n: number) => Effect.Effect<void>) => {
  const held = { size: CAP, turn: 0 };
  const answer = (size = held.size) => {
    const of = (name: string) => ({ checks: [{ name, state: "Passed" as const }] });
    const start = "turn" + held.turn + ":";
    return of(start.padEnd(size - JSON.stringify(of("")).length, "x"));
  };
  // The laws ask only for checks; the service's type cannot say so.
  const get = ({ attributes }: { readonly attributes: Readonly<Record<string, string>> }) => {
    const commit = Object.values(attributes).find((each) => /^[0-9a-f]{40}$/.test(each))!;
    const n = Number.parseInt(commit, 16);
    const read = Effect.sync(() =>
      Check.CheckSet.from(
        answer(sizeOf?.(n)).checks.map(
          ({ name, state }) => new Check.Check({ name: Check.CheckName.make(name), state }),
        ),
      ),
    );
    return reading === undefined ? read : Effect.andThen(reading(n), read);
  };
  const host = CodeHost.CodeHost.of({
    get: get as unknown as CodeHost.CodeHost["Service"]["get"],
    watch: () => {
      throw new Error("no law watches");
    },
  });
  return { held, answer, host };
};

/** Gives the applied records of a listener's journal once it has taken in this many messages and has nothing left to do, over any openings. */
const resting = (listener: Started, rows: Array<Journal.Frame> = []) => {
  return (app: App, sent: number) =>
    until(
      Effect.map(
        Effect.suspend(() => app.journal(listener, rows.length)),
        (more) => {
          // SAFETY: the rows are JSON the engine wrote; a journal of another shape fails LJ9.
          rows.push(...(more as unknown as ReadonlyArray<Journal.Frame>));
          const { applied, pending, owed } = appliedIn(rows);
          const took = applied.filter(({ msg }) => msg._tag === "input").length;
          return took === sent && pending === 0 && owed.length === 0 ? applied : undefined;
        },
      ),
      "50 millis",
    ).pipe(
      Effect.timeoutOrElse({
        duration: "25 seconds",
        orElse: () => Effect.die(new Error("the listener jammed: its work never ends")),
      }),
    );
};

/** The nth commit's checks: a subject of its own for each watch. */
const checksOf = (n: number) => ({
  _tag: "checks",
  repository: REPO,
  commit: n.toString(16).padStart(40, "0"),
});

/** Waits until every watch was told `count` answers, or says how many were: a listener that jammed tells nothing more. */
const toldAll = (app: App, listener: Started, watches: ReadonlyArray<string>, count: number) =>
  app.told(listener, watches, count).pipe(
    Effect.timeoutOrElse({
      duration: "25 seconds",
      orElse: () =>
        Effect.flatMap(
          Effect.forEach(watches, (watch) => app.answered(listener, watch)),
          (all) =>
            Effect.die(
              new Error(
                `the listener jammed: told ${count} answers to ${all.filter((each) => each.length >= count).length} of ${watches.length} watches`,
              ),
            ),
        ),
    }),
  );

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

// LJ3. Plant: answer the listener only when the read gave an answer; or send every reason as `unavailable`; or tell `tooMany` for each.
it.effect.prop(
  "LJ3 property: every read that fails, dies, hangs or has a subject codehost refuses ends with its own reason: the watch is due again and unchecked, and a later good read is told; only the watch codehost calls too large hears of its failure, once, as `tooMany`",
  {
    kind: pick(KINDS),
    refusal: pick(readErrors.filter(([error]) => error._tag === "HostRefused")),
  },
  ({ kind, refusal }) =>
    lab(
      (f) =>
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
            expect(
              (yield* app.due(listener, watch)).checked,
              label + ": unchecked",
            ).toBeUndefined();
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
          const large = healed[ways.findIndex(([, , reason]) => reason === "tooMany")];
          expect(yield* app.events(listener), "only the one too large is told").toEqual([
            { name: "tooMany", watch: large },
          ]);
          yield* app.send(listener, "again", { _tag: "catch_up", data: {} });
          const answer = yield* f.local.answer(kind);
          expect(yield* app.told(listener, healed, 1)).toEqual(healed.map(() => [answer]));
          yield* app.due(listener, refused);
          expect(yield* app.answered(listener, refused)).toEqual([]);
        }),
      { readTimeout: Setting.DurationText.make("500 millis") },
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
        // (a fourth answer is caught below, not waited past)
        yield* when(() => app.offers.filter(({ took }) => took === true).length >= 3);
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

// LJ8. Plant: save every answer whole, as before ticket 4039, and the fifth of these watches is never told, nor any after it.
it.effect(
  "LJ8 scenario: eight watches, each with an answer at the largest size, are all told, and all told again after the host changes each; a ninth watch is then told too",
  () => {
    const large = sized();
    return lab(
      (f) =>
        Effect.gen(function* () {
          const app = yield* f.open();
          const listener = yield* app.start("10min");
          const watches = yield* Effect.forEach([0, 1, 2, 3, 4, 5, 6, 7], (n) =>
            app.send(listener, "w" + n, watchOf(checksOf(n))),
          );
          const first = large.answer();
          expect(Buffer.byteLength(JSON.stringify(first)), "at the cap").toBe(CAP);
          expect(yield* toldAll(app, listener, watches, 1)).toEqual(watches.map(() => [first]));
          large.held.turn = 1;
          const second = large.answer();
          yield* app.send(listener, "again", { _tag: "catch_up", data: {} });
          expect(yield* toldAll(app, listener, watches, 2)).toEqual(
            watches.map(() => [first, second]),
          );
          const ninth = yield* app.send(listener, "ninth", watchOf(checksOf(9)));
          expect(yield* toldAll(app, listener, [ninth], 1), "a later watch").toEqual([[second]]);
        }),
      { host: large.host },
    );
  },
);

// ---- LJ9: what one entry of the journal holds

/**
 * The most copies one entry has of the saved state, of the message in hand and of the events it tells, by the message its record applies, in an
 * entry with a checkpoint. A joint reply tells an event for each watch it covers. An entry has at most three requests and two returns of each
 * read of the last step and the running one, four requests of a joint read, two of each timer and six more, and what is left takes 16,000 bytes.
 */
const COPIES: Readonly<Record<string, readonly [state: number, message: number, event: number]>> = {
  init_ok: [3, 2, 0],
  input: [3, 2, 0],
  handoff_ok: [3, 2, 0],
  fired: [3, 2, 0],
  answered: [5, 2, 1],
  requested: [5, 2, 1],
  returned: [5, 2, 1],
  step_ok: [5, 2, 1],
};
const REST = 16_000;
/** The bytes of the event that tells an answer at the cap. */
const eventAt = (watch: string, by: { readonly account?: Schema.Json } = {}) =>
  bytes({
    _tag: "event",
    name: "answered",
    data: { watch, answer: "x".repeat(CAP - 2), checked: new Date(0).toISOString(), ...by },
  });
/** The longest account an event can name: it comes from a watch's credit, beside a delivery's id. */
const longestAccount = () => {
  const of = (name: string) => ({
    _tag: "Account",
    account: { id: Number.MAX_SAFE_INTEGER, name },
  });
  const credit = { delivery: "d", account: of(""), shows: {} };
  return of("x".repeat(listeners.most.credit - bytes(credit)));
};
/** The most bytes one of each part has, at the longest ids. The state's own is worked out below, and the event's above. */
const SIZES = { message: CAP + 2_000, request: 2_113, joint: 21_500, return: 411, timer: 672 };
/** What a watch's event has beside its answer and what a joint reply has beside it, at the longest ids: a told change is held both ways. */
const eventOver = () => {
  const watch = "w".repeat(255);
  const inReply = bytes({ watch, answer: "", hash: "h".repeat(64) }) - 2;
  return eventAt(watch, { account: longestAccount() }) - CAP - inReply;
};
/** The most bytes of the saved listener: its watches, its canceled ids and the frame. */
const stateAt = ({ watches, answer, credit, ended }: typeof listeners.most) =>
  watches * (1_121 + 84 + 20 + answer + credit) + ended * 258 + 300;
/**
 * The largest entry: a checkpoint on a step's answer, with 31 reads and timers for 30 watches. It holds a single reply at the cap, or a joint one
 * at its own limit with an event for each watch, whichever is more.
 */
const largestAt = (most: typeof listeners.most) => {
  const reads = most.watches + 1;
  const { message, request, joint, return: returned, timer } = SIZES;
  const [states, messages, events] = COPIES["answered"]!;
  return (
    states * stateAt(most) +
    Math.max(
      messages * message + events * eventAt("w".repeat(255), { account: longestAccount() }),
      messages * jointBytes + jointBytes + most.watches * eventOver() + 4 * joint,
    ) +
    reads * (3 * request + 2 * returned) +
    // (and the one that the last step and the running one each set: in the kept answers, their copy and the messages waiting)
    (2 * reads + 6) * timer +
    REST
  );
};

// LJ9. Plants: hold every entry to three states and one message, the bound first thought right; raise the limit to 50 watches; or leave the
// padding out, and no checkpoint falls where it is wanted. Plant for the event's size: publish one more field with an answer.
it.effect(
  "LJ9 scenario: with 12 early watches, and a changed answer at the largest size read alone or a joint reply near its own limit with a change of each watch, a checkpoint falls on the reply taken in and on its step's answer, each holds what the rows before it say, and no record's would hold more than five states, two messages and the events of one reply, so the largest entry of a full listener is at most 1,650,000 bytes",
  () => {
    // One answer at the cap, which does not fit in the joint reply and is read alone, or twelve that nearly fill it.
    let sizeOf = (_n: number) => 100;
    const large = sized((n) => sizeOf(n));
    return lab(
      (f) =>
        Effect.gen(function* () {
          const app = yield* f.open();
          const listener = yield* app.start("10min");
          let sent = 0;
          const send = (message: Schema.Json) => app.send(listener, "m" + sent++, message);
          const rest = resting(listener);
          const quiet = Effect.suspend(() => rest(app, sent));
          const watches = yield* Effect.forEach([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], (n) =>
            send(watchOf(checksOf(n), millis(600_000))),
          );
          const [first] = watches;
          const alone = (n: number) => (n === 0 ? CAP : 100);
          const together = () => Math.floor(jointBytes / 12) - 500;
          const nobody = { _tag: "cancel", data: { watch: "nobody" } };
          // (a delivery no webhook sent is not believed)
          const forged = {
            _tag: "delivered",
            data: {
              touches: { _tag: "repository", repository: REPO },
              account: { _tag: "Ghost" },
            },
          };
          /** A checkpoint falls on every hundredth applied record. This many come before the wanted one: the catch-up, the joint read and its end, and for a
           * single reply the same again for the read asked alone. */
          const wanted = [
            ["handoff_ok", alone, 10],
            ["answered", alone, 11],
            ["handoff_ok", together, 5],
            ["answered", together, 6],
          ] as const;
          for (const [turn, [, sizes, before]] of wanted.entries()) {
            const applied = yield* quiet;
            const since =
              applied.length - 1 - applied.findLastIndex(({ real }) => real !== undefined);
            // Records to add first. A forged delivery is three, a cancel of nobody two, so any number but one can be reached.
            const room = 99 - before - since;
            const gap = room < 0 || room === 1 ? room + 100 : room;
            const cancels = [0, 2, 1][gap % 3]!;
            for (let n = 0; n < cancels; n += 1) yield* send(nobody);
            for (let n = 2 * cancels; n < gap; n += 3) yield* send(forged);
            expect((yield* quiet).length, "padded").toBe(applied.length + gap);
            sizeOf = sizes;
            large.held.turn = turn + 1;
            yield* send({ _tag: "catch_up", data: {} });
            yield* quiet;
          }
          for (const each of yield* toldAll(app, listener, watches, wanted.length + 1))
            expect(each, "every change was told").toHaveLength(wanted.length + 1);

          const applied = yield* quiet;
          const real = applied.filter((each) => each.real !== undefined);
          for (const [tag, sizes] of wanted) {
            // The one with that reply in it.
            const kind = sizes === alone ? "single" : "joint";
            const [over, most] =
              kind === "single" ? [CAP, SIZES.message] : [jointBytes - 10_000, jointBytes];
            const found = real.find(({ msg, would }) => {
              const { message } = partsIn(would);
              return msg._tag === tag && message.bytes > over && message.bytes <= most;
            });
            expect(found, `a checkpoint on ${tag} of a ${kind} reply`).toBeDefined();
          }
          for (const { msg, would, real: saved } of real)
            expect(saved, `the checkpoint on ${msg._tag}`).toEqual(would);

          const all = applied.map(({ msg, record, would }) => {
            const entry = { record, checkpoint: would };
            return { tag: msg._tag, size: bytes(entry), parts: partsIn(entry) };
          });
          const reads = watches.length + 1;
          for (const { tag, size, parts } of all) {
            const [states, messages, events] = COPIES[tag] ?? [0, 0, 0];
            expect(parts.state.count, `${tag}: states`).toBeLessThanOrEqual(states);
            expect(parts.message.count, `${tag}: messages`).toBeLessThanOrEqual(messages);
            // (one event for a single reply, or one for each watch of a joint one)
            const isJoint = parts.event.count > 1;
            expect(parts.event.count, `${tag}: events`).toBeLessThanOrEqual(
              events * watches.length,
            );
            if (isJoint)
              expect(
                parts.event.total,
                `${tag}: the events of one joint reply`,
              ).toBeLessThanOrEqual(jointBytes + parts.event.count * eventOver());
            expect(parts.request.count, `${tag}: requests`).toBeLessThanOrEqual(3 * reads);
            expect(parts.joint.count, `${tag}: joint requests`).toBeLessThanOrEqual(4);
            expect(parts.return.count, `${tag}: returns`).toBeLessThanOrEqual(2 * reads);
            expect(parts.timer.count, `${tag}: timers`).toBeLessThanOrEqual(2 * reads + 6);
            for (const part of ["message", "request", "joint", "return", "timer"] as const)
              expect(parts[part].bytes, `${tag}: one ${part}`).toBeLessThanOrEqual(SIZES[part]);
            const counted = Object.values(parts).reduce((sum, { total }) => sum + total, 0);
            expect(size, `${tag}: and little else`).toBeLessThanOrEqual(counted + REST);
          }
          expect(
            Math.max(...all.map(({ parts }) => parts.event.bytes)),
            "the largest event is the one the sum counts, but for the account and the longest id",
          ).toBe(eventAt(first!));
          expect(
            all.some(({ parts }) => parts.state.count === 5 && parts.message.count === 2),
            "the largest kind was there",
          ).toBe(true);
          // (LW21 holds the saved listener to this many bytes, with every field a watch has)
          expect(stateAt(listeners.most), "the state the sum counts").toBeGreaterThanOrEqual(
            147_000,
          );
          expect(largestAt(listeners.most), "a full listener").toBeLessThanOrEqual(1_650_000);
        }),
      { host: large.host, readTimeout: Setting.DurationText.make("30 seconds") },
    );
  },
);

/** Opens watches on commits 0 to `count` - 1 and gives their ids once each was told its first answer. */
const opened = Effect.fnUntraced(function* (
  app: App,
  listener: Started,
  count: number,
  every?: number,
) {
  const watches = yield* Effect.forEach(Array.from({ length: count }).keys(), (n) =>
    app.send(listener, "w" + n, watchOf(checksOf(n), every && millis(every))),
  );
  yield* toldAll(app, listener, watches, 1);
  return watches;
});
const CATCH_UP = { _tag: "catch_up", data: {} };

/** Whether an offered message answers a joint read, in full or in short. */
const isJoint = Schema.is(Schema.Struct({ _tag: Schema.Literal("@reads") }));
/** What a joint reply says, by list, or nothing when an offer is no joint reply. */
const joined = (offer: App["offers"][number] | undefined) => {
  // SAFETY: the provider's own message, which JR6 holds to its schema; another shape has no `@reads` tag.
  const message = offer?.message as unknown as {
    readonly _tag: string;
    readonly data: { readonly result: { readonly value: listeners.Ends } };
  };
  return message?._tag === "@reads" ? message.data.result.value : undefined;
};
const covered = ({ same, changed, failed }: listeners.Ends) => [
  ...same,
  ...changed.map(({ watch }) => watch),
  ...failed.map(({ watch }) => watch),
];

// LJ11. Plants: tell `tooMany` without saving that it was told; or keep the old answer, and the one that comes back is never told.
it.effect.prop(
  "LJ11 property: an answer that grows over the largest size and shrinks back to what it was is told as `answered`, one `tooMany` and `answered`, with the computer stopped or not at any point between, idle or with its read in flight",
  {
    pace: pick(["shared", "early"] as const),
    stops: Arbitrary.array(pick(["no", "idle", "in flight"] as const), {
      minLength: 3,
      maxLength: 3,
    }),
  },
  ({ pace, stops }) => {
    const host = sized();
    host.held.size = 1000;
    return lab(
      (f) =>
        Effect.gen(function* () {
          let life = yield* Scope.make();
          yield* Effect.addFinalizer(() => Scope.close(life, Exit.void));
          let app = yield* f.open().pipe(Scope.provide(life));
          const stop = Effect.gen(function* () {
            yield* Scope.close(life, Exit.void);
            f.gate.before = Effect.void;
            life = yield* Scope.make();
            app = yield* f.open().pipe(Scope.provide(life));
          });
          const listener = yield* app.start("10min");
          const every = pace === "early" ? millis(600_000) : undefined;
          const watch = yield* app.send(listener, "w", watchOf(checksOf(0), every));
          yield* told(app, listener, watch, 1);
          const answer = host.answer();
          const rest = resting(listener);
          // Over the limit twice, then back.
          for (const [n, size] of [CAP + 1, CAP + 5000, 1000].entries()) {
            if (stops[n] === "idle") yield* stop;
            host.held.size = size;
            if (stops[n] === "in flight") f.gate.before = Effect.never;
            const reads = f.reads.length;
            yield* app.send(listener, "again" + n, { _tag: "catch_up", data: {} });
            if (stops[n] === "in flight") {
              yield* when(() => f.reads.length > reads);
              yield* stop;
            }
            yield* rest(app, n + 2);
          }
          expect(yield* app.events(listener)).toEqual([
            { name: "answered", watch, answer },
            { name: "tooMany", watch },
            { name: "answered", watch, answer },
          ]);
        }),
      { host: host.host, readTimeout: Setting.DurationText.make("30 seconds") },
    );
  },
  depth,
);

// LJ12. Plant: offer the same answer again when the project refuses it for its size.
it.effect(
  "LJ12 scenario: an answer the listener may give but the project's message limit refuses is told once as tooMany, and is not offered again",
  () =>
    lab((f) =>
      Effect.gen(function* () {
        for (let n = 0; n < 60; n++) yield* f.local.change("checks");
        const app = yield* f.open(undefined, undefined, undefined, undefined, 2_000);
        const listener = yield* app.start("10min");
        const watch = yield* app.send(listener, "w", watchOf({ ...f.local.subjects.checks }));
        expect((yield* app.due(listener, watch)).checked, "unchecked").toBeUndefined();
        // (longer than many of the lab's retries, 20 milliseconds apart)
        yield* Effect.sleep("500 millis");
        const { token, read } = app.asked[0]!;
        expect(app.offers.map(({ took }) => took)).toEqual(["failed", true]);
        expect(app.offers[1]!.message).toEqual({
          _tag: "@read",
          data: {
            _tag: "tool_answer",
            token,
            result: { _tag: "failure", error: { read, reason: "tooMany" } },
          },
        });
        expect(yield* app.events(listener)).toEqual([{ name: "tooMany", watch }]);
      }),
    ),
);

// LJ13. Plant: raise the default limit, and it is red on the larger one.
it.effect(
  "LJ13 scenario: the listener answers the next watch after a message of exactly the size limit, and a larger one is refused and changes nothing",
  () =>
    lab((f) =>
      Effect.gen(function* () {
        const app = yield* f.open();
        const listener = yield* app.start("10min");
        const message = (size: number) => {
          const make = (x: string) => ({
            _tag: "delivered",
            data: { touches: { _tag: "repository", repository: REPO }, shows: { x } },
          });
          return make("x".repeat(size - JSON.stringify(make("")).length));
        };
        yield* settle(f, app, listener, "before");
        const large = yield* Effect.flip(app.send(listener, "large", message(200_001)));
        expect(large.reason).toBe("too-large");
        yield* app.send(listener, "fits", message(200_000));
        yield* settle(f, app, listener, "after");
      }),
    ),
);

// LJ14. Plant: ask one read for each watch, and 30 watches write six times the records of 5.
it.effect.each(["shared", "early"] as const)(
  "LJ14 scenario: a catch-up over 30 unchanged %s watches of one asker adds as many journal records as one over 5, with one answer offered, and moves the last check of each",
  (pace) =>
    Effect.gen(function* () {
      const added = yield* Effect.forEach([5, 30], (count) =>
        lab(
          (f) =>
            Effect.gen(function* () {
              const app = yield* f.open();
              const listener = yield* app.start("10min");
              const watches = yield* opened(
                app,
                listener,
                count,
                pace === "early" ? 600_000 : undefined,
              );
              const rows: Array<Journal.Frame> = [];
              const rest = resting(listener, rows);
              yield* rest(app, count);
              const before = yield* app.shown(listener);
              const [records, offers] = [rows.length, app.offers.length];
              yield* app.send(listener, "again", CATCH_UP);
              yield* rest(app, count + 1);
              expect(app.offers.length - offers, `${count} watches: one offer`).toBe(1);
              const after = yield* app.shown(listener);
              for (const [n, watch] of watches.entries()) {
                const { checked, due } = after![watch]!;
                expect(Date.parse(checked!), `watch ${n} of ${count}: checked`).toBeGreaterThan(
                  Date.parse(before![watch]!.checked!),
                );
                expect(due, `watch ${n} of ${count}: due`).toBeDefined();
              }
              expect((yield* app.events(listener)).length, "nothing is told").toBe(count);
              return rows.length - records;
            }),
          { host: sized(() => 500).host, readWait: LONG },
        ),
      );
      expect(added[1], "records of 30 watches, against 5").toBe(added[0]);
    }),
);

// LJ15. Plant: leave the identity check out of the provider, and a reply under one asker's access carries the other's watch.
it.effect(
  "LJ15 scenario: with three watches each of two people, one of whom may no longer use the room when the answers come, the other's three are told and due and the first one's stay in flight; and a joint read that names watches of both, which only a wrong `asker` can ask, is answered for the first watch's asker alone, with the other's in `rest`",
  () => {
    let open = true;
    const host = sized(
      () => 500,
      () =>
        Effect.gen(function* () {
          while (!open) yield* Effect.sleep("5 millis");
        }),
    );
    return lab(
      (f) =>
        Effect.gen(function* () {
          const app = yield* f.open();
          const listener = yield* app.start("10min");
          const second = yield* app.joined("second");
          const watches = yield* Effect.forEach([0, 1, 2, 3, 4, 5], (n) => {
            const request = watchOf(checksOf(n), millis(600_000));
            return n % 2 === 0
              ? Effect.orDie(app.send(listener, "w" + n, request))
              : Effect.orDie(app.sendAs(second.sender, listener, "w" + n, request));
          });
          yield* toldAll(app, listener, watches, 1);
          const [ours, theirs] = [0, 1].map((side) => watches.filter((_, n) => n % 2 === side));

          // A joint read of both, handed to the provider as a wrong `asker` would.
          const input = (watch: string) => app.asked.find(({ read }) => read.watch === watch)!;
          for (const [first, other] of [
            [ours![0]!, theirs![0]!],
            [theirs![1]!, ours![1]!],
          ] as const) {
            const offers = app.offers.length;
            yield* app.handAll(listener.target.id, {
              step: input(first).read.step,
              watches: [first, other].map((watch) => ({
                watch: input(watch).read.watch,
                request: input(watch).request,
              })),
              // SAFETY: a use's token is its tool's name and an id, and this one is of no use the listener made.
              token: { tool: "listener.readAll", id: crypto.randomUUID() } as never,
            });
            yield* when(() => app.offers.length > offers);
            const ends = joined(app.offers.at(-1))!;
            expect(covered(ends), "the first watch's asker alone").toEqual([first]);
            expect(ends.rest, "the other is read alone").toEqual([other]);
          }

          const offers = app.offers.length;
          const binds = app.binds.length;
          open = false;
          host.held.turn = 1;
          const reads = f.reads.length;
          yield* app.send(listener, "again", CATCH_UP);
          yield* when(() => f.reads.length === reads + 6);
          yield* second.revoke;
          open = true;
          yield* toldAll(app, listener, ours!, 2);
          // The host refuses the other answer before it is offered, and the provider has tried it at least once.
          yield* when(() => app.binds.slice(binds).includes(theirs![0]!));
          const shown = yield* app.shown(listener);
          for (const watch of ours!) expect(shown![watch], "due again").toHaveProperty("due");
          for (const watch of theirs!) {
            expect(shown![watch], "its read is still in flight").not.toHaveProperty("due");
            expect((yield* app.answered(listener, watch)).length, "and it is not told").toBe(1);
          }
          expect(app.joints.length, "one joint read for each asker").toBe(2);
          for (const offer of app.offers.slice(offers)) {
            const ends = joined(offer);
            expect(ends, "each answer is a joint one").toBeDefined();
            const sides = new Set(covered(ends!).map((watch) => new Set<string>(ours).has(watch)));
            expect(sides.size, "and carries one asker's watches").toBe(1);
          }
        }),
      { host: host.host, readWait: LONG, readTimeout: LONG },
    );
  },
);

// LJ18. Plants: offer the reply through the first watch's asker alone, and nobody is told; read the watches again for each asker; or end the joint read
// when the Ledger does not say whose the watches are.
it.effect(
  "LJ18 scenario: when one joint read holds two watches each of two people, whose numbers are equal, and the first watch's asker may no longer use the room when the answers come, the other's two are told and due; the first one's are read alone and told nothing; each watch is read once for the joint read, and one reply answers it, though the provider's first two reads of the Ledger fail",
  () => {
    let open = true;
    let faults = 0;
    const host = sized(
      () => 500,
      () =>
        Effect.gen(function* () {
          while (!open) yield* Effect.sleep("5 millis");
        }),
    );
    return lab(
      (f) =>
        Effect.gen(function* () {
          const app = yield* f.open();
          const listener = yield* app.start("10min");
          const people = yield* Effect.forEach(yield* lookalikes, (chosen, n) =>
            app.joined("person" + n, chosen),
          );
          const watches: ReadonlyArray<string> = yield* Effect.forEach([0, 1, 2, 3], (n) =>
            app.sendAs(
              people[n % 2]!.sender,
              listener,
              "w" + n,
              watchOf(checksOf(n), millis(600_000)),
            ),
          );
          yield* toldAll(app, listener, watches, 1);
          const offers = app.offers.length;
          open = false;
          host.held.turn = 1;
          const reads = f.reads.length;
          faults = 2;
          yield* app.send(listener, "again", CATCH_UP);
          yield* when(() => f.reads.length > reads + 1).pipe(
            Effect.timeoutOrElse({
              duration: "10 seconds",
              orElse: () => Effect.die(new Error("nothing was read for the joint read")),
            }),
          );
          expect(faults, "the Ledger failed twice").toBe(0);
          expect(
            app.joints.map((joint) => joint.watches.length),
            "one joint read for both",
          ).toEqual([4]);
          // (the listener keeps its watches in no order a law can count on)
          const side = watches.indexOf(app.joints[0]!.watches[0]!.watch) % 2;
          const lost = watches.filter((_, n) => n % 2 === side);
          const others = watches.filter((_, n) => n % 2 !== side);
          yield* people[side]!.revoke;
          open = true;
          yield* toldAll(app, listener, others, 2).pipe(
            Effect.timeoutOrElse({
              duration: "10 seconds",
              orElse: () => Effect.die(new Error("the other person's watches were not told")),
            }),
          );
          yield* app.allDue(listener, others);
          yield* when(() => f.reads.length > reads + 5);
          for (const watch of lost)
            expect((yield* app.answered(listener, watch)).length, "not told").toBe(1);
          const joint = app.offers.slice(offers).filter(({ message }) => isJoint(message));
          expect(
            joint.map(({ took }) => took),
            "one reply, taken",
          ).toEqual([true]);
          const ends = joined(joint[0])!;
          expect(covered(ends).toSorted(), "with the answers of one person").toEqual(
            others.toSorted(),
          );
          expect(ends.rest.toSorted(), "and the other's to be read alone").toEqual(lost.toSorted());
          // (longer than many of the lab's retries, 20 milliseconds apart)
          yield* Effect.sleep("300 millis");
          expect(f.reads.length - reads, "four reads together and two alone").toBe(6);
        }),
      {
        host: host.host,
        readWait: LONG,
        readTimeout: LONG,
        reading: Effect.suspend(() => {
          if (faults === 0) return Effect.void;
          faults -= 1;
          return Effect.fail(new StorageFailed({ cause: Redacted.make(new Error("planned")) }));
        }),
      },
    );
  },
);

// LJ19. Plant: name an offer by its token and message alone, and the second one conflicts with the first for good.
it.effect(
  "LJ19 scenario: when no watch of two people's joint read ends in time, so that the reply says the same whoever it goes through, and the first offer was saved but not seen to be, the next one goes through the other person and is taken too",
  () => {
    let slow = false;
    return lab(
      (f) =>
        Effect.gen(function* () {
          let lost = false;
          const app = yield* f.open((call) =>
            Effect.map(call, (took) => {
              if (!lost) return took;
              lost = false;
              return false;
            }),
          );
          const listener = yield* app.start("10min");
          const second = yield* app.joined("second");
          const first = yield* app.send(listener, "w0", watchOf(checksOf(0)));
          const other = yield* app.sendAs(second.sender, listener, "w1", watchOf(checksOf(1)));
          yield* toldAll(app, listener, [first, other], 1);
          const input = (watch: string) => app.asked.find(({ read }) => read.watch === watch)!;
          const offers = app.offers.length;
          lost = true;
          slow = true;
          yield* app.handAll(listener.target.id, {
            step: input(first).read.step,
            watches: [first, other].map((watch) => ({
              watch: input(watch).read.watch,
              request: input(watch).request,
            })),
            // SAFETY: a use's token is its tool's name and an id, and this one is of no use the listener made.
            token: { tool: "listener.readAll", id: crypto.randomUUID() } as never,
          });
          yield* when(
            () => app.offers.slice(offers).filter(({ took }) => took !== undefined).length > 1,
          );
          const [one, two] = app.offers.slice(offers);
          expect(two!.message, "the same words").toEqual(one!.message);
          expect([one!.watch, two!.watch], "through one person, then the other").toEqual([
            first,
            other,
          ]);
          expect([one!.took, two!.took], "each a message of its own").toEqual([false, true]);
        }),
      {
        host: sized(
          () => 500,
          () => Effect.suspend(() => (slow ? Effect.never : Effect.void)),
        ).host,
      },
    );
  },
);

// LJ16. Plant: drop the answers that do not fit, and they are never told.
it.effect(
  "LJ16 scenario: 30 changed answers that are over the joint limit together, one of them of the largest size, are each told exactly once, with the computer stopped during the joint read and again during the single reads of the ones left out",
  () => {
    const over = Math.ceil(jointBytes / 20);
    let allowed = Infinity;
    const host = sized(
      (n) => (n === 7 ? CAP : over),
      () =>
        Effect.suspend(() => {
          allowed -= 1;
          return allowed < 0 ? Effect.never : Effect.void;
        }),
    );
    return lab(
      (f) =>
        Effect.gen(function* () {
          const { listener, watches } = yield* Effect.scoped(
            Effect.gen(function* () {
              const app = yield* f.open();
              const listener = yield* app.start("10min");
              const watches = yield* opened(app, listener, 30);
              host.held.turn = 1;
              // Stopped with the joint read in flight.
              allowed = 0;
              const reads = f.reads.length;
              yield* app.send(listener, "again", CATCH_UP);
              yield* when(() => f.reads.length === reads + 30);
              return { listener, watches };
            }),
          );
          yield* Effect.scoped(
            Effect.gen(function* () {
              // The joint read is answered now, and one read of those left out. Stopped with the others in flight.
              allowed = 31;
              const app = yield* f.open();
              yield* when(() =>
                app.offers.some((offer) => joined(offer) && offer.took === true),
              ).pipe(
                Effect.timeoutOrElse({
                  duration: "15 seconds",
                  orElse: () => Effect.die(new Error("no joint answer was taken")),
                }),
              );
              const ends = joined(app.offers.find((offer) => joined(offer)))!;
              expect(covered(ends).length + ends.rest.length, "every watch").toBe(30);
              expect(ends.rest, "the largest is left out").toContain(watches[7]);
              expect(ends.rest.length, "and so are others").toBeGreaterThan(5);
              yield* when(() => allowed < 0);
            }),
          );
          allowed = Infinity;
          const app = yield* f.open();
          yield* toldAll(app, listener, watches, 2);
          // (a watch is due once no read of it is in flight: the listener holds no more watches, so none can be opened to wait for)
          yield* app.allDue(listener, watches);
          // (an answer told twice would come now: longer than many of the lab's retries, 20 milliseconds apart)
          yield* Effect.sleep("500 millis");
          const all = yield* app.told(listener, watches, 2);
          for (const n of watches.keys()) {
            const size = n === 7 ? CAP : over;
            const expected = [0, 1].map((turn) => ({
              checks: [
                {
                  name: ("turn" + turn + ":").padEnd(size - bytes(EMPTY), "x"),
                  state: "Passed",
                },
              ],
            }));
            expect(all[n], `watch ${n}, its first answer and the change, once`).toEqual(expected);
          }
        }),
      { host: host.host, readWait: LONG, readTimeout: LONG },
    );
  },
);

// LJ17. Plants: build the joint reply without the project's limit, and it is refused and offered again for good; or build no short one, and the ids
// alone are over the limit.
it.effect.each(["from the start", "lowered while the joint read is in flight"] as const)(
  "LJ17 scenario: in a project that takes no message over 1,000 bytes, %s, a joint read of ten watches whose ids are longer than that together is answered once, by a reply that says to read each alone; each watch then ends with its answer, or with `tooMany` when that is too large, and nothing is offered again",
  (since) => {
    const small = [0, 1, 2, 4, 5, 7, 8, 9];
    let allowed = Infinity;
    const host = sized(
      (n) => (small.includes(n) || host.held.turn === 0 ? 100 : 2_000),
      () =>
        Effect.suspend(() => {
          allowed -= 1;
          return allowed < 0 ? Effect.never : Effect.void;
        }),
    );
    return lab(
      (f) =>
        Effect.gen(function* () {
          const lowered = since !== "from the start";
          const open = (limit: number | undefined) =>
            f.open(undefined, undefined, undefined, undefined, limit);
          const { listener, watches } = yield* Effect.scoped(
            Effect.gen(function* () {
              const app = yield* open(lowered ? undefined : 1_000);
              const listener = yield* app.start("10min");
              const watches = yield* Effect.forEach(Array.from({ length: 10 }).keys(), (n) =>
                app.send(listener, "w".repeat(150) + n, watchOf(checksOf(n))),
              );
              yield* toldAll(app, listener, watches, 1);
              host.held.turn = 1;
              // Stopped with the joint read in flight, so it is answered under the limit the project opens with next.
              allowed = 0;
              const reads = f.reads.length;
              yield* app.send(listener, "again", CATCH_UP);
              yield* when(() => f.reads.length === reads + 10);
              return { listener, watches };
            }),
          );
          allowed = Infinity;
          const app = yield* open(1_000);
          yield* when(() =>
            app.offers.some(({ message, took }) => isJoint(message) && took !== undefined),
          );
          expect(
            app.offers.find(({ message }) => isJoint(message))!.took,
            "the first joint reply is taken",
          ).toBe(true);
          yield* app.allDue(listener, watches);
          // (longer than many of the lab's retries, 20 milliseconds apart)
          yield* Effect.sleep("500 millis");

          const joint = app.offers.filter(({ message }) => isJoint(message));
          expect(
            joint.map(({ took }) => took),
            "one joint reply, taken",
          ).toEqual([true]);
          expect(bytes(joint[0]!.message), "within the limit").toBeLessThanOrEqual(1_000);
          const alone = app.offers.filter((offer) => !joint.includes(offer));
          for (const [n, watch] of watches.entries()) {
            const took = alone.filter((offer) => offer.watch === watch).map((offer) => offer.took);
            // (a single answer that is too large is refused once and then told as tooMany)
            expect(took, `watch ${n}`).toEqual(small.includes(n) ? [true] : ["failed", true]);
            const answers = yield* app.answered(listener, watch);
            expect(answers.length, `watch ${n}: its answers`).toBe(small.includes(n) ? 2 : 1);
          }
          const refused = (yield* app.events(listener)).filter(({ name }) => name === "tooMany");
          expect(refused.map(({ watch }) => watch).toSorted()).toEqual(
            [watches[3], watches[6]].toSorted(),
          );
        }),
      { host: host.host, readWait: LONG, readTimeout: LONG },
    );
  },
);

// LJ20. Plants: read held as gone, and the read's work ends while its listener is down; look again each `answerRetry` while it is held.
it.effect.prop(
  "LJ20 property: while one listener is down with a read answered, another listener is told, the first is looked at no more as time goes by, and is told once when it is back, though its read is handed over again around the restart",
  {
    again: Arbitrary.schema(Schema.Literals(["while down", "once back", "both"])),
    one: pick(KINDS),
    two: pick(KINDS),
  },
  ({ again, one, two }) => {
    let looks = 0;
    return lab(
      (f) =>
        Effect.gen(function* () {
          const app = yield* f.open();
          const first = yield* app.start("10min");
          const second = yield* app.start("10min", "other");
          let closed = true;
          f.gate.before = Effect.suspend(() =>
            closed ? Effect.asVoid(when(() => !closed)) : Effect.void,
          );
          const w1 = yield* app.send(first, "w1", watchOf({ ...f.local.subjects[one] }));
          yield* when(() => f.reads.length === 1);
          const input = app.asked[0]!;
          // (the project that saw it go down runs it no more, so what it is told is read where the project saves it)
          const mail = Effect.map(
            read(app.ledger, InboxLedger.streamOf(first.target.name)),
            (rows) => rows.length,
          );
          const saved = yield* mail;
          yield* app.fall(first);
          closed = false;
          const w2 = yield* app.send(second, "w2", watchOf({ ...f.local.subjects[two] }));
          yield* told(app, second, w2, 1);
          if (again !== "once back") yield* app.hand(first.to.id, input);
          yield* Effect.sleep("500 millis");
          const before = looks;
          yield* Effect.sleep("1 second");
          expect(looks, "a longer hold costs no more looks").toBe(before);
          const taken = () => app.offers.filter(({ watch, took }) => watch === w1 && took === true);
          expect(taken(), "nothing while it is down").toEqual([]);
          yield* app.rise(first);
          if (again !== "while down") yield* app.hand(first.to.id, input);
          yield* when(() => taken().length > 0);
          yield* Effect.sleep("1 second");
          const keys = new Set(
            app.offers.filter(({ watch }) => watch === w1).map(({ key }) => key),
          );
          expect(keys.size, "one answer").toBe(1);
          expect(yield* mail, "told once").toBe(saved + 1);
        }),
      { reading: Effect.sync(() => void (looks += 1)) },
    );
  },
  depth,
);

/** Sends one message of this kind to the listener, and gives it once it is there, with the id that names a watch. */
const arriving = Effect.fnUntraced(function* <R>(
  app: App,
  listener: Started,
  tag: "watch" | "cancel",
  // (the askers send in several ways, each with failures of its own)
  send: Effect.Effect<unknown, unknown, R>,
) {
  const of = Effect.map(app.mail(listener), (all) =>
    all.filter(({ message }) => message._tag === tag),
  );
  const before = (yield* of).length;
  yield* send;
  return yield* until(Effect.map(of, (now) => now[before])).pipe(
    Effect.timeoutOrElse({
      duration: "25 seconds",
      orElse: () => Effect.die(new Error(`no ${tag} reached the listener`)),
    }),
  );
});

const cancelOf = (watch: string) => ({ _tag: "cancel", data: { watch } }) as const;
/** The line a person types to cancel a watch. */
const cancelLine = (watch: string) => `@changes cancel --watch "${watch}"`;

/** Waits until the listener told `canceled` this many times, and gives the watches, sorted. */
const canceled = (app: App, listener: Started, count: number) =>
  until(
    Effect.map(app.events(listener), (events) => {
      const of = events.filter(({ name }) => name === "canceled");
      return of.length >= count ? of.map(({ watch }) => watch).toSorted() : undefined;
    }),
    "100 millis",
  ).pipe(
    Effect.timeoutOrElse({
      duration: "25 seconds",
      orElse: () => Effect.die(new Error(`the askers canceled fewer than ${count} watches`)),
    }),
  );

// LJ22. Plants: compare the `asker` number; compare the identity alone; compare the issuer alone; count a room's flow as a job.
it.effect(
  "LJ22 scenario: over the project host, a `cancel` by anybody but the asker changes nothing and each watch is still told: by another job of the same person, by a job of another person, by a script's job, by the person at a prompt and by two people whose numbers are equal. Then each cancels its own: a job, a script from another step of it, the person from a prompt opened later, and each of the two people",
  () =>
    lab((f) =>
      Effect.gen(function* () {
        const app = yield* f.open();
        const listener = yield* app.start("10min");
        const to = listener.to.name;
        const relay = yield* app.job("relay", "one");
        const script = yield* app.job("script", "two");
        const theirs = yield* app.job("relay", "theirs");
        const other = yield* app.joined("other");
        const [p, q] = yield* Effect.forEach(yield* lookalikes, (chosen, n) =>
          app.joined("person" + n, chosen),
        );
        /** Each asker, and how it sends one message to the listener. */
        const askers = {
          "a job": (id: string, message: Schema.Json) => app.tell(relay, id, { to, message }),
          // (each message goes through a step of its own)
          "a script": (id: string, message: Schema.Json) =>
            app.tell(script, id, { to, message, step: "step-" + id }),
          "a job of another person": (id: string, message: Schema.Json) =>
            app.tellAs(other.sender, theirs, id, { to, message }),
          "the person": (id: string, message: Schema.Json) => app.send(listener, id, message),
          "one of two alike": (id: string, message: Schema.Json) =>
            app.sendAs(p!.sender, listener, id, message),
          "the other of them": (id: string, message: Schema.Json) =>
            app.sendAs(q!.sender, listener, id, message),
        };
        const names = Object.keys(askers) as Array<keyof typeof askers>;
        const watches: Array<readonly [keyof typeof askers, string]> = [];
        const senders: Array<Schema.Json> = [];
        for (const [n, who] of names.entries()) {
          const message = watchOf({ ...f.local.subjects[KINDS[n % KINDS.length]!] });
          const sent = yield* arriving(app, listener, "watch", askers[who]("ask" + n, message));
          watches.push([who, sent.entry]);
          senders.push(sent.sender);
        }
        expect(senders[names.indexOf("a job of another person")]).toEqual({
          _tag: "human",
          id: "other",
        });
        const ids = watches.map(([, watch]) => watch);
        yield* toldAll(app, listener, ids, 1);

        const issuers: Array<string> = [];
        for (const [n, who] of names.entries())
          for (const [k, [whose, watch]] of watches.entries()) {
            if (whose === who) continue;
            const send = askers[who](`foreign${n}-${k}`, cancelOf(watch));
            issuers.push((yield* arriving(app, listener, "cancel", send)).issuer);
          }
        // (who the host says sent them: a job's own id, and one flow for both of the two people)
        expect(issuers).toContain(relay.id);
        expect(issuers).toContain(theirs.id);
        expect(issuers, "the script's steps, not the script").not.toContain(script.id);
        for (const kind of KINDS) yield* f.local.change(kind);
        yield* app.send(listener, "again", CATCH_UP);
        yield* toldAll(app, listener, ids, 2);
        expect(
          (yield* app.events(listener)).filter(({ name }) => name === "canceled"),
          "nothing is canceled",
        ).toEqual([]);

        for (const [n, [who, watch]] of watches.entries()) {
          const send =
            who === "the person"
              ? app.line(cancelLine(watch))
              : askers[who]("own" + n, cancelOf(watch));
          yield* arriving(app, listener, "cancel", send);
        }
        expect(yield* canceled(app, listener, ids.length), "each its own").toEqual(ids.toSorted());
        expect(yield* app.shown(listener)).toEqual({});
      }),
    ),
);

// LJ22. Plant: answer no when the Ledger does not say who asked.
it.effect(
  "LJ22 scenario: a `cancel` whose look at the Ledger fails is not refused: the step dies, and in the listener's next life the same `cancel` counts",
  () => {
    let faults = 0;
    return lab(
      (f) =>
        Effect.gen(function* () {
          const app = yield* f.open();
          const listener = yield* app.start("10min");
          const to = listener.to.name;
          const asker = yield* app.job("relay", "asker");
          const message = watchOf({ ...f.local.subjects.checks });
          const { entry: watch } = yield* arriving(
            app,
            listener,
            "watch",
            app.tell(asker, "ask", { to, message }),
          );
          yield* told(app, listener, watch, 1);
          yield* app.due(listener, watch);
          faults = 1;
          yield* app.tell(asker, "own", { to, message: cancelOf(watch) });
          expect(yield* canceled(app, listener, 1)).toEqual([watch]);
          expect(faults, "the look failed once").toBe(0);
        }),
      {
        restarts: 1,
        reading: Effect.suspend(() => {
          if (faults === 0) return Effect.void;
          faults -= 1;
          return Effect.fail(new StorageFailed({ cause: Redacted.make(new Error("planned")) }));
        }),
      },
    );
  },
);

// LJ23. Plants: read the asker from the listener's saved state; compare the `pid`; let two messages that name no asker count as from one.
it.effect(
  "LJ23 scenario: a watch that a job asked under a host with the Reader alone, as one before this rule, is kept when the listener is opened as today's app: nobody else can cancel it, and the job can, in a new life under the same id. A watch asked by a message that is not addressed is nobody's to cancel, also by another such message",
  () =>
    lab((f) =>
      Effect.gen(function* () {
        const before = yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.open(
              undefined,
              undefined,
              undefined,
              "a host with the Reader alone",
            );
            const listener = yield* app.start("10min");
            const asker = yield* app.job("relay", "asker");
            const { entry: watch } = yield* arriving(
              app,
              listener,
              "watch",
              app.tell(asker, "ask", {
                to: listener.to.name,
                message: watchOf({ ...f.local.subjects.checks }),
              }),
            );
            yield* told(app, listener, watch, 1);
            return { listener, asker, watch };
          }),
        );
        const { listener, asker, watch } = before;
        const app = yield* f.open();
        const to = listener.to.name;
        const stranger = yield* app.job("relay", "stranger");
        const message = cancelOf(watch);
        yield* arriving(app, listener, "cancel", app.tell(stranger, "theirs", { to, message }));
        yield* arriving(app, listener, "cancel", app.line(cancelLine(watch)));
        // The older kind of message names no sender, only whose it is: its watch and its `cancel` share that and nothing else.
        const [person] = f.senders;
        const old = watchOf({ ...f.local.subjects.reviews });
        yield* app.tellAs(person, listener.to, "old", old);
        yield* until(Effect.map(app.shown(listener), (shown) => shown?.["old"]));
        yield* app.tellAs(person, listener.to, "old-cancel", cancelOf("old"));
        yield* f.local.change("checks");
        yield* app.send(listener, "again", CATCH_UP);
        yield* toldAll(app, listener, [watch], 2);

        yield* arriving(app, listener, "cancel", app.tell(asker, "own", { to, message }));
        expect(yield* canceled(app, listener, 1)).toEqual([watch]);
        expect(Object.keys((yield* app.shown(listener))!), "the older one is kept").toEqual([
          "old",
        ]);
        const lives = [...(yield* read(app.ledger, ProcessLedger.streamOf(asker.name)))]
          .map(({ body }) => body)
          .filter(Schema.is(ProcessLedger.Started))
          .filter(({ id }) => id === asker.id);
        expect(new Set(lives.map(({ pid }) => pid)).size, "it asked in an earlier life").toBe(2);
      }),
    ),
);
