import { ProjectId } from "@kalfa/identity";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, FileSystem, Schema } from "effect";
import { Digest } from "effect/crypto";

import { assemble } from "./build-pack.ts";
import type { Limits } from "./Project.ts";
import { runner } from "./ScriptRunner.ts";
import { fixture } from "./Tree.test-support.ts";
import { ProgramVersion } from "./version.ts";

export const version = (n: number) => ProgramVersion.make(n.toString(16).padStart(64, "0"));

/** What a host of a project gives `prepare`. A test whose packs have no scripts needs no place of its own. */
export const limits = (
  waits: Parameters<typeof ProcessLedger.restartAfter>[0] = [10],
  at: Omit<Limits["scripts"], "interpreter"> = {
    project: ProjectId.make("p"),
    computer: Process.Place.make("place"),
  },
): Limits => ({
  restart: ProcessLedger.restartAfter(waits),
  scripts: { ...at, interpreter: { version: version(91), implementation: runner } },
});

export const source = (
  name: string,
  label: string,
  calls: unknown[],
  provides: NonNullable<Program.Declaration["provides"]> = [],
) => {
  const spec = {
    args: {},
    inputs: { accept: Schema.Int.annotate({ actions: [] }) },
    outputs: { current: Schema.Int },
    events: {},
    startup: { actions: [] },
    needs: [],
    provides,
  };
  const declaration = Program.make(name, spec);
  const setup = {
    init: () =>
      Effect.sync(() => {
        calls.push(["init", label]);
      }),
    inputs: {
      accept: (value: number) =>
        Effect.gen(function* () {
          const step = yield* Program.Step;
          calls.push([label, value, step.id]);
        }),
    },
    outputs: () =>
      Effect.sync(() => {
        calls.push(["output", label]);
        return { current: 1 };
      }),
  };
  return { spec, setup, declaration, implementation: Program.implement(declaration, setup) };
};

export function native(
  path: string,
  pair: unknown,
  id = version(1),
  runtime: Effect.Effect<unknown> = Effect.succeed(pair),
) {
  let checked = false;
  const load = Effect.suspend(() => {
    if (checked) return runtime;
    checked = true;
    return Effect.succeed(pair);
  });
  return {
    path: path + ".fab.ts",
    version: id,
    load: load.pipe(Effect.map((value) => Object.assign({}, value, { version: id }))),
  };
}

export const script = (path: string, text = "from . use helper") => ({
  path: path + ".fab",
  bytes: new TextEncoder().encode(text),
});

export const build = (files: Parameters<typeof assemble>[1]) =>
  assemble("sample", files).pipe(Effect.provide(Digest.layerWebCrypto));

export const install = Effect.fnUntraced(function* (
  draw: Parameters<typeof fixture>[0],
  files: Parameters<typeof assemble>[1],
) {
  const pack = yield* build(files);
  const project = yield* fixture(draw);
  for (const change of pack.changes) yield* project.change(change);
  const tree = yield* project.browser();
  return { ...project, tree, pack };
});

export const root = "/packs/sample";

export const testDisk = Effect.fnUntraced(function* (name: string, id: number) {
  const disk = yield* FileSystem.FileSystem;
  const path = import.meta.dirname;
  const directory = yield* disk.lstat(path);
  const file = yield* disk.lstat(import.meta.filename);
  const root = new URL("file:///reviewed/sample/");
  const fs = FileSystem.makeNoop({
    lstat: (target) =>
      Effect.succeed(target.endsWith("sample") || target.endsWith("0child") ? directory : file),
    readDirectoryEntries: (dir) =>
      Effect.succeed(
        dir.endsWith("sample")
          ? [
              { type: "File", name: name + ".fab.ts" },
              { type: "Directory", name: "0child" },
              { type: "Directory", name: "dist" },
              { type: "File", name: "helper.ts" },
            ]
          : [{ type: "File", name: name + ".fab" }],
      ),
    readFile: () => Effect.succeed(new TextEncoder().encode("from . use task" + id)),
  });
  return { fs, root };
});
