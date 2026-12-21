// The live Layer's device sender (ticket 1958): L1 to L3, and T1's live half, on `TestClock`. A small stand-in for the HTTP
// client under `GitHubLive.layer` answers each request from a script and keeps what it was sent, so every line the device sender
// adds runs with no socket and no network. Every token, code and host is a text made from a drawn marker.
import { describe, expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Cause,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Redacted,
  Schema,
  Stream,
} from "effect";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import {
  CODE_ROUTE,
  type Failure,
  options,
  secretsOf,
  TOKEN_ROUTE,
} from "./DeviceFlow.test-support.ts";
import { between, SEED, word } from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import { goodAddresses, host, liveSettings, pick } from "./GitHubLive.test-support.ts";
import * as GitHubLive from "./GitHubLive.ts";
import * as Login from "./Login.ts";
import * as Settings from "./Settings.ts";

/** What the stand-in was sent: the method, the whole URL, the headers and the body text. */
interface Seen {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/** What the stand-in answers: a reply, or no answer at all (the connection failed). */
type Answer =
  | {
      readonly status: number;
      readonly headers?: Readonly<Record<string, string>>;
      readonly body: unknown;
    }
  | "no answer";

const JSON_TYPE = { "content-type": "application/json; charset=utf-8" } as const;

/** A stand-in HTTP client that answers request k with `answer(k, seen)` and keeps each request. */
const standIn = (answer: (index: number, seen: Seen) => Answer) => {
  const seen: Array<Seen> = [];
  const layer = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request, url) =>
      Effect.gen(function* () {
        const body =
          request.body._tag === "Uint8Array"
            ? new TextDecoder().decode(request.body.body)
            : request.body._tag === "Empty"
              ? ""
              : yield* Effect.die(`a ${request.body._tag} body`);
        const one: Seen = { method: request.method, url: url.href, headers: request.headers, body };

        seen.push(one);

        const given = answer(seen.length - 1, one);

        if (given === "no answer") {
          return yield* new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({
              request,
              cause: new TypeError("fetch failed"),
            }),
          });
        }

        return HttpClientResponse.fromWeb(
          request,
          new Response(given.body === undefined ? null : JSON.stringify(given.body), {
            status: given.status,
            headers: { ...JSON_TYPE, ...given.headers },
          }),
        );
      }),
    ),
  );

  return { layer, seen: () => [...seen] };
};

/** The live settings with `github.web-url` set to `web` and `github.api-url` to `api`. */
const settingsFor = (web: string, api: string, longestWait = "0 seconds"): Settings.Values => ({
  ...liveSettings({ apiUrl: api, longestWait }),
  webUrl: Schema.decodeUnknownSync(Settings.WebUrl)(web),
});

/** (k) The logins a device request must never carry: a plain token holding `marker`, and no token at all. */
const loginsFor = (
  marker: string,
): ReadonlyArray<{ readonly name: string; readonly login: GitHub.Login.Login }> => [
  {
    name: "k: a plain token",
    login: new GitHub.Login.Token({ token: Redacted.make(`ghp_${marker}LOGIN`) }),
  },
  { name: "k: injected", login: new GitHub.Login.Injected() },
];

/** Runs `program` over the live Layer on the stand-in, on `TestClock`, to its end. */
const live = <A, E>(
  program: Effect.Effect<A, E, GitHub.GitHub>,
  login: GitHub.Login.Login,
  settings: Settings.Values,
  client: Layer.Layer<HttpClient.HttpClient>,
) =>
  Effect.gen(function* () {
    const fiber = yield* program.pipe(
      Effect.provide(
        GitHubLive.layer({ login, settings }).pipe(Layer.provide(client), Layer.orDie),
      ),
      Effect.exit,
      Effect.forkChild,
    );

    yield* TestClock.adjust(Duration.hours(1));

    return yield* Fiber.join(fiber);
  });

const flowItems = (given: { readonly clientId: string; readonly scope?: string }) =>
  Stream.runCollect(Login.deviceFlow(given));

/** The code answer for a secret set, with a 1 second interval. */
const codeBody = (secrets: ReturnType<typeof secretsOf>) => ({
  device_code: secrets.deviceCode,
  user_code: secrets.userCode,
  verification_uri: `https://${secrets.verificationHost}/login/device`,
  expires_in: 900,
  interval: 1,
});

const drawnLive = Arbitrary.all({
  address: Arbitrary.all({ host, port: between(1025, 60000) }),
  ip: Arbitrary.array(between(1, 255), { minLength: 4, maxLength: 4 }),
  marker: word,
  host,
  options,
  pending: between(0, 2),
});

const failureOf = (exit: Exit.Exit<unknown, unknown>): unknown =>
  Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause)) : undefined;

// L1. Plant: `prependUrl(apiUrl)` (every URL is on the API's host); route `sendDeviceFlow` through the login (the plain token's
// bearer shows); send `scope` as an empty text when none was given (the body has a key too many); send GitHub's API version.
describe("L1, what a device request carries", () => {
  it.effect.prop(
    "L1 property: the code and token requests reach the HTTP client as a POST to web-url and GitHub's path, a path prefix kept and one trailing slash dropped, asking for JSON, with exactly the body keys GitHub reads (scope only when given), and no Authorization header and no API version under every login",
    { drawn: drawnLive },
    ({ drawn }) =>
      Effect.gen(function* () {
        const secrets = secretsOf(drawn.marker, drawn.host);
        const addresses = [
          ...goodAddresses(drawn.address.host, drawn.address.port).filter(
            (each) => !each.value.includes("api.github.com"),
          ),
          { name: "e: an IPv4 host", value: `https://${drawn.ip.join(".")}` },
          { name: "e: an IPv4 host and a port", value: `https://${drawn.ip.join(".")}:8443/ghe` },
        ];

        for (const address of addresses) {
          for (const { name, login } of loginsFor(drawn.marker)) {
            const label = `${address.name}, ${name}`;
            const client = standIn((index) =>
              index === 0
                ? { status: 200, body: codeBody(secrets) }
                : index <= drawn.pending
                  ? { status: 200, body: { error: "authorization_pending" } }
                  : {
                      status: 200,
                      body: { access_token: secrets.accessToken, token_type: "bearer" },
                    },
            );
            const exit = yield* live(
              flowItems(drawn.options),
              login,
              settingsFor(address.value, "https://api.github.com"),
              client.layer,
            );
            const seen = client.seen();
            const base = address.value.replace(/\/$/u, "");

            expect(Exit.isSuccess(exit), label).toBe(true);
            expect(seen.length, label).toBe(2 + drawn.pending);

            seen.forEach((one, index) => {
              const path = index === 0 ? "/login/device/code" : "/login/oauth/access_token";
              const each = `${label}: request ${index}`;

              expect(one.method, each).toBe("POST");
              expect(one.url, each).toBe(new URL(`${base}${path}`).href);
              expect(one.headers["accept"], each).toBe("application/json");
              expect(one.headers["content-type"] ?? "", each).toMatch(/^application\/json/u);
              expect(one.headers["authorization"], each).toBeUndefined();
              expect(one.headers["x-github-api-version"], each).toBeUndefined();
              expect(JSON.parse(one.body), each).toStrictEqual(
                index === 0
                  ? {
                      client_id: drawn.options.clientId,
                      ...(drawn.options.scope === undefined ? {} : { scope: drawn.options.scope }),
                    }
                  : {
                      client_id: drawn.options.clientId,
                      device_code: secrets.deviceCode,
                      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
                    },
              );
            });
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 20 } },
  );
});

// L2. Plant: send on the client that follows redirects (the stand-in sees the redirect's target); give a connection failure
// mayHaveApplied false; resend a poll after a connection failure (the stand-in sees a third request).
describe("L2, what is not followed or resent", () => {
  it.effect.prop(
    "L2 property: a 3xx to either device request is not followed, so the stand-in sees it once and the flow fails as an Undecodable answer named by that request; a request that gets no answer fails as Unavailable that may have applied, and is not sent again",
    { drawn: drawnLive },
    ({ drawn }) =>
      Effect.gen(function* () {
        const secrets = secretsOf(drawn.marker, drawn.host);
        const web = `https://${drawn.address.host}`;
        const redirect: Answer = {
          status: drawn.pending === 0 ? 302 : 307,
          headers: { location: `https://far.${drawn.host}/login/device/code` },
          body: undefined,
        };

        for (const [name, at, operation] of [
          ["the code request", 0, CODE_ROUTE],
          ["the token request", 1, TOKEN_ROUTE],
        ] as const) {
          for (const [kind, answer] of [
            ["a redirect", redirect],
            ["no answer", "no answer"],
          ] as const) {
            const client = standIn((index) =>
              index === at ? answer : { status: 200, body: codeBody(secrets) },
            );
            const exit = yield* live(
              flowItems(drawn.options),
              new GitHub.Login.Injected(),
              settingsFor(web, "https://api.github.com"),
              client.layer,
            );
            const label = `${name}, ${kind}`;

            expect(client.seen().length, `${label}: sent once`).toBe(at + 1);
            expect(failureOf(exit), label).toMatchObject(
              kind === "a redirect"
                ? { operation, reason: { _tag: "Undecodable", side: "answer" } }
                : { operation, reason: { _tag: "Unavailable", mayHaveApplied: true } },
            );
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 20 } },
  );
});

const drawnLimit = Arbitrary.all({
  marker: word,
  host,
  options,
  wait: between(1, 600),
  kind: pick(["retry-after", "spent"] as const),
});

// L3. Plant: skip `limit.pass` on the device sender (a 429 fails as a ClientError); skip `limit.sending` (a 429 within the budget
// fails at once); name the limit by the API route (the operation is off).
describe("L3, a rate limit on a poll", () => {
  it.effect.prop(
    "L3 property: a 429 on a poll is waited out within github.longest-wait and the poll is sent again, and the token comes; past that budget the stream fails RateLimited named by the token request",
    { drawn: drawnLimit },
    ({ drawn }) =>
      Effect.gen(function* () {
        const secrets = secretsOf(drawn.marker, drawn.host);
        const limited: Answer = {
          status: 429,
          headers: { "retry-after": String(drawn.wait) },
          body: { message: "You have exceeded a secondary rate limit." },
        };
        const answer = (index: number): Answer =>
          index === 0
            ? { status: 200, body: codeBody(secrets) }
            : index === 1
              ? limited
              : { status: 200, body: { access_token: secrets.accessToken, token_type: "bearer" } };

        const within = standIn(answer);
        const waited = yield* live(
          flowItems(drawn.options),
          new GitHub.Login.Injected(),
          settingsFor(`https://${drawn.host}`, "https://api.github.com", "15 minutes"),
          within.layer,
        );

        expect(Exit.isSuccess(waited), "within the budget").toBe(true);
        expect(within.seen().length, "the poll is sent again").toBe(3);
        expect(within.seen()[2]?.url, "to the token request").toMatch(
          /\/login\/oauth\/access_token$/u,
        );

        const past = standIn(answer);
        const failed = yield* live(
          flowItems(drawn.options),
          new GitHub.Login.Injected(),
          settingsFor(`https://${drawn.host}`, "https://api.github.com", "0 seconds"),
          past.layer,
        );

        expect(past.seen().length, "past the budget: no resend").toBe(2);
        expect(failureOf(failed), "past the budget").toMatchObject({
          _tag: "RateLimited",
          operation: TOKEN_ROUTE,
        });
      }),
    { arbitrary: { seed: SEED, runs: 20 } },
  );
});

const GetUser = GitHub.route("GET /user", { success: Schema.Struct({ login: Schema.String }) });

// T1, the live half. Plant: `call` drops `options.token` for the login's own (the plain token's bearer goes); send REST to
// web-url (the call's URL is on the web host).
describe("T1, the token is used for one call", () => {
  it.effect.prop(
    "T1 property: through the live Layer, the access token a flow gives, passed as one GET /user's token, goes as Authorization: Bearer <token> to api-url, not web-url, under every login",
    { drawn: drawnLive },
    ({ drawn }) =>
      Effect.gen(function* () {
        const secrets = secretsOf(drawn.marker, drawn.host);
        const web = `https://web.${drawn.address.host}`;
        const api = `https://api.${drawn.address.host}/api/v3`;

        for (const { name, login } of loginsFor(drawn.marker)) {
          const client = standIn((index, one) =>
            one.url.endsWith("/user")
              ? { status: 200, body: { login: "octocat" } }
              : index === 0
                ? { status: 200, body: codeBody(secrets) }
                : {
                    status: 200,
                    body: { access_token: secrets.accessToken, token_type: "bearer" },
                  },
          );
          const program = Effect.gen(function* () {
            const items = yield* flowItems(drawn.options);
            const last = items.at(-1);

            if (last?._tag !== "LoggedIn") return yield* Effect.die("no token was given");

            return yield* GitHub.call(GetUser, {}, { token: last.tokens.accessToken });
          });
          const exit: Exit.Exit<{ readonly login: string }, Failure> = yield* live(
            program,
            login,
            settingsFor(web, api),
            client.layer,
          );
          const call = client.seen().at(-1);

          expect(exit, name).toEqual(Exit.succeed({ login: "octocat" }));
          expect(call?.url, name).toBe(`${api}/user`);
          expect(call?.headers["authorization"], name).toBe(`Bearer ${secrets.accessToken}`);
          expect(
            client
              .seen()
              .slice(0, -1)
              .every((one) => one.url.startsWith(`${web}/`)),
            `${name}: the device requests to web-url`,
          ).toBe(true);
        }
      }),
    { arbitrary: { seed: SEED, runs: 20 } },
  );
});
