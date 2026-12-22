import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Door } from "@kalfa/kernel";
import { buildProgram } from "@kalfa/os/build";
import { Effect, FileSystem, Path, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import * as Bindings from "./Bindings.ts";
import { services } from "./build.test-support.ts";
import { SendDoor } from "./index.ts";
import * as Inspect from "./Inspect.ts";
import { allowed, disk, fileOf, installation, isolated } from "./node.test-support.ts";
import { open } from "./node.ts";
import { read } from "./Send.test-support.ts";
import { lab } from "./Startup.test-support.ts";

const version = (name: string) =>
  buildProgram({ entry: join(import.meta.dirname, name), target: "es2022" }).pipe(
    Effect.map((build) => build.version),
  );

it.effect("scenario: a prepared script selects the installed interpreter build", () =>
  Effect.gen(function* () {
    const { host } = yield* lab(1, 0, "script");
    const entry = host.installation.entries.get("/packs/fabrika/sync_tickets");
    expect(entry?.plan?.choice.interpreter.version).toBe(yield* version("InterpreterBuild.ts"));
  }).pipe(Effect.scoped, Effect.provide(services)),
);

it.effect("scenario: the computer records the installed runner build", () =>
  Effect.gen(function* () {
    const file = yield* fileOf;
    yield* Effect.scoped(open(installation(file, () => Effect.void)));
    const loaded = yield* read(yield* disk(file), "os/code");
    expect(loaded[0]?.body).toMatchObject({
      registration: "/bin/runner",
      version: yield* version("RunnerBuild.ts"),
    });
  }).pipe(
    Effect.scoped,
    Effect.provideService(Door, allowed),
    Effect.provideService(SendDoor, isolated),
    Effect.provide(services),
  ),
);

it.effect("scenario: the project records the installed startup build", () =>
  Effect.gen(function* () {
    const project = yield* lab(1);
    yield* project.open;
    const loaded = yield* read(project.ledger, "os/code");
    expect(loaded[0]?.body).toMatchObject({
      registration: "/bin/runner",
      version: yield* version("StartupBuild.ts"),
    });
  }).pipe(Effect.scoped, Effect.provide(services)),
);

const Packed = Schema.fromJsonString(
  Schema.Struct({
    exports: Schema.Struct({
      "./bindings": Schema.Struct({ default: Schema.String }),
      "./inspect": Schema.Struct({ default: Schema.String }),
    }),
  }),
);

// Plant: point `./bindings` at another built file.
it.effect("scenario: the extracted package gives /bindings and /inspect to a plain Node", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const root = path.dirname(import.meta.dirname);
    // Inside the package, so its files find the installed dependencies. A build that runs beside this test proves that
    // its inputs did not change, and it skips a name that starts with a dot.
    const out = yield* fs.makeTempDirectoryScoped({
      directory: path.join(root, "node_modules"),
      prefix: ".production-",
    });
    const run = (command: string, ...args: string[]) =>
      spawner.string(ChildProcess.make(command, args, { cwd: root }));
    const file = path.join(out, "os.tgz");
    // The host is already built: `prepack` would replace it under the other tests.
    yield* run("pnpm", "--config.ignore-scripts=true", "pack", "--out", file);
    yield* run("tar", "-xzf", file, "-C", out);
    const home = path.join(out, "package");
    const { exports } = yield* fs
      .readFileString(path.join(home, "package.json"))
      .pipe(Effect.flatMap(Schema.decodeEffect(Packed)));
    for (const [key, source] of [
      ["./bindings", Bindings],
      ["./inspect", Inspect],
    ] as const) {
      const url = yield* path.toFileUrl(path.join(home, exports[key].default));
      const names = yield* run(
        "node",
        "--input-type=module",
        "-e",
        "console.log(Object.keys(await import(process.argv[1])).sort().join())",
        url.href,
      );
      expect(names.trim()).toBe(Object.keys(source).sort().join());
    }
  }).pipe(Effect.scoped, Effect.provide(services)),
);
