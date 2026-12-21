import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Door } from "@kalfa/kernel";
import { buildProgram } from "@kalfa/os/build";
import { Effect } from "effect";

import { services } from "./build.test-support.ts";
import { SendDoor } from "./index.ts";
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
