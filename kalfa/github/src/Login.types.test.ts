// T29 and T30, the types of the App and installation logins (ticket 2661). They are checked by the compiler (`tsc`, and the root
// `typecheck`), not by a test run: each `@ts-expect-error` below is a mistake the plan names, and it must stay a compile error.
// The helpers hold the laws' lines, and each `it` only names them.
import { expectTypeOf, it } from "@effect/vitest";
import type { components } from "@octokit/openapi-types";
import { DateTime, Redacted, Schema } from "effect";

import * as GitHub from "./GitHub.ts";

const key = Redacted.make("k");

// T29. Plant: widen `Check.Settings.auth` to `string`, and the `"nobody"` line compiles; let `CallOptions` give `token` to app
// routes, and the per-call token line compiles; type `permissions` as a record of texts, and both permission lines compile.
const appRoutes = () => {
  const findInstallation = GitHub.route("GET /repos/{owner}/{repo}/installation", {
    auth: "app",
    success: Schema.Struct({ id: Schema.Int }),
  });

  expectTypeOf(findInstallation.auth).toEqualTypeOf<"app">();
  expectTypeOf(GitHub.route("GET /app", { auth: "app" }).auth).toEqualTypeOf<"app">();

  // @ts-expect-error `nobody` is no way to send a request
  const nobody = GitHub.route("GET /app", { auth: "nobody" });
  // @ts-expect-error nor is `App`: the setting is written as GitHub's own lower-case word
  const capital = GitHub.route("GET /app", { auth: "App" });

  const params = { owner: "o", repo: "r" } as const;
  const sent = GitHub.call(findInstallation, { params });
  // @ts-expect-error an app route is sent as the App, so it takes no per-call token
  const withToken = GitHub.call(findInstallation, { params }, { token: Redacted.make("t") });

  // A narrowed installation takes only GitHub's permissions, each at a level GitHub gives it.
  const narrowed = new GitHub.Login.Installation({
    appId: 1,
    key,
    installationId: 2,
    repositories: ["hello-world"],
    permissions: { issues: "write", workflows: "write", repository_projects: "admin" },
  });

  const unknownPermission = new GitHub.Login.Installation({
    appId: 1,
    key,
    installationId: 2,
    // @ts-expect-error `telepathy` is no permission GitHub has
    permissions: { telepathy: "read" },
  });

  const readWorkflows = new GitHub.Login.Installation({
    appId: 1,
    key,
    installationId: 2,
    // @ts-expect-error GitHub gives `workflows` only as `write`
    permissions: { workflows: "read" },
  });

  expectTypeOf([
    nobody,
    capital,
    sent,
    withToken,
    narrowed,
    unknownPermission,
    readWorkflows,
  ]).toBeArray();
};

// T30. Plant: leave `workflows` out of `Permissions`, and the first line fails; give it `"read"`, and it fails too.
const permissionTypes = () => {
  expectTypeOf<typeof GitHub.Login.Permissions.Type>().toEqualTypeOf<
    Readonly<components["schemas"]["app-permissions"] & { variables?: "read" | "write" }>
  >();
  expectTypeOf<
    Readonly<components["schemas"]["app-permissions"] & { variables?: "read" | "write" }>
  >().toEqualTypeOf<typeof GitHub.Login.Permissions.Type>();
};

// D10 (ticket 1958). Plant: make `refreshToken` optional on Expiring, and the no-refresh line compiles; hold `accessToken` as a
// plain `Schema.String`, and the plain-text lines compile.
const userTokenTypes = () => {
  const token = Redacted.make("ghu_x");
  const at = DateTime.makeUnsafe(0);

  const lasting = new GitHub.Login.Lasting({ accessToken: token });
  const expiring = new GitHub.Login.Expiring({
    accessToken: token,
    expiresAt: at,
    refreshToken: Redacted.make("ghr_x"),
    refreshTokenExpiresAt: at,
  });
  // @ts-expect-error an expiring token always comes with its refresh token
  const noRefresh = new GitHub.Login.Expiring({
    accessToken: token,
    expiresAt: at,
    refreshTokenExpiresAt: at,
  });
  // @ts-expect-error a token is held as a Redacted, never a plain text
  const plainLasting = new GitHub.Login.Lasting({ accessToken: "ghu_x" });
  // @ts-expect-error nor does LoggedIn take a plain text for its tokens
  const plainLoggedIn = new GitHub.Login.LoggedIn({ tokens: "ghu_x" });

  expectTypeOf(new GitHub.Login.LoggedIn({ tokens: expiring }).tokens).toEqualTypeOf<
    GitHub.Login.Lasting | GitHub.Login.Expiring
  >();
  expectTypeOf(lasting.accessToken).toEqualTypeOf<Redacted.Redacted<string>>();
  expectTypeOf([noRefresh, plainLasting, plainLoggedIn]).toBeArray();
};

it("D10 type: an Expiring token without its refresh token, and a plain-text token, do not compile", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(userTokenTypes).toBeFunction();
});

it("T29 type: a route may say auth: app and no other text, an app route takes no per-call token, and an installation takes only GitHub's permissions at GitHub's levels", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(appRoutes).toBeFunction();
});

it("T30 type: Permissions matches the pinned description plus Repository Variables read and write", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(permissionTypes).toBeFunction();
});
