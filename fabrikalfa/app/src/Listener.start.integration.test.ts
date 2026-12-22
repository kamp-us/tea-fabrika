// LS1 of ticket 4269: the listener as a project's start file starts it, on a real project file, with the app's own provider and webhook
// receiver. The delivery and its secret are made up, and asking GitHub for failed deliveries is a stand-in: nothing reaches GitHub.
import { createRequire } from "node:module";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer } from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import type * as Start from "./Listener.start.test-support.ts";

// A built pack loads `@kalfa/program` as Node does. The host must share that one copy, so it is loaded by Node too, not by Vite.
const load = createRequire(import.meta.url);
const { started }: typeof Start = load("./Listener.start.test-support.ts");
const { until }: typeof import("./Listener.project.test-support.ts") = load(
  "./Listener.project.test-support.ts",
);
const { accountOf, changing, receiving }: typeof import("./Listener.deliveries.test-support.ts") =
  load("./Listener.deliveries.test-support.ts");
const { buildPacks }: typeof import("./Packs.ts") = load("./Packs.ts");

// LS1. Plants: leave the optional members out of what start-up gives a program; ask another process's choice for them.
it.effect(
  "LS1 scenario: a listener a start file started asks one joint read for two watches of one asker, asks for failed deliveries again, and believes a real delivery",
  () =>
    Effect.gen(function* () {
      const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const app = yield* started(dir + "/project.db", yield* buildPacks("es2022"));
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
