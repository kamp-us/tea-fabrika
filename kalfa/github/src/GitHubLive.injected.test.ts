// H16 and H17 (ticket 3217): `Login.Injected`, a login that sends no Authorization header, over the live Layer, and the how-to's
// two layers (docs/how-to/call-github-through-a-proxy.md). Like GitHubLive.test.ts, each runs `GitHubLive.layer` over the real
// `FetchHttpClient.layer` with a stand-in for `fetch` (GitHubLive.wire.test-support.ts), and H16 also over `GitHubTest.httpClient`.
// Everything runs in memory. Kept out of GitHubLive.test.ts, which is at its line cap. The types are T19's, in
// GitHubLive.types.test.ts.
import { beforeEach, describe, expect, it } from "@effect/vitest";
import { Arbitrary, Cause, Effect, Exit, Layer, Redacted } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import {
  between,
  CreateIssue,
  GetRepo,
  reasonHeld,
  SEED,
  tokenForms,
  word,
  Zen,
} from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import { AddStar, ReadNode } from "./GitHubGraphQL.test-support.ts";
import { badTokens, goodTokens, liveSettings, reply, showsAny } from "./GitHubLive.test-support.ts";
import * as GitHubLive from "./GitHubLive.ts";
import { resetBounded, through } from "./GitHubLive.wire.test-support.ts";
import { FindInstallation } from "./Login.test-support.ts";
import type * as Settings from "./Settings.ts";
import * as GitHubTest from "./TestGitHub.ts";

beforeEach(resetBounded);

const REPO_JSON = { id: 1296269, full_name: "o/r", private: false };

const ZEN_TEXT = "Approachable is better than simple.";

/** Who a route kind goes as under `Injected`: nobody (a login or `none` route), the call's own token, or it dies unsent (`app`). */
type GoesAs =
  | { readonly _tag: "Nobody" }
  | { readonly _tag: "Own"; readonly token: string }
  | { readonly _tag: "Dies" };

const nobody: GoesAs = { _tag: "Nobody" };

/** (r) One route kind under `Injected`: what it calls, what the stand-in `fetch` answers, and who it goes as. */
interface RouteKind {
  readonly name: string;
  readonly program: Effect.Effect<unknown, GitHub.GitHubError | GitHub.RateLimited, GitHub.GitHub>;
  readonly answer: () => Response;
  readonly as: GoesAs;
  /** Sent through `GitHubTest.httpClient` too: the stand-in reads REST only. */
  readonly rest: boolean;
}

/**
 * (r) Every route kind under `Injected`, every run: a REST login read, a REST login write with a body, a GraphQL query and a
 * mutation, an `auth: "none"` route, a login route with each of `owns` as its own token, and an `auth: "app"` route.
 */
const routeKinds = (
  draw: { readonly owner: string; readonly repo: string; readonly marker: string },
  owns: ReadonlyArray<{ readonly name: string; readonly token: string }>,
): ReadonlyArray<RouteKind> => {
  const params = { owner: draw.owner, repo: draw.repo };
  const repo = () => reply(JSON.stringify(REPO_JSON));

  return [
    {
      name: "r: a REST login read",
      program: GitHub.call(GetRepo, { params }),
      answer: repo,
      as: nobody,
      rest: true,
    },
    {
      name: "r: a REST login write with a body",
      program: GitHub.call(CreateIssue, { params, payload: { title: draw.marker } }),
      answer: () => reply("{}", 201),
      as: nobody,
      rest: true,
    },
    {
      name: "r: a GraphQL query",
      program: GitHub.call(ReadNode, { id: draw.marker }),
      answer: () => reply(JSON.stringify({ data: { node: { id: "42" } } })),
      as: nobody,
      rest: false,
    },
    {
      name: "r: a GraphQL mutation",
      program: GitHub.call(AddStar, { id: draw.marker }),
      answer: () => reply(JSON.stringify({ data: { addStar: null } })),
      as: nobody,
      rest: false,
    },
    {
      name: "r: an auth: none route",
      program: GitHub.call(Zen, {}),
      answer: () => reply(ZEN_TEXT, 200, { "content-type": "text/plain;charset=utf-8" }),
      as: nobody,
      rest: true,
    },
    ...owns.map((own): RouteKind => ({
      name: `r: a login route with its own token, ${own.name}`,
      program: GitHub.call(GetRepo, { params }, { token: Redacted.make(own.token) }),
      answer: repo,
      as: { _tag: "Own", token: own.token },
      rest: true,
    })),
    {
      name: "r: an auth: app route",
      program: GitHub.call(FindInstallation, { params }),
      answer: () => reply(JSON.stringify({ id: 1 })),
      as: { _tag: "Dies" },
      rest: true,
    },
  ];
};

/** The `authorization` header a route kind's request carries: `Bearer` and the call's own token, or none. */
const authorizationOf = (as: GoesAs): string | undefined =>
  as._tag === "Own" ? `Bearer ${as.token}` : undefined;

const drawnInjected = Arbitrary.all({
  marker: word,
  other: word,
  length: between(0, 100000),
  owner: word,
  repo: word,
});

// H16. Plant: give `withInjected` a dummy token, `send(Auth.Token({ token: Redacted.make("injected") }))` (every login class of (r)
// and (h) shows `Bearer injected`); map a call's own `Token` to `None` under `Injected` ((t) red); send `Injected` to `withApp` by a
// cast (the build fails).
describe("H16, an Injected login sends no Authorization header", () => {
  it.effect.prop(
    "an Injected Layer builds sending nothing; every route kind but the app route sends one request, with no authorization header for a login or none route, REST and GraphQL, and Bearer <token> for a call's own good token; a call's own bad token fails as Undecodable input naming no part of it, unsent; the app route dies unsent; over GitHubTest.httpClient each REST request reads back as Auth.None, or Auth.Token with the call's own text",
    { drawn: drawnInjected },
    ({ drawn: draw }) =>
      Effect.gen(function* () {
        const injected = new GitHub.Login.Injected();
        const good = goodTokens(draw.marker, draw.length);
        const kinds = routeKinds(draw, good);

        const built = yield* through(Effect.void, { login: "", as: injected }, () => reply("{}"));

        expect(Exit.isSuccess(built.exit), "the build succeeds").toBe(true);
        expect(built.seen, "the build sends nothing").toEqual([]);

        for (const kind of kinds) {
          const run = yield* through(kind.program, { login: "", as: injected }, kind.answer);

          if (kind.as._tag === "Dies") {
            expect(
              Exit.isFailure(run.exit) && Cause.hasDies(run.exit.cause),
              `${kind.name}: dies`,
            ).toBe(true);
            expect(run.seen, `${kind.name}: nothing sent`).toEqual([]);
            continue;
          }

          expect(Exit.isSuccess(run.exit), `${kind.name}: succeeds`).toBe(true);
          expect(run.seen, `${kind.name}: one request`).toHaveLength(1);

          expect(run.seen[0]?.headers.authorization, `${kind.name}: who it goes as`).toBe(
            authorizationOf(kind.as),
          );
        }

        // (b) A call's own token still reaches the `token68` check under `Injected`.
        for (const bad of badTokens(draw.marker)) {
          const run = yield* through(
            GitHub.call(
              GetRepo,
              { params: { owner: draw.owner, repo: draw.repo } },
              { token: Redacted.make(bad.token) },
            ),
            { login: "", as: injected },
            () => reply(JSON.stringify(REPO_JSON)),
          );
          const found = reasonHeld(run.exit);

          expect(found?.reason._tag, bad.name).toBe("Undecodable");

          if (found?.reason._tag === "Undecodable") {
            expect(found.reason.side, bad.name).toBe("input");
            expect(
              showsAny([found.reason.message, found.operation], tokenForms(bad.token)),
              bad.name,
            ).toEqual([]);
          }

          expect(run.seen, `${bad.name}: nothing sent`).toEqual([]);
        }

        // (h) The same REST calls over the package's own stand-in client, as a caller's test reads them.
        for (const kind of kinds.filter((each) => each.rest)) {
          const client = GitHubTest.httpClient([
            GitHubTest.answer(GetRepo, () => REPO_JSON),
            // The write's answer is read as nothing, so its body is not GitHub's issue: a plain 201.
            { route: CreateIssue.route, reply: () => ({ status: 201, headers: {}, body: "" }) },
            GitHubTest.answer(Zen, () => ZEN_TEXT),
          ]);
          const exit = yield* kind.program.pipe(
            Effect.provide(
              GitHubLive.layer({ login: injected, settings: liveSettings({}) }).pipe(
                Layer.provide(client.layer),
              ),
            ),
            Effect.exit,
          );
          const sent = client.sent();
          const label = `h: ${kind.name}`;

          if (kind.as._tag === "Dies") {
            expect(Exit.isFailure(exit), `${label}: dies`).toBe(true);
            expect(sent, `${label}: nothing sent`).toEqual([]);
            continue;
          }

          expect(Exit.isSuccess(exit), `${label}: succeeds`).toBe(true);
          expect(sent, `${label}: one request`).toHaveLength(1);

          const auth = sent[0]?.auth;

          expect(
            auth === undefined
              ? undefined
              : GitHub.Auth.$match(auth, {
                  None: () => "nobody",
                  Token: ({ token }) => `token ${Redacted.value(token)}`,
                  Login: () => "the login",
                  App: () => "the App",
                }),
            `${label}: who it goes as`,
          ).toBe(kind.as._tag === "Own" ? `token ${kind.as.token}` : "nobody");
        }
      }),
    { arbitrary: { seed: SEED, runs: 60 } },
  );
});

/** The header the how-to's proxy reads to know whom a background job acts for: a stand-in for the proxy's own. */
const PERSON = "x-acting-for";

/**
 * The how-to's two layers (call-github-through-a-proxy.md), line for line. The page puts `FetchHttpClient.layer` under each;
 * `through` does it here, with the stand-in `fetch`.
 */
const howTo = (settings: Settings.Values) => {
  const login = new GitHub.Login.Injected();

  // Calls made while a person is signed in: the proxy adds that person's credential.
  const signedIn = GitHubLive.layer({ login, settings });

  // A background job that acts for one person: its own HTTP client names that person to the proxy.
  const actingFor = (person: string) =>
    GitHubLive.layer({ login, settings }).pipe(
      Layer.provide(
        Layer.effect(
          HttpClient.HttpClient,
          Effect.gen(function* () {
            const http = yield* HttpClient.HttpClient;

            return http.pipe(HttpClient.mapRequest(HttpClientRequest.setHeader(PERSON, person)));
          }),
        ),
      ),
    );

  return { signedIn, actingFor };
};

// H17. Plant: send GraphQL through a client the Layer makes for itself (`FetchHttpClient` inside `layer`) in place of the provided
// `http` (the GraphQL rows lose the person header); rebuild each REST request's headers from a fixed list after `preprocess` (the
// REST rows lose it).
describe("H17, the how-to's two layers", () => {
  it.effect.prop(
    "the signed-in layer sends no person header and no authorization on any route kind; the acting-for layer sends the drawn person, exactly, on every REST and GraphQL request, with no authorization on a login or none route; a call's own token goes as Bearer under both; the app route dies unsent under both",
    { drawn: drawnInjected },
    ({ drawn: draw }) =>
      Effect.gen(function* () {
        const own = goodTokens(draw.marker, draw.length).slice(0, 1);
        const kinds = routeKinds(draw, own);
        const layers = [
          {
            name: "signed in",
            layer: (settings: Settings.Values) => howTo(settings).signedIn,
            person: undefined,
          },
          ...goodTokens(draw.other, draw.length).map((person) => ({
            name: `acting for ${person.name}`,
            layer: (settings: Settings.Values) => howTo(settings).actingFor(person.token),
            person: person.token,
          })),
        ];

        for (const each of layers) {
          for (const kind of kinds) {
            const run = yield* through(kind.program, { login: "", layer: each.layer }, kind.answer);
            const label = `${each.name}, ${kind.name}`;

            if (kind.as._tag === "Dies") {
              expect(
                Exit.isFailure(run.exit) && Cause.hasDies(run.exit.cause),
                `${label}: dies`,
              ).toBe(true);
              expect(run.seen, `${label}: nothing sent`).toEqual([]);
              continue;
            }

            expect(Exit.isSuccess(run.exit), `${label}: succeeds`).toBe(true);
            expect(run.seen, `${label}: one request`).toHaveLength(1);
            expect(run.seen[0]?.headers[PERSON], `${label}: the person header`).toBe(each.person);
            expect(run.seen[0]?.headers.authorization, `${label}: who it goes as`).toBe(
              authorizationOf(kind.as),
            );
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 60 } },
  );
});
