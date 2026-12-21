import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { Digest } from "effect/crypto";

import type { Resolutions } from "./build-inputs.ts";
import { versioned } from "./build.ts";
import { failure } from "./BuildError.ts";

export const derive = Effect.gen(function* () {
  const resolutions: Resolutions = new Map();
  const inputs = new Set<string>();
  const entries: Record<string, string> = {};
  const build = Effect.fnUntraced(function* (entry: string) {
    const {
      program,
      files,
      inputs: retained,
    } = yield* versioned(
      {
        entry: join(import.meta.dirname, entry),
        target: "es2022",
      },
      resolutions,
    );
    for (const file of files) inputs.add(file);
    if (
      !retained.has(join(import.meta.dirname, "InterpreterBuild.ts")) ||
      !retained.has(join(import.meta.dirname, "ScriptRunner.ts")) ||
      files.includes(join(import.meta.dirname, "Installed.ts"))
    )
      return yield* failure("build", new Error("Unexpected installed program dependencies"));
    entries[entry] = retained.get("graph:" + join(import.meta.dirname, entry))!;
    return program.version;
  });
  const interpreter = yield* build("InterpreterBuild.ts");
  const runner = yield* build("RunnerBuild.ts");
  const startup = yield* build("StartupBuild.ts");
  return { entries, versions: { interpreter, runner, startup }, files: [...inputs].sort() };
}).pipe(Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)));
