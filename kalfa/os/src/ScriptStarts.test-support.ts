import { Program } from "@kalfa/program";
import { Effect, Schema } from "effect";

import { type Fabsh, Script, Tree } from "./index.ts";
import { native, root, script } from "./Pack.test-support.ts";
import { fixture } from "./Tree.test-support.ts";
import { Digest } from "effect/crypto";
import { assemble } from "./build-pack.ts";

export const startsPack = Effect.fnUntraced(function* (
  draw: Parameters<typeof fixture>[0],
  runtime = { prepare:Script.prepare, assemble, Program },
) {
  const count = 2 + draw.word % 5;
  const calls: string[] = [];
  const declaration = runtime.Program.make("worker", {
    args: {},
    inputs: { retry: Schema.Struct({}).annotate({ actions: [] }) },
    events: { failed: Schema.Struct({}), fresh: Schema.Struct({}) },
    outputs: {}, startup: { actions: [] }, needs: [],
  });
  const implementation = runtime.Program.implement(declaration, {
    inputs: { retry: () => Effect.sync(() => { calls.push("retry"); }) },
  });
  const task = (limit?: number, refill = false) => [
    "from /packs/sample/private use worker",
    "worker as left",
    ...(refill ? ["worker as right", "@right: failed -> failed", "@right: fresh -> fresh"] : []),
    "@left: fresh -> fresh",
    "@left: failed -> " + (limit ? "@left.retry max " + limit + (refill ? " per @right: fresh" : "") + " then -> failed" : "failed"),
  ].join("\n");
  const names = "once, task, repeat, unlimited, plain";
  const pack = yield* runtime.assemble("sample", [
    native("private/worker", { declaration, implementation }),
    script("once", task(1)),
    script("task", task(count)),
    script("repeat", "from . use task\ntask as a\ntask as b\n@a: failed -> failed\n@a: fresh -> fresh\n@b: failed -> failed\n@b: fresh -> fresh"),
    script("unlimited", task(count, true)),
    script("plain", task()),
    script("catalog", "from . use " + names),
  ]).pipe(Effect.provide(Digest.layerWebCrypto));
  const view = yield* fixture(draw);
  for (const change of pack.changes) yield* view.change(change);
  const plan = yield* runtime.prepare(pack, root, "catalog").pipe(Effect.provideService(Tree, yield* view.browser()));
  const options: Fabsh = {
    packs: new Map([["sample", pack]]),
    script: ({name}) => Effect.succeed(plan.imports.get(root + "/" + name)!.declaration),
  };
  return { plan, pack, options, count, calls, use: "from /packs/sample use " + names };
});
