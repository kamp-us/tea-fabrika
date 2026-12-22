// RL1, RL2, RL3, RL5, RL6 and RL9 of ticket 3520: webhook deliveries through the real receiver, the real project host on an SQLite file, the real
// listener with its real check of who sent a message, and the local code host. RL5 links a second computer over loopback. Deliveries and
// secrets are made up; nothing reaches GitHub and no process of the operating system starts.
import { createRequire } from "node:module";

import { NodeServices } from "@effect/platform-node";
import { beforeAll, expect, it } from "@effect/vitest";
import { StorageFailed } from "@kalfa/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, FileSystem, Layer, Redacted, type Schema, type Scope } from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import type * as Support from "./Listener.deliveries.test-support.ts";
import type * as Project from "./Listener.project.test-support.ts";

const load = createRequire(import.meta.url);
const { KINDS, pick, REPO, SEED }: typeof import("./Listener.test-support.ts") = load(
  "./Listener.test-support.ts",
);
const { scene, until }: typeof Project = load("./Listener.project.test-support.ts");
const {
  accountOf,
  changing,
  deliveryId,
  forging,
  inboxOf,
  readsOf,
  receiptsOf,
  receiving,
  SOURCES,
}: typeof Support = load("./Listener.deliveries.test-support.ts");
const { logged, SECRET }: typeof import("./Webhook.test-support.ts") = load(
  "./Webhook.test-support.ts",
);
const { buildPacks }: typeof import("./Packs.ts") = load("./Packs.ts");
type Lab = Support.Lab;
type App = Support.App;
type Started = Support.Started;

let pack: Effect.Success<ReturnType<typeof buildPacks>>;
beforeAll(async () => {
  pack = await Effect.runPromise(
    buildPacks("es2022").pipe(
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
    ),
  );
});

// Each case is seconds of a real project host: a failure is shown nearly as drawn, well within the time limit.
const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 4 }), seed: SEED, maxShrinks: 2 } };

/** One law's project, on a file of its own, on the live clock. */
const lab = <A, E>(law: (f: Lab) => Effect.Effect<A, E, Scope.Scope>) =>
  Effect.gen(function* () {
    const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    return yield* law(yield* scene(dir + "/project.db", pack));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive);

const watchOf = (subject: Schema.Json) => ({ _tag: "watch", data: { subject } });

/** Waits until something the recorder keeps is so. */
const when = (is: () => boolean) => until(Effect.sync(() => is() || undefined));

/** Watches one kind's subject and waits for its first answer. */
const watching = Effect.fnUntraced(function* (
  f: Lab,
  app: App,
  listener: Started,
  kind: (typeof KINDS)[number],
  id = "w",
) {
  const watch = yield* app.send(listener, id, watchOf({ ...f.local.subjects[kind] }));
  yield* app.told(listener, [watch], 1);
  return deliveryId(watch);
});

/** Whom each of a watch's events credits, in order, `undefined` where nobody is named. A last watch shows all before it was read. */
const credits = Effect.fnUntraced(function* (
  f: Lab,
  app: App,
  listener: Started,
  watch: string,
  settle: string,
) {
  yield* watching(f, app, listener, "checks", settle);
  return (yield* app.events(listener))
    .filter((event) => event.watch === watch && event.name === "answered")
    .map(({ account }) => account);
});

// RL1. Plant: make the send id fresh on each request.
it.effect(
  "RL1 scenario: a badly signed delivery, then two in reverse order, then a repeat: nothing bad is in the inbox, each good one has one receipt, and only a real change is told, with the account of its delivery",
  () =>
    lab((f) =>
      Effect.gen(function* () {
        const app = yield* f.open();
        const listener = yield* app.start("10min");
        const { name } = listener.to;
        const { deliver, forge } = yield* receiving(f, app, name);
        const change = changing(f.local);
        const watch = yield* watching(f, app, listener, "checks");
        const first = yield* change("checks", 11);
        const second = yield* change("checks", 12);

        expect(yield* forge("bad", second), "a wrong signature").toBe(401);

        expect(yield* deliver("two", second)).toBe(202);
        yield* app.told(listener, [watch], 2);
        expect(yield* deliver("one", first), "the older one, later").toBe(202);
        expect(yield* deliver("two", second), "the same one again").toBe(202);

        expect(yield* credits(f, app, listener, watch, "settle"), "one change, one event").toEqual([
          undefined,
          accountOf(12),
        ]);
        // (past the two watch requests, the rest is the project host's own answers to the listener's reads)
        const inbox = (yield* inboxOf(app, name)).filter(({ message }) =>
          JSON.stringify(message).includes('"delivered"'),
        );
        expect(inbox.map(({ send }) => send.local)).toEqual(["github:two", "github:one"]);
        for (const id of ["two", "one"])
          expect(yield* receiptsOf(f, app, "github:" + id), id).toMatchObject([
            {
              _tag: "accepted",
              entry: inbox.find(({ send }) => send.local === "github:" + id)?.entry,
            },
          ]);
        expect(yield* receiptsOf(f, app, "github:bad")).toEqual([]);
      }),
    ),
);

// RL2. Plants: make the send id fresh on each request; answer before the save.
it.effect.prop(
  "RL2 property: a stop before the save, after it, once the change is told, or during the read loses nothing: the redelivery is one receipt with the first save, the same process has one read in all over both openings, and the change is told once with its account",
  {
    kind: pick(KINDS),
  },
  ({ kind }) =>
    Effect.forEach(["before", "after", "told", "reading"] as const, (at) =>
      lab((f) =>
        Effect.gen(function* () {
          const change = changing(f.local);
          const { listener, watch, telling, saved, first } = yield* Effect.scoped(
            Effect.gen(function* () {
              const app = yield* f.open();
              const listener = yield* app.start("10min");
              const watch = yield* watching(f, app, listener, kind);
              const telling = yield* change(kind, 21);
              let reached = false;
              const reach = Effect.sync(() => void (reached = true));
              const { deliver } = yield* receiving(f, app, listener.to.name, (save) =>
                at === "before"
                  ? Effect.andThen(reach, Effect.never)
                  : at === "after" || at === "told"
                    ? Effect.andThen(save, Effect.andThen(reach, Effect.never))
                    : save,
              );
              if (at === "reading") f.gate.before = Effect.andThen(reach, Effect.never);
              let status: number | undefined;
              yield* deliver("d", telling).pipe(
                Effect.tap((got) => Effect.sync(() => void (status = got))),
                Effect.forkScoped,
              );
              yield* when(() => reached && (at !== "reading" || status !== undefined));
              expect(status, "answered only once saved").toBe(at === "reading" ? 202 : undefined);
              // (the save wakes the listener, so its read may end before the stop or after the reopen: "told" is the first of the two)
              if (at === "told") yield* app.told(listener, [watch], 2);
              return {
                listener,
                watch,
                telling,
                saved: yield* receiptsOf(f, app, "github:d"),
                first: app.asked,
              };
            }),
          );
          expect(saved.length, "saved before the stop").toBe(at === "before" ? 0 : 1);

          f.gate.before = Effect.void;
          const app = yield* f.open();
          const { name, id } = listener.to;
          const { deliver } = yield* receiving(f, app, name);
          expect(yield* deliver("d", telling), "the redelivery").toBe(202);
          const receipts = yield* receiptsOf(f, app, "github:d");
          expect(receipts).toHaveLength(1);
          if (at !== "before") expect(receipts, "the first save's receipt").toEqual(saved);
          yield* app.told(listener, [watch], 2);
          expect(yield* credits(f, app, listener, watch, "settle")).toEqual([
            undefined,
            accountOf(21),
          ]);
          const all = (yield* inboxOf(app, name)).filter(({ send }) => send.local === "github:d");
          expect(all).toHaveLength(1);
          expect(all[0]!.to.id, "the same process").toBe(id);
          expect(readsOf(all[0]!.entry, first, app.asked), "one read in all").toBe(1);
        }),
      ),
    ),
  depth,
);

// RL3. Plant: append to the inbox by name alone.
it.effect(
  "RL3 scenario: a delivery to a listener that is not there answers 503, starts nothing and logs only why, and a new listener under the name gets none of what the ended one was sent",
  () =>
    lab((f) =>
      Effect.gen(function* () {
        const change = changing(f.local);
        const { first, told } = yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.open();
            const first = yield* app.start("10min");
            yield* watching(f, app, first, "checks");
            const { deliver } = yield* receiving(f, app, first.to.name);
            const told = yield* change("checks", 31);
            // The read is held, so the listener ends with the delivery's work undone.
            f.gate.before = Effect.never;
            expect(yield* deliver("one", told)).toBe(202);
            yield* app.close(first);
            expect(yield* deliver("two", told), "a listener that is ending").toBe(503);
            return { first, told };
          }),
        );
        f.gate.before = Effect.void;
        const app = yield* f.open();
        const { name, id } = first.to;
        const { deliver } = yield* receiving(f, app, name);
        const { value, lines } = yield* logged(deliver("two-id", told));
        expect(value, "one that ended for good").toBe(503);
        expect(lines.join(), "the log says why").toContain("NoListener");
        for (const kept of ["two-id", "sender31", SECRET, name])
          expect(lines.join(), "and nothing of the delivery").not.toContain(kept);
        expect(yield* app.runner.whereis(name), "nothing started").toMatchObject({ _tag: "None" });

        const next = yield* app.start("10min");
        expect(next.to.name).toBe(name);
        expect(next.to.id, "a new process").not.toBe(id);
        const watch = yield* watching(f, app, next, "checks", "again");
        // GitHub sends it again, and its receipt is the ended listener's.
        expect(yield* deliver("one", told), "the ended one's own delivery").toBe(503);
        expect(app.checks, "no delivery of the ended one's reaches it").toEqual([]);
        expect(yield* deliver("three", yield* change("checks", 32))).toBe(202);
        yield* app.told(next, [watch], 2);
        expect(yield* credits(f, app, next, watch, "settle")).toEqual([undefined, accountOf(32)]);
        expect(app.checks).toEqual([true]);
        expect(
          (yield* inboxOf(app, name))
            .filter(({ send }) => send.local.startsWith("github:"))
            .map(({ send, to }) => [send.local, to.id]),
        ).toEqual([
          ["github:one", id],
          ["github:three", next.to.id],
        ]);
      }),
    ),
);

/** How a round of RL5 forges: which message comes first, the forged one's id, and what it says. */
const forgery = Arbitrary.all({
  first: pick(["forged", "real"] as const),
  id: pick(["the real one's", "another", "plain"] as const),
  content: pick(["made up", "an older real one"] as const),
});

// RL5. Plants: compare `senders` in place of the issuer; look up `github:<id>` in place of the step's own entry; drop the `github:` check;
// drop the check that the entry is a send.
it.effect.prop(
  "RL5 property: a message GitHub never sent, whoever sent it and whatever id and content it has, asks no read and credits nobody, and the real delivery beside it still gives its own account, whichever came first",
  { flow: forgery, host: forgery, client: forgery, computer: forgery, kind: pick(KINDS) },
  ({ kind, ...forgeries }) =>
    Effect.forEach(SOURCES, (source) =>
      lab((f) =>
        Effect.gen(function* () {
          const { first, id, content } = forgeries[source];
          const app = yield* f.open();
          const listener = yield* app.start("10min");
          const { deliver } = yield* receiving(f, app, listener.to.name);
          const forge = yield* forging(f, app, listener);
          const change = changing(f.local);
          const watch = yield* watching(f, app, listener, kind);
          const reads = () =>
            new Set(app.asked.filter(({ read }) => read.watch === watch).map((one) => one.token.id))
              .size;
          const older = yield* change(kind, 51);
          expect(yield* deliver("older", older)).toBe(202);
          yield* app.told(listener, [watch], 2);

          const label = `${source}: the ${first} one first, id ${id}, ${content}`;
          const told = yield* change(kind, 52);
          const ids = {
            "the real one's": "github:real",
            another: "github:other",
            plain: "plain",
          };
          // (the project host's own send with the prefix is the receiver's)
          const local = source === "host" ? "plain" : ids[id];
          const forged =
            content === "made up" ? { ...told.message, account: accountOf(951) } : older.message;
          // The project host turns a member's computer away before anything is saved, and the Ledger keeps one entry of an id.
          const refused =
            source === "computer"
              ? "denied"
              : source === "client" && first === "real" && id === "the real one's"
                ? "IdReused"
                : undefined;
          const before = { reads: reads(), checks: app.checks.length };
          let released = false;
          f.gate.before = Effect.gen(function* () {
            while (!released) yield* Effect.sleep("5 millis");
          });
          const order =
            first === "forged" ? (["forged", "real"] as const) : (["real", "forged"] as const);
          for (const [turn, which] of order.entries()) {
            if (which === "real") expect(yield* deliver("real", told), label).toBe(202);
            else {
              expect(yield* forge(source, local, forged), label).toEqual({
                refused,
                saved: refused ? 0 : 1,
              });
            }
            const judged = order.slice(0, turn + 1).filter((one) => one === "real" || !refused);
            yield* when(() => app.checks.length === before.checks + judged.length);
            expect(app.checks.slice(before.checks), label).toEqual(
              judged.map((one) => one === "real"),
            );
            if (which === "real") yield* when(() => reads() === before.reads + 1);
          }
          released = true;
          yield* app.told(listener, [watch], 3);
          expect(
            yield* credits(f, app, listener, watch, "settle"),
            label + ": the real accounts alone",
          ).toEqual([undefined, accountOf(51), accountOf(52)]);
          expect(reads(), label + ": the forged one asked no read").toBe(before.reads + 1);
        }),
      ),
    ),
  depth,
);

// RL6. Plants: keep the receiver's ids in memory; answer `false` on a Ledger failure.
it.effect.prop(
  "RL6 property: a real and a forged delivery unread at a stop, before the check or between it and the step's save, get the same answers after the reopen, and a Ledger that fails during the check never makes the real one count as forged",
  {
    first: pick(["forged", "real"] as const),
    failures: pick([0, 1]),
    kind: pick(KINDS),
  },
  ({ first, failures, kind }) =>
    Effect.forEach(["before the check", "before the save"] as const, (at) =>
      lab((f) =>
        Effect.gen(function* () {
          const change = changing(f.local);
          const { listener, watch } = yield* Effect.scoped(
            Effect.gen(function* () {
              let reached = false;
              const stop = Effect.andThen(
                Effect.sync(() => void (reached = true)),
                Effect.never,
              );
              const app = yield* f.open(undefined, undefined, {
                call: (check) => (at === "before the check" ? stop : Effect.andThen(check, stop)),
                read: Effect.void,
              });
              const listener = yield* app.start("10min");
              const watch = yield* watching(f, app, listener, kind);
              const { deliver } = yield* receiving(f, app, listener.to.name);
              const forge = yield* forging(f, app, listener);
              const told = yield* change(kind, 61);
              const forged = { ...told.message, account: accountOf(961) };
              const real = Effect.gen(function* () {
                expect(yield* deliver("d", told)).toBe(202);
              });
              if (first === "real") yield* real;
              expect((yield* forge("flow", "github:d", forged)).saved).toBe(1);
              if (first === "forged") yield* real;
              yield* when(() => reached);
              return { listener, watch };
            }),
          );

          // A Ledger that fails during the check ends the listener's life, and the message waits for the next one.
          for (let left = failures; left > 0; left--)
            yield* Effect.scoped(
              Effect.gen(function* () {
                let failed = false;
                const app = yield* f.open(undefined, undefined, {
                  call: (check) => check,
                  read: Effect.suspend(() => {
                    failed = true;
                    return Effect.fail(
                      new StorageFailed({ cause: Redacted.make(new Error("full")) }),
                    );
                  }),
                });
                yield* when(() => failed && app.checks.length > 0);
                expect(yield* app.answered(listener, watch), "nothing is told").toHaveLength(1);
                expect(app.checks, "nothing counts as forged").toEqual(["died"]);
              }),
            );
          const app = yield* f.open();
          yield* when(() => app.checks.length === 2);
          expect(app.checks, at).toEqual(first === "forged" ? [false, true] : [true, false]);
          yield* app.told(listener, [watch], 2);
          expect(yield* credits(f, app, listener, watch, "settle"), at).toEqual([
            undefined,
            accountOf(61),
          ]);
        }),
      ),
    ),
  depth,
);

// RL9. Plants: leave the origin out of what the app's installer gives; trust a missing origin; drop the
// installer's warning; name the delivery in it.
it.effect.prop(
  "RL9 property: the app's own installer gives the origin that makes a delivery count, and a host written before deliveries, with no `root` or with the Reader alone, still runs the listener, whose saved delivery asks no read and credits nobody until an app opens the project again; with no `root` the installer warns once for each such delivery, and names nothing of it",
  { kind: pick(KINDS) },
  ({ kind }) =>
    Effect.forEach(["a host with no root", "a host with the Reader alone"] as const, (giving) =>
      lab((f) =>
        Effect.gen(function* () {
          const change = changing(f.local);
          const { value, lines } = yield* logged(
            Effect.scoped(
              Effect.gen(function* () {
                const app = yield* f.open(undefined, undefined, undefined, giving);
                const listener = yield* app.start("10min");
                const watch = yield* watching(f, app, listener, kind, "watched-one");
                const { deliver } = yield* receiving(f, app, listener.to.name);
                const before = app.asked.length;
                const telling = yield* change(kind, 92);
                // (the same change, told by another sender)
                const sender = { id: 91, login: "sender91", type: "User" };
                const old = { ...telling, body: { ...telling.body, sender } };
                for (const id of ["old-one", "old-two"])
                  expect(yield* deliver(id, old), giving).toBe(202);
                // (a later watch's answer shows the deliveries' steps are past)
                yield* watching(f, app, listener, "checks", "past");
                expect(app.asked.slice(before).map(({ read }) => read.watch === watch)).toEqual([
                  false,
                ]);
                expect(app.checks, `${giving}: none counts`).toEqual(
                  giving === "a host with no root" ? [false, false] : [],
                );
                return { listener, watch, telling };
              }),
            ),
          );
          const { listener, watch, telling } = value;
          const warnings = lines.filter((line) => line.includes('"level":"WARN"'));
          expect(warnings, `${giving}: one warning for each`).toHaveLength(
            giving === "a host with no root" ? 2 : 0,
          );
          for (const kept of [
            "old-one",
            "old-two",
            "sender91",
            watch,
            listener.to.id,
            REPO,
            ...Object.values(telling.message.touches).map((part) => JSON.stringify(part)),
            JSON.stringify(telling.message.shows),
          ])
            expect(warnings.join(), "and nothing of the delivery").not.toContain(kept);
          const app = yield* f.open();
          const { deliver } = yield* receiving(f, app, listener.to.name);
          expect(yield* deliver("new", telling)).toBe(202);
          yield* watching(f, app, listener, "checks", "after");
          expect(
            app.asked.some(({ read }) => read.watch === watch),
            "the app's delivery asks a read",
          ).toBe(true);
          expect(app.checks, giving).toEqual([true]);
          yield* app.told(listener, [watch], 2);
          expect(yield* credits(f, app, listener, watch, "settle"), giving).toEqual([
            undefined,
            accountOf(92),
          ]);
        }),
      ),
    ),
  { arbitrary: { ...depth.arbitrary, runs: runsFor({ fast: 3, full: 3 }) } },
);
