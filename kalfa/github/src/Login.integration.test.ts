// W1, W2 and W8 on real workerd: the App and installation logins (ticket 2661) run in a Worker with no Node compatibility, through
// Alchemy's local dev, over the fake GitHub, with a throwaway key the test makes and sends in. It is an integration law: it starts
// workerd and binds a port on 127.0.0.1, so it runs in main's full run and never on the laptop. L1 to L8 (Login.test.ts) are its
// stand-in in Node; what only this shows is that auth-app's WebCrypto build is the one bundled, and that it loads and signs in
// workerd. W8 (ticket 2889) runs the live Layer over `GitHubTest.httpClient`, whose JWT check must run on WebCrypto there; N1 to N8
// (TestHttpClient.test.ts) are its stand-in in Node. Each run draws one key and one narrowing: workerd starts once, and the Node
// laws carry the classes.
import { generateKeyPairSync } from "node:crypto";
import { createServer } from "node:net";

import { NodeServices } from "@effect/platform-node";
import { expect, layer } from "@effect/vitest";
import { Context, Effect, FileSystem, Layer, Path, Predicate, Schedule, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import { SEED } from "./GitHub.test-support.ts";
import { Answer, type Ask, WORKER_TOKEN } from "./login-wire.test-support.ts";
import { drawn, narrowings, readJwt } from "./Login.test-support.ts";

/** A module that would not load. It is a fault of the set-up, so the layer dies with it. */
class LoadFailed extends Schema.TaggedError<LoadFailed, { readonly brand: unique symbol }>()(
  "LoadFailed",
  {
    cause: Schema.Defect(),
  },
) {}

/** A module loaded now, after the environment is set. */
const load = <A>(module: () => Promise<A>) =>
  Effect.orDie(Effect.tryPromise({ try: module, catch: (cause) => new LoadFailed({ cause }) }));

/** A port no one holds now, on 127.0.0.1. */
const freePort: Effect.Effect<number> = Effect.callback<number>((resume) => {
  const server = createServer();

  server.listen({ port: 0, host: "127.0.0.1", exclusive: true }, () => {
    const address = server.address();
    const port = Predicate.hasProperty(address, "port") ? Number(address.port) : 0;

    server.close(() => resume(Effect.succeed(port)));
  });
});

class Deployed extends Context.Service<Deployed, { readonly port: number }>()(
  "@kalfa/github/Login.integration.test/Deployed",
) {}

/** The login Worker, built and run by Alchemy's local dev on a port of its own; released with the scope. */
const deployed = Layer.effect(
  Deployed,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const home = yield* fs.makeTempDirectoryScoped({ prefix: "login-" });
    const port = yield* freePort;

    // Alchemy reads these two variables itself, so this file is the one place that writes them.
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const saved = [process.env.ALCHEMY_HOME, process.env.DO_NOT_TRACK] as const;

        process.env.ALCHEMY_HOME = path.join(home, "alchemy");
        process.env.DO_NOT_TRACK = "1";

        return saved;
      }),
      (saved) =>
        Effect.sync(() => {
          for (const [key, value] of [
            ["ALCHEMY_HOME", saved[0]],
            ["DO_NOT_TRACK", saved[1]],
          ] as const) {
            if (value === undefined) {
              delete process.env[key];
            } else {
              process.env[key] = value;
            }
          }
        }),
    );

    const Cloudflare = yield* load(() => import("@alchemy.run/cloudflare"));
    const Alchemy = yield* load(() => import("alchemy"));
    const { deploy } = yield* load(() => import("alchemy/Deploy"));
    const { localState } = yield* load(() => import("alchemy/State/LocalState"));
    const { AlchemyContext } = yield* load(() => import("alchemy/AlchemyContext"));
    const { ArtifactStore, createArtifactStore } = yield* load(() => import("alchemy/Artifacts"));
    const Interaction = yield* load(() => import("alchemy/Interaction"));
    const { AuthProvidersLive } = yield* load(() => import("alchemy/Auth/Registry"));
    // A plain module Worker, bundled by Alchemy, with Node compatibility off. workerd turns both of its modes on by default from
    // 2026-08-04, so both are turned off by name: with only the first, `process`, `Buffer` and `node:crypto` are still there.
    const stack = Alchemy.Stack(
      "github-login",
      { providers: Cloudflare.providers(), state: Alchemy.localState() },
      Cloudflare.Worker("GitHubLoginHost", {
        main: path.join(import.meta.dirname, "login-worker.test-support.ts"),
        dev: { host: "127.0.0.1", port, strictPort: true },
        compatibility: { date: "2026-10-12", flags: ["no_nodejs_compat", "no_nodejs_compat_v2"] },
      }).pipe(Effect.asVoid),
    );

    yield* deploy({ stack, stage: "local", dev: true, scope: yield* Effect.scope }).pipe(
      Effect.asVoid,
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
            ),
          ),
        ),
      ),
    );

    // Any answer to a GET says the Worker is up.
    yield* HttpClient.get(`http://127.0.0.1:${port}/ready`).pipe(
      Effect.retry({ times: 100, schedule: Schedule.spaced("100 millis") }),
    );

    return { port };
  }).pipe(Effect.provide([NodeServices.layer, FetchHttpClient.layer])),
);

/** Asks the Worker to log in, at `/login` over the fake or at `/live` over the live Layer and the stand-in, and reads its answer. */
const asked = (ask: typeof Ask.Type, where: "login" | "live" = "login") =>
  Effect.gen(function* () {
    const { port } = yield* Deployed;
    const response = yield* HttpClientRequest.post(`http://127.0.0.1:${port}/${where}`).pipe(
      HttpClientRequest.bodyJsonUnsafe(ask),
      HttpClient.execute,
    );
    const text = yield* response.text;

    expect(response.status, text).toBe(200);

    return yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Answer))(text);
  }).pipe(Effect.provide(FetchHttpClient.layer), Effect.orDie);

/** A throwaway RSA key pair, made now: the private half as PEM text in the format asked, the public half to check with. */
const freshPair = (format: "pkcs8" | "pkcs1") =>
  generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: format, format: "pem" },
  });

layer(deployed, { excludeTestServices: true, timeout: "120 seconds" })(
  "W1, W2 and W8 on real workerd",
  (it) => {
    // W1. Plant: import `node:crypto` in `internal/login.ts` (the Worker fails to load without Node compatibility, and it goes red).
    it.effect.prop(
      "W1: in workerd an App login and a narrowed installation login sign with a PKCS#8 key the test sent in: the JWT verifies in Node, the login route carried the fake's token, and the token ask carried the narrowing",
      { draw: drawn },
      ({ draw }) =>
        Effect.gen(function* () {
          const pair = freshPair("pkcs8");
          // The last mix: both parts when the draw has repositories, else the permissions alone.
          const last = narrowings(draw).at(-1);
          const narrowing = {
            ...(last?.repositories === undefined ? {} : { repositories: last.repositories }),
            ...(last?.permissions === undefined ? {} : { permissions: last.permissions }),
          };
          const isJwt = (token: string | undefined) => {
            const jwt = token === undefined ? undefined : readJwt(token, pair.publicKey);

            return (
              jwt?.verified === true &&
              jwt.claims.iss === draw.appId &&
              jwt.claims.exp === jwt.claims.iat + 600
            );
          };

          const asApp = yield* asked({
            kind: "app",
            appId: draw.appId,
            installationId: 1,
            key: pair.privateKey,
          });

          expect(asApp.failure, "the App logs in").toBeUndefined();
          expect(asApp.seen.map((each) => each.route)).toEqual([
            "GET /app",
            "GET /repos/{owner}/{repo}",
          ]);
          expect(
            asApp.seen.map((each) => isJwt(each.token)),
            "each goes with a JWT that verifies",
          ).toEqual([true, true]);

          const asInstallation = yield* asked({
            kind: "installation",
            appId: draw.appId,
            installationId: draw.installationId,
            key: pair.privateKey,
            ...narrowing,
          });

          const [ask, call] = asInstallation.seen;

          expect(asInstallation.failure, "the installation logs in").toBeUndefined();
          expect(asInstallation.seen, "the ask, then the call").toHaveLength(2);
          expect(ask?.path).toBe(`/app/installations/${draw.installationId}/access_tokens`);
          expect(isJwt(ask?.token), "the ask goes with a JWT that verifies").toBe(true);
          expect(ask?.body, "the ask carries the narrowing").toStrictEqual({
            ...(last?.repositories === undefined ? {} : { repositories: [...last.repositories] }),
            ...(last?.permissions === undefined ? {} : { permissions: { ...last.permissions } }),
          });
          expect(call?.token, "the call goes with the fake's token").toBe(WORKER_TOKEN);
        }),
      { arbitrary: { seed: SEED, runs: 1 } },
    );

    // W2. Plant: read a key failure as success with no token (the Worker answers that the login was made, and it goes red).
    it.effect.prop(
      "W2: in workerd a PKCS#1 key stops each login with LoginFailed { cause: KeyRefused } whose message names PKCS#8, and the fake is sent nothing",
      { draw: drawn },
      ({ draw }) =>
        Effect.gen(function* () {
          const key = freshPair("pkcs1").privateKey;

          for (const kind of ["app", "installation"] as const) {
            const answer = yield* asked({
              kind,
              appId: draw.appId,
              installationId: draw.installationId,
              key,
            });

            expect(answer.seen, `${kind}: nothing sent`).toEqual([]);
            expect(answer.failure?.reason, kind).toBe("LoginFailed");
            expect(answer.failure?.login, kind).toBe(kind);
            expect(answer.failure?.cause, kind).toBe("KeyRefused");
            expect(answer.failure?.message, `${kind}: names PKCS#8`).toContain("PKCS#8");
          }
        }),
      { arbitrary: { seed: SEED, runs: 1 } },
    );

    // W8. Plant: verify with `node:crypto` in `TestGitHub.ts` (the Worker fails to load without Node compatibility, and it goes red).
    it.effect.prop(
      "W8: in workerd the live Layer over GitHubTest.httpClient with app logs in as an installation with a PKCS#8 key the test sent, each JWT checked on WebCrypto, and a key of another App fails the login with LoginFailed { cause: ClientError 401 }",
      { draw: drawn },
      ({ draw }) =>
        Effect.gen(function* () {
          const pair = freshPair("pkcs8");
          const ask = {
            kind: "installation" as const,
            appId: draw.appId,
            installationId: draw.installationId,
            key: pair.privateKey,
            publicKey: pair.publicKey,
          };

          const good = yield* asked(ask, "live");

          expect(good.failure, "the installation logs in").toBeUndefined();
          expect(good.seen.map((each) => each.path)).toEqual([
            `/app/installations/${draw.installationId}/access_tokens`,
            "/repos/o/r",
          ]);
          expect(good.seen[1]?.token, "the call goes with the fake's token").toBe(WORKER_TOKEN);

          const other = yield* asked({ ...ask, publicKey: freshPair("pkcs8").publicKey }, "live");

          expect(other.failure, "a key of another App").toEqual({
            operation: "POST /app/installations/{installation_id}/access_tokens",
            reason: "LoginFailed",
            login: "installation",
            cause: "ClientError",
            status: 401,
          });
          expect(other.seen, "the refused ask is logged").toHaveLength(1);
        }),
      { arbitrary: { seed: SEED, runs: 1 } },
    );
  },
);
