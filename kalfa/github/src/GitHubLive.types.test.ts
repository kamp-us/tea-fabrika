// T19, the live Layer's type: what `GitHubLive.layer` takes and gives, what the settings' values are, and what a login holds. It is
// checked by the compiler (`tsc`, and the root `typecheck`), not by a test run: each `@ts-expect-error` below is a mistake the plan
// names, and it must stay a compile error. The helper holds the law's lines, and its `it` only names it.
import { expectTypeOf, it } from "@effect/vitest";
import { type Brand, type Layer, Redacted, Schema } from "effect";
import type { HttpClient } from "effect/http";

import * as GitHub from "./GitHub.ts";
import * as GitHubLive from "./GitHubLive.ts";
import * as GitHubSettings from "./Settings.ts";

// T19, widened in 2661 to the App and installation logins. Plant: type `apiUrl` as `string`, and the plain-text line compiles; give
// every login's Layer `GitHubError` as its error, and the `never` line fails; give an App's Layer `never`, and its line fails; type `Token.token` as `string`, and its plain-text line compiles; leave the HTTP client out of the Layer's needs, and the
// needs line fails; type `redirects` as `number`, and the values line fails. Widened in 1949 to `longestWait`: leave it out of `Values`,
// and the values line fails; type it as `string`, and its plain-text line compiles. Widened in 3217 to `Login.Injected`: drop it
// from `Failure`'s `never` branch, and its `never` line fails; give `Injected` an optional `token`, and its `@ts-expect-error` is
// unused. Widened in 1958 to `webUrl` (S2's type half): make it optional in `Values`, and the no-web line compiles; type it as
// `string`, and its plain-text line compiles. Widened in 1947 to `rememberedAnswers`: leave it out of `Values`, and the values
// line fails; drop its brand, and its plain-number line compiles.
const liveTypes = () => {
  const apiUrl = Schema.decodeUnknownSync(GitHubSettings.ApiUrl)("https://api.github.com");
  const pollInterval = Schema.decodeUnknownSync(GitHubSettings.PollInterval)("30 seconds");
  const redirects = Schema.decodeUnknownSync(GitHubSettings.Redirects)(20);
  const longestWait = Schema.decodeUnknownSync(GitHubSettings.LongestWait)("15 minutes");

  const webUrl = Schema.decodeUnknownSync(GitHubSettings.WebUrl)("https://github.com");
  const rememberedAnswers = Schema.decodeUnknownSync(GitHubSettings.RememberedAnswers)(500);

  const settings = { apiUrl, webUrl, pollInterval, redirects, longestWait, rememberedAnswers };
  const login = new GitHub.Login.Token({ token: Redacted.make("ghp_x") });

  const layer = GitHubLive.layer({ login, settings });

  expectTypeOf(layer).toEqualTypeOf<Layer.Layer<GitHub.GitHub, never, HttpClient.HttpClient>>();

  // An App or installation login is checked when the Layer is built, so its Layer fails when the check does.
  const app = new GitHub.Login.App({ appId: 1, key: Redacted.make("k") });
  const installation = new GitHub.Login.Installation({
    appId: 1,
    key: Redacted.make("k"),
    installationId: 2,
  });

  expectTypeOf(GitHubLive.layer({ login: app, settings })).toEqualTypeOf<
    Layer.Layer<GitHub.GitHub, GitHub.GitHubError | GitHub.RateLimited, HttpClient.HttpClient>
  >();
  expectTypeOf(GitHubLive.layer({ login: installation, settings })).toEqualTypeOf<
    Layer.Layer<GitHub.GitHub, GitHub.GitHubError | GitHub.RateLimited, HttpClient.HttpClient>
  >();
  expectTypeOf(GitHubLive.layer<GitHub.Login.Login>({ login, settings })).toEqualTypeOf<
    Layer.Layer<GitHub.GitHub, GitHub.GitHubError | GitHub.RateLimited, HttpClient.HttpClient>
  >();

  // A login that holds no token: the app's HTTP client adds the credential, and nothing is checked at build.
  const injected = new GitHub.Login.Injected();

  expectTypeOf(GitHubLive.layer({ login: injected, settings })).toEqualTypeOf<
    Layer.Layer<GitHub.GitHub, never, HttpClient.HttpClient>
  >();
  expectTypeOf(injected).toExtend<GitHub.Login.Login>();

  // @ts-expect-error Injected holds no token
  const injectedToken = new GitHub.Login.Injected({ token: Redacted.make("t") });

  expectTypeOf(injectedToken).toExtend<GitHub.Login.Login>();

  // @ts-expect-error a plain text is no key: the key is held as a Redacted
  const plainKey = new GitHub.Login.App({ appId: 1, key: "k" });
  const plainInstallationKey = new GitHub.Login.Installation({
    appId: 1,
    // @ts-expect-error nor is it for an installation
    key: "k",
    installationId: 2,
  });

  expectTypeOf([plainKey, plainInstallationKey]).toBeArray();

  // A setting's value is a text that passed the check, so a plain text does not reach the Layer.
  const plainAddress = GitHubLive.layer({
    login,
    // @ts-expect-error a plain text is no address the setting checked
    settings: { ...settings, apiUrl: "https://api.github.com" },
  });
  const plainWeb = GitHubLive.layer({
    login,
    // @ts-expect-error nor is it a web address the setting checked (ticket 1958)
    settings: { ...settings, webUrl: "https://github.com" },
  });
  const noWeb = GitHubLive.layer({
    login,
    // @ts-expect-error a record without web-url is no settings value (ticket 1958)
    settings: { apiUrl, pollInterval, redirects, longestWait },
  });
  const plainLength = GitHubLive.layer({
    login,
    // @ts-expect-error nor is a plain text a length of time
    settings: { ...settings, pollInterval: "30 seconds" },
  });
  // @ts-expect-error nor is a plain number a limit the setting checked
  const plainLimit = GitHubLive.layer({ login, settings: { ...settings, redirects: 20 } });
  const plainWait = GitHubLive.layer({
    login,
    // @ts-expect-error nor is a plain text a longest wait the setting checked
    settings: { ...settings, longestWait: "15 minutes" },
  });

  // @ts-expect-error nor is a plain number a bound the setting checked
  const plainBound = GitHubLive.layer({ login, settings: { ...settings, rememberedAnswers: 500 } });

  // A token is held as a `Redacted`, so a plain text is no login.
  // @ts-expect-error a plain text is no Redacted
  const plainToken = new GitHub.Login.Token({ token: "ghp_x" });

  expectTypeOf([
    plainAddress,
    plainWeb,
    noWeb,
    plainLength,
    plainLimit,
    plainWait,
    plainBound,
    plainToken,
  ]).toBeArray();
  expectTypeOf(login.token).toEqualTypeOf<Redacted.Redacted<string>>();
  expectTypeOf(login).toExtend<GitHub.Login.Login>();

  expectTypeOf<GitHubSettings.Values>().toEqualTypeOf<{
    readonly apiUrl: typeof GitHubSettings.ApiUrl.Type;
    readonly webUrl: typeof GitHubSettings.WebUrl.Type;
    readonly pollInterval: typeof GitHubSettings.PollInterval.Type;
    readonly redirects: typeof GitHubSettings.Redirects.Type;
    readonly longestWait: typeof GitHubSettings.LongestWait.Type;
    readonly rememberedAnswers: number & Brand.Brand<"@kalfa/github/RememberedAnswers">;
  }>();
};

// T28 (ticket 2770): api-url's value keeps its brand when its check becomes one pattern. Plant: drop the brand, and the line fails.
const addressType = () => {
  expectTypeOf<typeof GitHubSettings.ApiUrl.Type>().toEqualTypeOf<
    string & Brand.Brand<"@kalfa/github/ApiUrl">
  >();
};

it("T28 type: GitHubSettings.ApiUrl's value is a text branded @kalfa/github/ApiUrl", () => {
  // A compile-time law: tsc checks it.
  expectTypeOf(addressType).toBeFunction();
});

it("T19 type: GitHubLive.layer is a Layer of GitHub that needs an HTTP client and fails with nothing for a plain token or an Injected login and with GitHubError or RateLimited for an App or installation login, it takes only values the settings checked, and a login holds a Redacted token or key", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(liveTypes).toBeFunction();
});
