import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Arbitrary, ConfigProvider, Duration, Effect, FileSystem, Schema } from "effect";

import { settings } from "./HostSettings.ts";
import { depth } from "./Tree.test-support.ts";

const waits = Arbitrary.schema(
  Schema.NonEmptyArray(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 90 }))).check(
    Schema.isMaxLength(4),
  ),
);

// Plant: always answer the default waits.
it.effect.prop(
  "M13 a room's waits are a setting of the computer: ten seconds, then five minutes twice, until its person says otherwise",
  { waits },
  ({ waits }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const HOME = yield* fs.makeTempDirectoryScoped();
      const read = settings.pipe(
        Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME }))),
        Effect.map(({ recoverAfter }) => recoverAfter.map((wait) => Duration.toSeconds(wait))),
      );
      expect(yield* read).toEqual([10, 300, 300]);
      const own = JSON.stringify(waits.map((wait) => wait + " seconds"));
      yield* fs.makeDirectory(HOME + "/.kalfa");
      yield* fs.writeFileString(
        HOME + "/.kalfa/kalfa.toml",
        "[project]\nrecover-after = " + own + "\n",
      );
      expect(yield* read).toEqual(waits);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

// Plant: leave the setting out of the preferences.
it.effect.prop(
  "U15 how long a start may go unanswered before the prompt says so is a setting: a second, until its person says otherwise, and never nothing",
  { wait: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9000 }))) },
  ({ wait }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const HOME = yield* fs.makeTempDirectoryScoped();
      const read = settings.pipe(
        Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME }))),
        Effect.map(({ preferences }) => preferences.sentAfter),
      );
      expect(yield* read).toBe(1000);
      yield* fs.makeDirectory(HOME + "/.kalfa");
      const write = (text: string) =>
        fs.writeFileString(HOME + "/.kalfa/kalfa.toml", `[fabsh]\nsent-after = "${text}"\n`);
      yield* write(wait + " millis");
      expect(yield* read).toBe(wait);
      yield* write("0 millis");
      expect((yield* Effect.flip(read)).reason).toBe("storage");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
