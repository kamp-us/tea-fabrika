import { expectTypeOf, it } from "@effect/vitest";
// T19, the live Layer's type: what `GitHubLive.layer` takes and gives, what the settings' values are, and what a login holds. It is
// checked by the compiler (`tsc`, and the root `typecheck`), not by a test run: each `@ts-expect-error` below is a mistake the plan
// names, and it must stay a compile error. The helper holds the law's lines, and its `it` only names it.
import * as Secrets from "@kalfa/secrets";
import { Context, Effect, Layer, Redacted, Schema } from "effect";
import { FetchHttpClient, type HttpClient } from "effect/http";
import { AppKey, EdKey, MayAppSign, type Refused } from "./App.test-support.ts";
import * as GitHub from "./GitHub.ts";
import * as GitHubLive from "./GitHubLive.ts";
import * as GitHubSettings from "./Settings.ts";

// T19. Plant: type `apiUrl` as `string`, and the plain-text line compiles; give the Layer `GitHubError` as its error, and the `never` line
// fails; type `Token.token` as `string`, and its plain-text line compiles; leave the HTTP client out of the Layer's needs, and the
// needs line fails; type `redirects` as `number`, and the values line fails.
const liveTypes = () => {
  const apiUrl = Schema.decodeUnknownSync(GitHubSettings.ApiUrl)("https://api.github.com");
  const pollInterval = Schema.decodeUnknownSync(GitHubSettings.PollInterval)("30 seconds");
  const redirects = Schema.decodeUnknownSync(GitHubSettings.Redirects)(20);

  const settings = { apiUrl, pollInterval, redirects };
  const login = new GitHub.Login.Token({ token: Redacted.make("ghp_x") });

  const layer = GitHubLive.layer({ login, settings });

  expectTypeOf(layer).toEqualTypeOf<Layer.Layer<GitHub.GitHub, never, HttpClient.HttpClient>>();

  // A setting's value is a text that passed the check, so a plain text does not reach the Layer.
  // @ts-expect-error a plain text is no address the setting checked
  const plainAddress = GitHubLive.layer({ login, settings: { ...settings, apiUrl: "https://api.github.com" } });
  // @ts-expect-error nor is a plain text a length of time
  const plainLength = GitHubLive.layer({ login, settings: { ...settings, pollInterval: "30 seconds" } });
  // @ts-expect-error nor is a plain number a limit the setting checked
  const plainLimit = GitHubLive.layer({ login, settings: { ...settings, redirects: 20 } });

  // A token is held as a `Redacted`, so a plain text is no login.
  // @ts-expect-error a plain text is no Redacted
  const plainToken = new GitHub.Login.Token({ token: "ghp_x" });

  expectTypeOf([plainAddress, plainLength, plainLimit, plainToken]).toBeArray();
  expectTypeOf(login.token).toEqualTypeOf<Redacted.Redacted<string>>();
  expectTypeOf(login).toExtend<GitHub.Login.Login>();

  expectTypeOf<GitHubSettings.Values>().toEqualTypeOf<{
    readonly apiUrl: typeof GitHubSettings.ApiUrl.Type;
    readonly pollInterval: typeof GitHubSettings.PollInterval.Type;
    readonly redirects: typeof GitHubSettings.Redirects.Type;
  }>();
};

it("T19 type: GitHubLive.layer is a Layer of GitHub that needs an HTTP client and fails with nothing, it takes only values the settings checked, and a login holds a Redacted token", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(liveTypes).toBeFunction();
});

/** An app's Permissions, as the proof key a guard asks for in place of the key's own. */
class Permissions extends Context.Service<Permissions, { readonly allowed: boolean }>()(
  "@kalfa/github/test/Permissions",
) {}

/** The proof key of a generated key's rotation, which no App login reads. */
class MayRotate extends Context.Service<MayRotate, Secrets.Proof>()("@kalfa/github/test/MayRotate") {}

/** A generated RSA key, as `SigningKey.make` declares one. */
const generatedKey = Secrets.SigningKey.make("github/generated-key", {
  algorithm: Secrets.Signature.rsaPkcs1v15Sha256,
  sign: MayAppSign,
  rotate: MayRotate,
  place: "memory",
});

/** `Secrets` with no stores and no declarations: every need of an App login's Layer but the proof key. */
const secretsAlone = Secrets.Secrets.layer({
  stores: [],
  declared: [],
  settings: { routes: Schema.decodeUnknownSync(Secrets.SecretsSettings.routes.schema)([]) },
});

// T23, the types of the App login (ticket 1953). A3 is the run-time guard for a cast past these lines. Plant: type `App`'s key as
// `SigningKey.Any<Signature.Algorithm, any, any>`, and the Ed25519 line compiles; drop `Login.Needs` from the Layer's needs, and the
// proof-key line fails; give a `Token` login `GitHubError` as its failure, and T19's `never` line fails.
const appTypes = () => {
  const settings = {
    apiUrl: Schema.decodeUnknownSync(GitHubSettings.ApiUrl)("https://api.github.com"),
    pollInterval: Schema.decodeUnknownSync(GitHubSettings.PollInterval)("30 seconds"),
    redirects: Schema.decodeUnknownSync(GitHubSettings.Redirects)(20),
  };

  // A given key: its proof key is the Layer's need, beside Secrets and the HTTP client.
  const given = new GitHub.Login.App({ appId: "5640348", key: AppKey });

  expectTypeOf(GitHubLive.layer({ login: given, settings })).toEqualTypeOf<
    Layer.Layer<GitHub.GitHub, GitHub.GitHubError, HttpClient.HttpClient | Secrets.Secrets.Secrets | MayAppSign>
  >();

  // A key behind an app's guard: the guard's needs are the Layer's, and its refusal is no failure of the Layer's own.
  const guarded: Secrets.SigningKey.Any<Secrets.Signature.RsaPkcs1v15, Permissions, Refused> = {
    ...AppKey,
    sign: () => Effect.die("a type law does not run"),
  };

  const behindGuard = new GitHub.Login.App({ appId: "5640348", key: guarded });

  expectTypeOf(GitHubLive.layer({ login: behindGuard, settings })).toEqualTypeOf<
    Layer.Layer<GitHub.GitHub, GitHub.GitHubError, HttpClient.HttpClient | Secrets.Secrets.Secrets | Permissions>
  >();

  // A plain token keeps T19's type: nothing is checked at build, so it fails with nothing.
  const token = new GitHub.Login.Token({ token: Redacted.make("ghp_x") });

  expectTypeOf(GitHubLive.layer({ login: token, settings })).toEqualTypeOf<
    Layer.Layer<GitHub.GitHub, never, HttpClient.HttpClient>
  >();

  // appLogin keeps the key's own errors and needs.
  expectTypeOf(GitHub.Login.appLogin(AppKey, "5640348")).toEqualTypeOf<
    Effect.Effect<
      Redacted.Redacted<string>,
      Secrets.SecretMissing | Secrets.SecretsUnavailable,
      MayAppSign | Secrets.Secrets.Secrets
    >
  >();
  expectTypeOf(GitHub.Login.appLogin(guarded, "5640348")).toEqualTypeOf<
    Effect.Effect<
      Redacted.Redacted<string>,
      Secrets.SecretMissing | Secrets.SecretsUnavailable | Refused,
      Permissions | Secrets.Secrets.Secrets
    >
  >();

  // The ways a key can be typed, each its own line.
  // @ts-expect-error an Ed25519 key is no App key: a GitHub App signs with RS256
  const ed = new GitHub.Login.App({ appId: "5640348", key: EdKey });
  // @ts-expect-error nor does appLogin take it
  const edToken = GitHub.Login.appLogin(EdKey, "5640348");
  const anyAlgorithm: Secrets.SigningKey.Any<Secrets.Signature.Algorithm, MayAppSign, never> = AppKey;
  // @ts-expect-error a key of any algorithm may be an Ed25519 key
  const loose = new GitHub.Login.App({ appId: "5640348", key: anyAlgorithm });
  // @ts-expect-error an App id is a text, as GitHub writes it in the JWT
  const numbered = new GitHub.Login.App({ appId: 5640348, key: AppKey });

  // A generated key, as `SigningKey.make` declares one, is an App key too.
  const generated = new GitHub.Login.App({ appId: "5640348", key: generatedKey });

  expectTypeOf(GitHubLive.layer({ login: generated, settings })).toEqualTypeOf<
    Layer.Layer<GitHub.GitHub, GitHub.GitHubError, HttpClient.HttpClient | Secrets.Secrets.Secrets | MayAppSign>
  >();

  // Given every need but the proof key, the proof key stays a need.
  const allButProof = GitHubLive.layer({ login: given, settings }).pipe(
    Layer.provide(Layer.mergeAll(FetchHttpClient.layer, secretsAlone)),
  );

  expectTypeOf(allButProof).toEqualTypeOf<
    Layer.Layer<
      GitHub.GitHub,
      GitHub.GitHubError | Secrets.RouteMissing | Secrets.RouteRefused,
      Secrets.Recorder.Recorder | Secrets.PublicKeys.PublicKeys | MayAppSign
    >
  >();

  expectTypeOf([ed, edToken, loose, numbered]).toBeArray();
};

it("T23 type: an App login's Layer fails with GitHubError and needs the HTTP client, Secrets and the key's own needs, a token login keeps T19's type, appLogin keeps the key's errors, and only an RSA key with a text App id compiles", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(appTypes).toBeFunction();
});
