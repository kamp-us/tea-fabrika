// The laws of the real stack: `alchemy.run.ts`'s default export, deployed by Alchemy's local dev into workerd, carries the commit from the
// deploying shell's `FABRIKALFA_COMMIT` to `GET /health`, and refuses to start with a missing or malformed one. They test what ships: the stack,
// Alchemy's bundle of `src/worker.ts` and Alchemy's binding of the Init `Config` read, end to end. No stand-in could replace them. A local
// deploy keeps its state in its own home and reaches no Cloudflare account, though a real deploy keeps state in the account's store.
//
// They are integration laws: each deploy starts workerd and binds a port on 127.0.0.1, so they run in CI and in a cloud session, never on the
// laptop. One commit is drawn per run: each draw is a workerd start. The set-up follows `kalfa/transport/src/cloudflare/Platform.integration.test.ts`.
import { NodeServices } from "@effect/platform-node";
import { expect, layer } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  Array as Arr,
  Cause,
  Config,
  ConfigProvider,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Option,
  Path,
  Schema,
} from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";

import { Health } from "./Health.ts";

/** A fixed seed makes a red run repeat. No law here shrinks a failing draw: each shrink would be one more workerd start. */
const SEED = 2666;

const HEX = "0123456789abcdef";

const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum }))).pipe(
    Arbitrary.map((n) => n + 0),
  );

const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(Arbitrary.map((index) => Arr.getUnsafe(choices, index)));

/** (a) A commit as `git rev-parse HEAD` prints it: 40 lowercase hex characters. */
const commit = Arbitrary.array(pick(HEX.split("")), { minLength: 40, maxLength: 40 }).pipe(
  Arbitrary.map((chars) => chars.join("")),
);

/** (c) 40 characters with one outside `[0-9a-f]`. */
const wrongCharacter = Arbitrary.all({
  core: commit,
  at: between(0, 39),
  bad: pick("ABCDEFghijklmnopqrstuvwxyz-_./:+ #%".split("")),
}).pipe(Arbitrary.map(({ core, at, bad }) => `${core.slice(0, at)}${bad}${core.slice(at + 1)}`));

/** A module that would not load. It is a fault of the set-up, so the test dies with it. */
class LoadFailed extends Schema.TaggedError<LoadFailed, { readonly brand: unique symbol }>()(
  "LoadFailed",
  {
    cause: Schema.Defect(),
  },
) {}

/** A module loaded now, after the environment is set. */
const load = <A>(module: () => Promise<A>) =>
  Effect.orDie(Effect.tryPromise({ try: module, catch: (cause) => new LoadFailed({ cause }) }));

/** Sets each named variable (or unsets it, for `undefined`) for the scope, and puts back what was there when the scope closes. */
const withEnv = (vars: Record<string, string | undefined>) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const saved = Object.fromEntries(
        Object.keys(vars).map((key) => [key, process.env[key]] as const),
      );

      for (const [key, value] of Object.entries(vars)) {
        if (value === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = value;
        }
      }

      return saved;
    }),
    (saved) =>
      Effect.sync(() => {
        for (const [key, value] of Object.entries(saved)) {
          if (value === undefined) {
            delete process.env[key];
          } else {
            process.env[key] = value;
          }
        }
      }),
  );

/**
 * The real stack, deployed by Alchemy's local dev with `FABRIKALFA_COMMIT` set to `value` (unset for `undefined`), in a fresh home of its own.
 * Its Exit is the deploy's: the stack's outputs, or why it failed. The Worker it starts is stopped when the scope closes.
 */
const deployLocal = Effect.fnUntraced(function* (value: string | undefined) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fs.makeTempDirectoryScoped({ prefix: "fabrikalfa-" });

  // Alchemy reads these itself, and the Worker's Init reads the commit, so this one place writes them.
  // A harness guard, not a law: the Cloudflare variables are unset, so a broken stack that picks the account's state store, as L1's plant
  // does, cannot reach the account from a session whose shell has them. No assertion checks it.
  yield* withEnv({
    ALCHEMY_HOME: path.join(home, "alchemy"),
    CLOUDFLARE_ACCOUNT_ID: undefined,
    CLOUDFLARE_API_TOKEN: undefined,
    DO_NOT_TRACK: "1",
    FABRIKALFA_COMMIT: value,
  });

  const { deploy } = yield* load(() => import("alchemy/Deploy"));
  const { localState } = yield* load(() => import("alchemy/State/LocalState"));
  const { AlchemyContext } = yield* load(() => import("alchemy/AlchemyContext"));
  const { ArtifactStore, createArtifactStore } = yield* load(() => import("alchemy/Artifacts"));
  const Interaction = yield* load(() => import("alchemy/Interaction"));
  const { AuthProvidersLive } = yield* load(() => import("alchemy/Auth/Registry"));
  const { default: stack } = yield* load(() => import("../alchemy.run.ts"));

  const deployed = yield* deploy({
    stack,
    stage: "local",
    dev: true,
    scope: yield* Effect.scope,
  }).pipe(
    // Only for the type: `deploy`'s type asks for a State, but the stack's own state layer wins at run time (alchemy/src/Stack.ts, `make`).
    Effect.provide(
      localState().pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            Layer.succeed(AlchemyContext, {
              dotAlchemy: path.join(home, ".alchemy"),
              dev: true,
              adopt: false,
            }),
            Layer.succeed(ArtifactStore, createArtifactStore()),
            Interaction.layerNonInteractive(),
            AuthProvidersLive,
            // Read the environment as it is now, as Alchemy's CLI does when it starts (alchemy/src/Cli/main.ts). Effect's default provider copies
            // `process.env` once per process, so a second deploy here would see the first one's commit.
            ConfigProvider.layer(ConfigProvider.fromEnv()),
          ),
        ),
      ),
    ),
    Effect.exit,
  );

  return { deployed, dotAlchemy: path.join(home, ".alchemy") };
});

const decodeHealth = Schema.decodeUnknownEffect(Schema.fromJsonString(Health));

layer(Layer.mergeAll(NodeServices.layer, FetchHttpClient.layer), {
  excludeTestServices: true,
  timeout: "120 seconds",
})("the real stack in workerd", (it) => {
  // Plants: `src/worker.ts` hands `serve` a literal commit instead of the Config read. L1: `alchemy.run.ts` keeps `Cloudflare.state()`
  // for every run, dropping its dev pick of local state.
  it.effect.prop(
    "H6, L1: deployed locally with FABRIKALFA_COMMIT set to a commit, the Worker answers GET <url>/health with that commit, and the deploy kept its state in the test home",
    { drawn: commit },
    ({ drawn }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { deployed, dotAlchemy } = yield* deployLocal(drawn);

        if (Exit.isFailure(deployed)) {
          return yield* Effect.die(new Error(`the deploy failed: ${Cause.pretty(deployed.cause)}`));
        }

        const response = yield* HttpClient.get(`${deployed.value.url}/health`);
        const health = yield* Effect.orDie(Effect.flatMap(response.text, decodeHealth));

        expect(response.status).toBe(200);
        expect(health).toEqual({ status: "up", commit: drawn });
        expect(yield* fs.exists(path.join(dotAlchemy, "state"))).toBe(true);
      }).pipe(Effect.scoped),
    { arbitrary: { runs: runsFor({ fast: 1, full: 1 }), seed: SEED, maxShrinks: 0 } },
  );

  // Plants: the Config read gets `Config.withDefault("unknown")`; or it reads `Config.String` without the schema.
  it.effect.prop(
    "H7: deployed locally with FABRIKALFA_COMMIT unset, or set to 40 characters with one outside [0-9a-f], the deploy fails with a ConfigError and bundles, records and starts no Worker",
    { wrong: wrongCharacter },
    ({ wrong }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        for (const value of [undefined, wrong]) {
          const { deployed, dotAlchemy } = yield* deployLocal(value);
          const seen = `FABRIKALFA_COMMIT=${String(value)}`;

          expect(Exit.isFailure(deployed), seen).toBe(true);

          if (Exit.isFailure(deployed)) {
            const error = Cause.findErrorOption(deployed.cause);

            expect(Option.isSome(error) && error.value instanceof Config.ConfigError, seen).toBe(
              true,
            );
          }

          for (const kept of ["bundles", "state"]) {
            expect(yield* fs.exists(path.join(dotAlchemy, kept)), `${seen}: ${kept}`).toBe(false);
          }
        }
      }).pipe(Effect.scoped),
    { arbitrary: { runs: runsFor({ fast: 1, full: 1 }), seed: SEED, maxShrinks: 0 } },
  );
});
