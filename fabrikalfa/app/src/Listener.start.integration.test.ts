// LS1 of ticket 4269, and LS2 of ticket 3856 for the restart case of ticket 3521: the listener as a project's start file starts it, on a real project file, with the app's own provider and webhook
// receiver. The delivery and its secret are made up, and asking GitHub for failed deliveries is a stand-in: nothing reaches GitHub.
import { createRequire } from "node:module";

import { NodeServices } from "@effect/platform-node";
import { expect, inject, it } from "@effect/vitest";
import { Setting } from "@kalfa/config";
import { SendDoor } from "@kalfa/os";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, FileSystem, Layer, Schema } from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import type * as Start from "./Listener.start.test-support.ts";

// A built pack loads `@kalfa/program` as Node does. The host must share that one copy, so it is loaded by Node too, not by Vite.
const load = createRequire(import.meta.url);
const { started }: typeof Start = load("./Listener.start.test-support.ts");
const { until, values }: typeof import("./Listener.project.test-support.ts") = load(
  "./Listener.project.test-support.ts",
);
const { accountOf, changing, receiving }: typeof import("./Listener.deliveries.test-support.ts") =
  load("./Listener.deliveries.test-support.ts");
const { read }: typeof import("./CI.test-support.ts") = load("./CI.test-support.ts");
const { catchingUp }: typeof import("./Listener.ts") = load("./Listener.ts");
const { loadPack }: typeof import("@kalfa/os/build") = load("@kalfa/os/build");

// LS1. Plants: leave the optional members out of what start-up gives a program; ask another process's choice for them.
it.effect(
  "LS1 scenario: a listener a start file started asks one joint read for two watches of one asker, asks for failed deliveries again, and believes a real delivery",
  () =>
    Effect.gen(function* () {
      const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const app = yield* started(dir + "/project.db", yield* loadPack(inject("pack")));
      const { subjects } = app.local;
      yield* app.send("one", { _tag: "watch", data: { subject: subjects.checks } });
      yield* app.send("two", { _tag: "watch", data: { subject: subjects.reviews } });
      yield* app.told(2);
      const alone = app.asked.alone;

      yield* app.send("again", { _tag: "catch_up", data: { again: true } });
      yield* until(
        Effect.sync(() => app.joints.length > 0 || app.asked.alone > alone || undefined),
      );
      expect(app.joints.map(({ watches }) => watches.length)).toEqual([2]);
      expect(app.asked, "no watch is read alone").toEqual({ alone, redeliveries: 1 });

      const { deliver } = yield* receiving(app, app, app.name);
      expect(yield* deliver("d", yield* changing(app.local)("checks", 7))).toBe(202);
      expect((yield* app.told(3))[2]).toEqual(accountOf(7));
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
      TestClock.withLive,
    ),
);

// LS2. The approval here is the one fact a member's yes saves; the page and its passkey have their laws in `@kalfa/os`. Plants: let no
// approved life start; send `catch_up` without `again`, and every watch is read before the old read has ended.
it.effect(
  "LS2 scenario: a listener misses two deliveries and crashes with a read unfinished until its restarts run out, and is brought back by an approved restart long before its timer: the unfinished read ends first, once, and then every watch is read once at once",
  () =>
    Effect.gen(function* () {
      const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      let crashing = false;
      const app = yield* started(dir + "/project.db", yield* loadPack(inject("pack")), {
        joined: true,
        readTimeout: Setting.DurationText.make("40 seconds"),
        checking: (check) =>
          Effect.suspend(() => (crashing ? Effect.die(new Error("the listener crashed")) : check)),
      });
      const change = changing(app.local);
      const when = (is: () => boolean, what: string) =>
        until(Effect.sync(() => is() || undefined)).pipe(
          Effect.timeoutOrElse({
            duration: "20 seconds",
            orElse: () => Effect.die(new Error("this never came: " + what)),
          }),
        );
      const facts = Effect.map(read(app.ledger, ProcessLedger.streamOf(app.name)), (rows) =>
        rows.map(({ type }) => type),
      );
      const { deliver } = yield* receiving(app, app, app.name);
      yield* catchingUp(app.runner, app.ledger, app.name, values).pipe(
        Effect.provideService(SendDoor, app.door),
      );
      const { subjects } = app.local;
      yield* app.send("w41", { _tag: "watch", data: { subject: subjects.reviews } });
      yield* app.told(1);
      yield* app.send("w42", { _tag: "watch", data: { subject: subjects.checks } });
      yield* app.told(2);
      const [w41, w42, ...others] = new Set(app.tokens.map(({ watch }) => watch));
      if (w41 === undefined || w42 === undefined) return yield* Effect.die("a watch was not read");
      expect(others).toEqual([]);
      const readsOf = (watch: string) => [
        ...new Set(app.tokens.filter((one) => one.watch === watch).map(({ token }) => token)),
      ];

      // 41 is told of a change, and its read stays in flight.
      let holding = true;
      app.gate.before = Effect.suspend(() =>
        app.reads.at(-1) === "reviews" && holding
          ? Effect.asVoid(when(() => !holding, "the end of the hold"))
          : Effect.void,
      );
      const before = app.reads.length;
      expect(yield* deliver("d1", yield* change("reviews", 31))).toBe(202);
      yield* when(() => app.reads.length > before, "41's read");
      // Both change, and neither delivery comes.
      yield* change("reviews", 32);
      yield* change("checks", 33);
      const old = { w41: readsOf(w41), w42: readsOf(w42) };
      const unfinished = old.w41.at(-1)!;

      crashing = true;
      yield* deliver("crash", yield* change("changeRequest", 34));
      yield* until(Effect.map(facts, (types) => (types.includes("ended") ? true : undefined))).pipe(
        Effect.timeout("20 seconds"),
      );
      expect(yield* facts, "its one restart, and no more").toEqual([
        "starting",
        "started",
        "exited",
        "owed",
        "started",
        "exited",
        "ended",
      ]);
      crashing = false;
      yield* Effect.sleep("500 millis");
      expect(yield* facts, "nothing brings it back but an approval").toHaveLength(7);
      const passes = app.asked.redeliveries;

      const next = yield* app.approve(app.target);
      yield* when(() => app.asked.redeliveries > passes, "the new life's catch-up");
      yield* Effect.sleep("500 millis");
      const fresh = () => ({
        w41: readsOf(w41).filter((token) => !old.w41.includes(token)),
        w42: readsOf(w42).filter((token) => !old.w42.includes(token)),
      });
      const takenOf = (token: string) => app.taken.filter(({ key }) => key.includes(token)).length;
      expect(fresh(), "nothing is read before the old read has ended").toEqual({
        w41: [],
        w42: [],
      });
      expect(takenOf(unfinished)).toBe(0);
      holding = false;
      yield* when(() => takenOf(unfinished) > 0, "the old read's end");
      yield* when(() => fresh().w41.length > 0 && fresh().w42.length > 0, "a read of each watch");
      // The first two answers, then each watch's change, once: the timer is ten minutes away.
      expect((yield* app.told(4)).length).toBe(4);
      yield* Effect.sleep("1 second");
      expect((yield* app.told(4)).length, "each change, once").toBe(4);
      expect(fresh().w41, "41 is read once for the new life").toHaveLength(1);
      expect(fresh().w42, "42 is read once for the new life").toHaveLength(1);
      expect(takenOf(unfinished), "the old read, answered once").toBe(1);
      const lives = (yield* read(app.ledger, ProcessLedger.streamOf(app.name)))
        .map(({ body }) => body)
        .filter(Schema.is(ProcessLedger.Started))
        .map(({ pid }) => pid);
      expect(lives, "one approved life, under the approved pid").toHaveLength(3);
      expect(lives.at(-1)).toBe(next);
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
      TestClock.withLive,
    ),
);
