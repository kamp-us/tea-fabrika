// The thread `stack.test.ts` starts (ticket 4077): it loads the real `alchemy.run.ts` as Alchemy's command does, with Node's own loader and Alchemy's
// Oxc hook, then evaluates it with Alchemy's `evalStack` and bundles its Workers with Alchemy's bundler. It posts one plain message, `Loaded`. It never
// plans or deploys, and the stack's dev run keeps local state, so it reads no credential and reaches no network.
import { fileURLToPath } from "node:url";
import { parentPort } from "node:worker_threads";

import {
  workerBundleOptions,
  WorkerBundle,
} from "@alchemy.run/cloudflare/Workers/Sources/Rolldown";
import { NodeServices } from "@effect/platform-node";
import { importStack } from "alchemy/Alchemist";
import { ArtifactStore, createArtifactStore } from "alchemy/Artifacts";
import { AuthProvidersLive } from "alchemy/Auth/Registry";
import { evalStack } from "alchemy/EvalStack";
import { layerNonInteractive } from "alchemy/Interaction";
import { inMemoryState } from "alchemy/State/InMemoryState";
import { Cause, Effect, Layer } from "effect";

/** One Worker of the evaluated stack: its name, what binds a Durable Object in its env, what it exports, and what its built entry file exports. */
export interface LoadedWorker {
  readonly name: string;
  readonly objects: ReadonlyArray<{ readonly name: string; readonly className: string }>;
  readonly exports: ReadonlyArray<string>;
  bundled?: ReadonlyArray<string>;
}

/** How far the stack got: each part is there once its step is done, and `failure` is the text of what stopped it. */
export interface Loaded {
  stackName?: string;
  workers?: ReadonlyArray<LoadedWorker>;
  failure?: string;
}

/** The names of a built entry file's closing `export { ... }`. */
const exportsOf = (content: string | Uint8Array): ReadonlyArray<string> => {
  const text = typeof content === "string" ? content : new TextDecoder().decode(content);
  const list =
    /export\s*\{([^{}]*)\};?\s*(?:\/\/# sourceMappingURL=\S*\s*)?$/.exec(text)?.[1] ?? "";

  return list.split(",").flatMap((each) => {
    const name = each
      .trim()
      .split(/\s+as\s+/)
      .at(-1);

    return name ? [name] : [];
  });
};

const loaded: Loaded = {};

const program = Effect.gen(function* () {
  const stack = yield* importStack(fileURLToPath(new URL("../alchemy.run.ts", import.meta.url)));

  loaded.stackName = stack.stackName;

  yield* evalStack(
    stack,
    (spec) =>
      Effect.gen(function* () {
        const found = Object.entries(spec.resources)
          .filter(([, resource]) => resource.Type === "Cloudflare.Worker")
          .map(([id, { Props: props }]) => {
            const worker: LoadedWorker = {
              name: props.name,
              objects: (spec.bindings[id] ?? [])
                .flatMap(({ data }) => data.bindings)
                .filter(({ type }) => type === "durable_object_namespace")
                .map(({ name, className }) => ({ name, className })),
              exports: Object.keys(props.exports),
            };

            return { id, props, worker };
          });

        loaded.workers = found.map(({ worker }) => worker);

        const bundler = yield* WorkerBundle;

        for (const { id, props, worker } of found) {
          const built = yield* bundler.build(
            workerBundleOptions({
              id,
              props,
              compatibility: { date: props.compatibility.date, flags: ["nodejs_compat"] },
              stack: { name: spec.name, stage: spec.stage },
            }),
          );

          worker.bundled = exportsOf(built.files[0].content);
        }
      }),
    { stage: "prod", dev: true },
  );
}).pipe(
  // `evalStack` gives the stack its own store and artifacts, but its type still asks for both.
  Effect.provide(
    Layer.mergeAll(
      AuthProvidersLive,
      layerNonInteractive(),
      inMemoryState(),
      Layer.sync(ArtifactStore, createArtifactStore),
    ).pipe(Layer.provideMerge(NodeServices.layer)),
  ),
  Effect.scoped,
  Effect.catchCause((cause) =>
    Effect.sync(() => {
      loaded.failure = Cause.pretty(cause);
    }),
  ),
);

await Effect.runPromise(program);
parentPort?.postMessage(loaded);
