// Runs once in main Vitest, before the integration laws. Compiling the pack takes half a minute of the whole machine, and seven test files
// need it, so they load this one result: no law's time limit holds a compile that other files do too (ticket 4359).
import { createRequire } from "node:module";

import { NodeServices } from "@effect/platform-node";
import type { CompiledPack } from "@kalfa/os/build";
import { Effect, Layer } from "effect";
import { Digest } from "effect/crypto";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    readonly pack: CompiledPack;
  }
}

// By Node, not by Vite, as the laws load it.
const { compilePacks }: typeof import("./Packs.ts") = createRequire(import.meta.url)("./Packs.ts");

export const setup = async ({ provide }: Pick<TestProject, "provide">) =>
  provide(
    "pack",
    await Effect.runPromise(
      compilePacks("es2022").pipe(
        Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
      ),
    ),
  );
