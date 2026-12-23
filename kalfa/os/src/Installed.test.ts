import { expect, expectTypeOf, it } from "@effect/vitest";
import { Cause, Deferred, Effect, Exit, Fiber, FileSystem, PlatformError, Result } from "effect";
import { Digest } from "effect/crypto";

import os from "../package.json" with { type: "json" };
import { publish, reader as checked } from "./build-cache.ts";
import { matches } from "./build-external.ts";
import { checkBindings } from "./build-output.ts";
import { snapshot } from "./build-snapshot.ts";
import { depth, number, services, word } from "./build.test-support.ts";
import { type BuildError, failure, SourceChanged } from "./BuildError.ts";
import { failed as notOpened } from "./OpenFailed.ts";
import { version } from "./Pack.test-support.ts";

const reader = (source: Parameters<typeof checked>[0]) =>
  Effect.map(checked(source), ({ versions }) => versions);

const set = (n: number) => ({
  interpreter: version(n),
  runner: version(n + 1),
  startup: version(n + 2),
});

const entries = ({ interpreter, runner, startup }: ReturnType<typeof set>) => ({
  "InterpreterBuild.ts": interpreter,
  "RunnerBuild.ts": runner,
  "StartupBuild.ts": startup,
});

const host = (sample: number) => {
  const versions = set(sample);
  const files = ["entry.ts", "dep.ts"];
  const state = {
    builds: 0,
    saved: undefined as string | undefined,
    tree: version(1),
  };
  const source = {
    load: Effect.sync(() => state.saved),
    save: (text: string) =>
      Effect.sync(() => {
        state.saved = text;
      }),
    capture: () => Effect.sync(() => state.tree),
    snapshot: () => Effect.sync(() => state.tree),
    derive: Effect.gen(function* () {
      yield* Effect.yieldNow;
      state.builds++;
      return { versions, files, entries: entries(versions) };
    }),
  };
  return { versions, files, state, source };
};

it.effect.prop(
  "One host shares a cold calculation and a warm host needs no compiler",
  { sample: number, callers: number },
  ({ sample, callers }) =>
    Effect.gen(function* () {
      const { source, versions, state } = host(sample);
      const read = reader(source);
      const calls = Array.from({ length: 2 + (callers % 7) }, () => read);
      expect(yield* Effect.all(calls, { concurrency: "unbounded" })).toEqual(
        calls.map(() => versions),
      );
      expect(state.builds).toBe(1);
      expect(yield* reader({ ...source, derive: Effect.die("compiler unavailable") })).toEqual(
        versions,
      );
      expect(state.builds).toBe(1);
    }),
  depth,
);

it.effect.prop(
  "Only an intact record for this source can supply any installed version",
  { sample: number, cut: number },
  ({ sample, cut }) =>
    Effect.gen(function* () {
      const { source, versions, state } = host(sample);
      yield* reader(source);
      const text = state.saved!;
      const swap = text
        .replace(versions.runner, "swap")
        .replace(versions.startup, versions.runner)
        .replace("swap", versions.startup);
      for (const saved of [
        undefined,
        text.slice(0, cut % text.length),
        '{"extra":1,' + text.slice(1),
        swap,
        text.replace(versions.runner, "bad"),
        text.replace(/"checksum":"./, '"checksum":"z'),
        text.replace(versions.interpreter, version(sample ^ 1)),
        text.replace("dep.ts", "new.ts"),
      ]) {
        state.saved = saved;
        const before = state.builds;
        expect(yield* reader(source)).toEqual(versions);
        expect(state.builds).toBe(before + 1);
      }
      const warm = reader(source);
      state.tree = version(2);
      expect((yield* Effect.flip(warm)).reason).toBe("input");
      const broken = failure("build", new Error("compiler failed"));
      expect(yield* Effect.flip(reader({ ...source, derive: Effect.fail(broken) }))).toBe(broken);
      const next = set(sample + 7);
      expect(
        yield* reader({
          ...source,
          derive: Effect.as(source.derive, {
            versions: next,
            files: ["new.ts"],
            entries: entries(next),
          }),
        }),
      ).toEqual(next);
    }),
  depth,
);

it.effect.prop(
  "A loaded host refuses edits before and during calculation and survives failed publication",
  { sample: number },
  ({ sample }) =>
    Effect.gen(function* () {
      const { source, state, versions } = host(sample);
      const broken = failure("input", new Error("unreadable"));
      let initial = true;
      const failed = reader({
        ...source,
        capture: () => Effect.suspend(() => (initial ? Effect.fail(broken) : source.capture())),
      });
      initial = false;
      expect(yield* Effect.flip(failed)).toBe(broken);
      expect(state.builds).toBe(0);
      const loaded = reader(source);
      state.tree = version(2);
      expect(Result.isFailure(yield* Effect.result(loaded))).toBe(true);
      const changing = reader({
        ...source,
        derive: Effect.tap(source.derive, () =>
          Effect.sync(() => {
            state.tree = version(3);
          }),
        ),
      });
      expect(Result.isFailure(yield* Effect.result(changing))).toBe(true);
      expect(state.saved).toBeUndefined();
      const uncovered = reader({
        ...source,
        snapshot: (_, required) =>
          required?.includes("dep.ts") ? Effect.fail(broken) : source.snapshot(),
      });
      expect(yield* Effect.flip(uncovered)).toBe(broken);
      expect(state.saved).toBeUndefined();
      const readOnly = reader({
        ...source,
        load: Effect.fail(broken),
        save: () => Effect.fail(broken),
      });
      expect(yield* readOnly).toEqual(versions);
      expect(state.saved).toBeUndefined();
    }),
  depth,
);

// Plants: give the source change in build-cache.ts its old words back; drop the `message` of BuildError or OpenFailed.
it.effect(
  "A project that does not open says that Kalfa's files changed, and shows no other cause",
  () =>
    Effect.gen(function* () {
      const said = "Kalfa's own files changed after this process loaded them. Start it again.";
      const { source, state } = host(1);
      const loaded = reader(source);
      state.tree = version(2);
      const verified = reader({
        ...host(1).source,
        verify: () => Effect.fail(failure("input", new SourceChanged())),
      });
      for (const read of [loaded, verified]) {
        const error = yield* Effect.flip(read);
        expect(error.reason).toBe("input");
        expect(notOpened("program")(error).message).toBe(
          "The project did not open: program. " + said,
        );
      }
      for (const cause of [failure("input", new Error("secret")), new Error("secret"), "secret"])
        expect(notOpened("program")(cause).message).toBe("The project did not open: program.");
    }),
);

it.effect.prop(
  "The host refuses versions assigned to the wrong entries",
  { sample: number },
  ({ sample }) =>
    Effect.gen(function* () {
      const { source, versions, state, files } = host(sample);
      for (const changed of [
        { ...versions, runner: versions.startup },
        { ...versions, interpreter: versions.runner },
        { ...versions, startup: versions.interpreter },
        { ...versions, runner: versions.startup, startup: versions.runner },
        { ...versions, interpreter: versions.runner, runner: versions.interpreter },
        { ...versions, interpreter: versions.startup, startup: versions.interpreter },
      ]) {
        const derive = Effect.succeed({ versions: changed, files, entries: entries(versions) });
        expect(Result.isFailure(yield* Effect.result(reader({ ...source, derive })))).toBe(true);
        expect(state.saved).toBeUndefined();
      }
    }),
  depth,
);

it.effect.prop(
  "Publication replaces a whole record or leaves the last one and removes staging",
  { sample: number },
  ({ sample }) =>
    Effect.gen(function* () {
      const { versions, source, state } = host(sample);
      yield* reader(source);
      const old = state.saved!;
      state.tree = version(2);
      for (const fault of ["readonly", "write", "rename", "cleanup", "interrupt", "none"]) {
        const entered = yield* Deferred.make<void>();
        const blocked = Effect.fail(
          PlatformError.badArgument({ module: "FileSystem", method: fault }),
        );
        let staged: string | undefined;
        let final = old;
        let directory = false;
        const fs = FileSystem.makeNoop({
          makeDirectory: () => (fault === "readonly" ? blocked : Effect.void),
          makeTempDirectory: (options) =>
            Effect.sync(() => {
              expect(options?.directory).toBe(".turbo");
              directory = true;
              return ".turbo/stage";
            }),
          writeFileString: (file, text, options) =>
            Effect.gen(function* () {
              expect(file.startsWith(".turbo/stage/")).toBe(true);
              expect(options?.flag).toBe("wx");
              staged = text;
              if (fault === "write") return yield* blocked;
              if (fault === "interrupt") {
                yield* Deferred.succeed(entered, undefined);
                return yield* Effect.never;
              }
            }),
          rename: (_, target) =>
            Effect.gen(function* () {
              expect(target).toBe(".turbo/installed.json");
              if (fault === "rename") return yield* blocked;
              final = staged!;
            }),
          remove: (dir) =>
            Effect.gen(function* () {
              expect(dir).toBe(".turbo/stage");
              directory = false;
              if (fault === "cleanup") return yield* blocked;
            }),
        });
        const save = (text: string) =>
          publish(".turbo/installed.json", text).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
          );
        const read = reader({ ...source, save });
        if (fault === "interrupt") {
          const fiber = yield* Effect.forkChild(read);
          yield* Deferred.await(entered);
          yield* Fiber.interrupt(fiber);
          const exit = yield* Fiber.await(fiber);
          expect(Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause)).toBe(true);
        } else expect(yield* read).toEqual(versions);
        expect(directory).toBe(false);
        if (fault === "none" || fault === "cleanup") {
          expect(final).not.toBe(old);
          expect(
            yield* reader({
              ...source,
              load: Effect.succeed(final),
              derive: Effect.die("cache miss"),
            }),
          ).toEqual(versions);
        } else expect(final).toBe(old);
      }
    }),
  depth,
);

it.effect.prop(
  "A proof includes required bytes and every reachable package",
  { name: word, sample: number },
  ({ name, sample }) =>
    Effect.gen(function* () {
      const file = "/" + name + "/index.js";
      let bytes = version(sample);
      let type: FileSystem.File.Type = "Unknown";
      const fs = FileSystem.makeNoop({
        readFile: () => Effect.succeed(new TextEncoder().encode(bytes)),
        readFileString: () => Effect.succeed(JSON.stringify({ name })),
        realPath: Effect.succeed,
        readDirectoryEntries: () => Effect.succeed([{ name, type }]),
      });
      const proof = snapshot([file], [file]).pipe(Effect.provideService(FileSystem.FileSystem, fs));
      const digest = yield* Digest.Digest;
      const broken = proof.pipe(
        Effect.provideService(Digest.Digest, {
          ...digest,
          digestHex: () => Effect.die(new Error("digest")),
        }),
      );
      expect((yield* Effect.flip(broken)).reason).toBe("input");
      const first = yield* proof;
      // Synchronous directory entries report these unrelated neighbors as unknown.
      for (type of ["FIFO", "Socket", "CharacterDevice", "BlockDevice"] as const) {
        expect(yield* proof).toBe(first);
      }
      type = "Unknown";
      bytes = version(sample + 1);
      expect(yield* proof).not.toBe(first);
      expect(
        (yield* Effect.flip(
          snapshot([file], [file + ".missing"]).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
          ),
        )).reason,
      ).toBe("input");
      const unreachable = { [name]: { files: [file], hash: bytes } };
      expect(
        yield* matches("/", unreachable).pipe(Effect.provideService(FileSystem.FileSystem, fs)),
      ).toBe(false);
    }).pipe(Effect.provide(services)),
  depth,
);

it.effect.prop(
  "Both packed registrations have exactly the expected fields",
  { sample: number, name: word },
  ({ sample, name }) =>
    Effect.gen(function* () {
      const versions = set(sample);
      const runner = { registration: "/bin/runner", version: versions.runner };
      const startup = { registration: "/bin/runner", version: versions.startup };
      const interpreter = { version: versions.interpreter };
      const packed = { interpreter, runner, startup };
      yield* checkBindings(packed, versions);
      for (const changed of [
        { ...packed, runner: { ...runner, [name]: true } },
        { ...packed, startup: { ...startup, [name]: true } },
        { ...packed, runner: startup, startup: runner },
        { ...packed, interpreter: runner },
      ]) {
        const result = yield* Effect.result(checkBindings(changed, versions));
        expect(Result.isFailure(result) && result.failure.reason === "build").toBe(true);
      }
    }),
  depth,
);

it("type: installed hosts need no services and every packed API keeps the workspace types", () => {
  type Installed = typeof import("./Installed.ts");
  type Bindings = typeof import("./InstalledBindings.ts");
  expectTypeOf<Installed["installed"]>().toExtend<Effect.Effect<unknown, BuildError>>();
  expectTypeOf<Bindings["command"]["install"]>().toExtend<Effect.Effect<unknown, BuildError>>();
  expectTypeOf<Bindings["project"]["open"]>().toExtend<Effect.Effect<unknown, BuildError>>();
  expectTypeOf<Bindings["interpreter"]>().toExtend<Effect.Effect<unknown, BuildError>>();
  expect(Object.keys(os.exports)).toEqual(
    expect.arrayContaining([".", "./node", "./startup", "./version", "./build", "./package.json"]),
  );
  expect(Object.keys(os.publishConfig.exports).sort()).toEqual(Object.keys(os.exports).sort());
  for (const [name, mapping] of Object.entries(os.publishConfig.exports)) {
    const source = Object.entries(os.exports).find(([key]) => key === name)?.[1];
    if (name === "./package.json") expect(mapping).toBe(source);
    else expect(mapping).toMatchObject({ types: source });
  }
});
