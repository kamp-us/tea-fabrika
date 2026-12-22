// S1 to S3, the laws of the stack as Alchemy's command sees it before a plan (ticket 4077): it loads in plain Node, names the Worker and Durable Object
// the live app has, and bundles. Alchemy loads `alchemy.run.ts` with Node's own `import()`, which Vitest replaces with its own, aliases included, so the
// laws read what one `node:worker_threads` thread posts: a thread has Node's real loader, and `stack.test-support.ts` is what it runs. There is one stack
// and nothing to draw, so each law is a scenario. The thread's env holds none of the shell's variables, so no Cloudflare credential reaches it.
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";

import { NodeServices } from "@effect/platform-node";
import { expect, layer } from "@effect/vitest";
import { Context, Effect, FileSystem, Layer, Schema } from "effect";

import type { Loaded } from "./stack.test-support.ts";

/** The live app's names: the Worker's, and the Ledger object's, which is its binding and its class. A new one leaves the live records behind. */
const WORKER = "fabrikalfa";
const OBJECT = "FabrikalfaLedger";

/** Alchemy's own loader hook, which its command installs first. The package exports only its neighbor. */
const REGISTER = new URL(
  "./register-oxc.js",
  pathToFileURL(createRequire(import.meta.url).resolve("alchemy/bin/alchemy.js")),
).href;

// Never called: the thread starts by URL and loads the stack itself, so these are what tells Vitest that a change to either file, or to any file they load,
// must run these laws.
void [() => import("../alchemy.run.ts"), () => import("./stack.test-support.ts")];

/** The thread ended without its message. It is a fault of the set-up, so the laws die with it. */
class ThreadFailed extends Schema.TaggedError<ThreadFailed>()("ThreadFailed", {
  cause: Schema.Defect(),
}) {}

/** What the thread posted, for every law here: it runs once. */
class Seen extends Context.Service<Seen, Loaded>()("@kampus/fabrikalfa/stack.test/Seen") {}

const seen = Layer.effect(
  Seen,
  Effect.gen(function* () {
    const home = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();

    return yield* Effect.callback<Loaded, ThreadFailed>((resume) => {
      const thread = new Worker(
        fileURLToPath(new URL("./stack.test-support.ts", import.meta.url)),
        {
          execArgv: ["--import", REGISTER],
          env: {
            ALCHEMY_HOME: home,
            DO_NOT_TRACK: "1",
            FABRIKALFA_COMMIT: "0123456789abcdef0123456789abcdef01234567",
            HOME: home,
          },
        },
      );

      thread.once("message", (message: Loaded) => resume(Effect.succeed(message)));
      thread.once("error", (cause) => resume(Effect.fail(new ThreadFailed({ cause }))));
      thread.once("exit", (code) =>
        resume(Effect.fail(new ThreadFailed({ cause: `the thread exited with ${code}` }))),
      );

      return Effect.promise(() => thread.terminate());
    });
  }),
).pipe(Layer.provide(NodeServices.layer), Layer.orDie);

layer(seen, { timeout: 60_000 })("the stack in plain Node", (it) => {
  it.effect(
    "S1 scenario: the real alchemy.run.ts loads in Node's own loader the way Alchemy's command loads it, and is the stack fabrikalfa",
    () =>
      Effect.gen(function* () {
        const { stackName, failure } = yield* Seen;

        expect(stackName, failure).toBe("fabrikalfa");
      }),
  );

  it.effect(
    "S2 scenario: the evaluated stack has one Worker, which has the live app's name, and every Durable Object it binds has the live object's binding name and class name, and is one of its exports",
    () =>
      Effect.gen(function* () {
        const { workers = [], failure } = yield* Seen;

        expect(
          workers.map(({ name }) => name),
          failure,
        ).toEqual([WORKER]);

        for (const { objects, exports } of workers) {
          expect(new Set(objects.map(({ name }) => name))).toEqual(new Set([OBJECT]));
          expect(new Set(objects.map(({ className }) => className))).toEqual(new Set([OBJECT]));
          expect(exports).toContain(OBJECT);
        }
      }),
  );

  it.effect(
    "S3 scenario: Alchemy's bundler builds that Worker, and its entry file exports the Ledger object's class and the default handler",
    () =>
      Effect.gen(function* () {
        const { workers = [], failure } = yield* Seen;

        expect(
          workers.map(({ bundled }) => bundled?.toSorted()),
          failure,
        ).toEqual([[OBJECT, "default"].toSorted()]);
      }),
  );
});
