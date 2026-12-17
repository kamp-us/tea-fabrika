// Q4 (ticket 2069): `@kalfa/transport/Settings` wires its two settings to `@kalfa/config`. Which texts a length of time takes is config's
// own law (D1 to D5 of its `DurationText.test.ts`), so this checks the wiring only: the keys, the defaults, that a group of them starts
// from no file, that config's own refusal stops the start, and that `durations` gives the core's own default wait. Nothing reads a disk.
import { expect, it } from "@effect/vitest";
import { SettingGroup } from "@kalfa/config";
import { ConfigProvider, Duration, Effect, Exit, FileSystem, Layer, Option, Path } from "effect";

import { ConnectWait } from "./index.ts";
import * as Settings from "./Settings.ts";

const ROOT = "/work";

const REPO_FILE = `${ROOT}/.demo/demo.toml`;

const group = SettingGroup.make("demo", ...Settings.all);

/** The group's start on files held in memory and an empty environment. */
const started = (files: Readonly<Record<string, string>>) => {
  const text = (path: string) => files[path];

  const disk = FileSystem.makeNoop({
    exists: (path) => Effect.succeed(text(path) !== undefined),
    readFileString: (path) => {
      const found = text(path);

      return found === undefined
        ? FileSystem.makeNoop({}).readFileString(path)
        : Effect.succeed(found);
    },
    readFile: (path) => {
      const found = text(path);

      return found === undefined
        ? FileSystem.makeNoop({}).readFile(path)
        : Effect.succeed(new TextEncoder().encode(found));
    },
  });

  return group.pipe(
    Effect.provide(
      SettingGroup.layer(group, { version: "1.0.0", repo: ROOT }).pipe(
        Layer.provideMerge(Layer.merge(Layer.succeed(FileSystem.FileSystem)(disk), Path.layer)),
        Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))),
      ),
    ),
    Effect.exit,
  );
};

// Q4. Plant: default `connectWait` to "5 seconds" while the core keeps 10 (the equality with ConnectWait's default: red); declare
// `pingInterval` with `Schema.String` (the "0 seconds" file starts: red).
it.effect(
  "Q4 scenario: a group of Settings.all started from no file gives 30 seconds and 10 seconds; durations of them is 30 seconds and ConnectWait's own default; a file with ping-interval 0 seconds or 30 stops the start; the keys are transport.ping-interval and transport.connect-wait",
  () =>
    Effect.gen(function* () {
      expect(Settings.pingInterval.name).toBe("transport.ping-interval");
      expect(Settings.connectWait.name).toBe("transport.connect-wait");
      expect(Option.getOrUndefined(Settings.pingInterval.default)).toBe("30 seconds");
      expect(Option.getOrUndefined(Settings.connectWait.default)).toBe("10 seconds");

      const defaults = yield* started({});
      expect(Exit.isSuccess(defaults), "starts with nothing set").toBe(true);

      if (Exit.isSuccess(defaults)) {
        expect(defaults.value.pingInterval).toBe("30 seconds");
        expect(defaults.value.connectWait).toBe("10 seconds");

        const durations = Settings.durations(defaults.value);
        expect(Duration.toMillis(durations.ping), "the ping interval").toBe(30_000);
        expect(
          Duration.toMillis(durations.connectWait),
          "the wait is ConnectWait's own default",
        ).toBe(Duration.toMillis(yield* ConnectWait));
      }

      for (const written of ['"0 seconds"', '"30"']) {
        const refused = yield* started({
          [REPO_FILE]: `[transport]\nping-interval = ${written}\n`,
        });
        expect(Exit.isFailure(refused), `ping-interval = ${written} stops the start`).toBe(true);
      }
    }),
);
