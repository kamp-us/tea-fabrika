// T1 to T3 and T22, the narrowed installation token as one operation (`@kalfa/github/AccessToken`): what the ask sends and as
// whom, what the answer gives, that the token is Redacted the moment it is read, and that it is read even when the rest of the
// answer is not. Each runs the real `GitHub.call` over the stand-in
// service of GitHub.test-support.ts, which answers in GitHub's own JSON. Nothing reaches the network.
import { inspect } from "node:util";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, DateTime, Effect, Exit, Redacted } from "effect";
import { AccessToken, read } from "./AccessToken.ts";
import { between, failure, json, observed, reachable, SEED, tokenForms, word } from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import { drawn, markerOf, narrowings, TOKEN_ROUTE } from "./Login.test-support.ts";

const RUNS = { arbitrary: { seed: SEED, runs: 100 } } as const;

// GitHub's answer to a token ask, drawn: the token, the instant it ends, the permissions as GitHub writes them (a key no
// Schema of ours names among them), the selection, and the repositories.
const answers = Arbitrary.all({
  marker: word,
  length: between(0, 2000),
  // Whole seconds from 2001 to 2286: GitHub writes `expires_at` with no fraction.
  seconds: between(1_000_000_000, 9_999_999_999),
  offset: between(0, 2),
  levels: Arbitrary.array(Arbitrary.all({ name: word, level: word }), { maxLength: 6 }),
  selection: between(0, 2),
  names: Arbitrary.array(word, { maxLength: 4 }),
});

type Drawn = typeof answers extends Arbitrary.Arbitrary<infer A> ? A : never;

/** `expires_at` as GitHub may write the same instant: in UTC, at +02:00, and at -05:30. */
const written = (seconds: number, offset: number): string => {
  const at = DateTime.makeUnsafe(seconds * 1000);
  const minutes = [0, 120, -330][offset] ?? 0;
  const shifted = DateTime.toDateUtc(DateTime.makeUnsafe(seconds * 1000 + minutes * 60_000))
    .toISOString()
    .replace(/\.\d{3}Z$/u, "");
  const sign = minutes < 0 ? "-" : "+";
  const zone = `${sign}${String(Math.floor(Math.abs(minutes) / 60)).padStart(2, "0")}:${String(Math.abs(minutes) % 60).padStart(2, "0")}`;

  return minutes === 0 ? DateTime.formatIso(at).replace(/\.\d{3}Z$/u, "Z") : `${shifted}${zone}`;
};

/** The JSON GitHub sends for a draw: the parts it may leave out are left out by the draw's choice. */
const body = (draw: Drawn) => ({
  token: `ghs_${markerOf(draw.marker, draw.length)}`,
  expires_at: written(draw.seconds, draw.offset),
  permissions: { metadata: "read", ...Object.fromEntries(draw.levels.map(({ name, level }) => [name, level])) },
  ...(draw.selection === 2 ? {} : { repository_selection: draw.selection === 0 ? "all" : "selected" }),
  ...(draw.names.length === 0
    ? {}
    : {
        repositories: draw.names.map((name, index) => ({ id: index + 1, name, full_name: `o/${name}`, private: true })),
      }),
  // A field GitHub sends that the route does not read.
  has_multiple_single_files: false,
});

describe("T1, the ask", () => {
  // Plant: send the payload with `null` for a part left out (every mix but "both" goes red); declare the route `auth: "login"`
  // (the App line goes red).
  it.effect.prop(
    "a token ask sends one request to the token route, as the App, with the installation id in the path, and a body that holds exactly the repositories and permissions given: a part left out is not sent, never as null",
    { draw: drawn },
    ({ draw }) =>
      Effect.gen(function* () {
        for (const narrowing of narrowings(draw)) {
          const payload = {
            ...(narrowing.repositories === undefined ? {} : { repositories: narrowing.repositories }),
            ...(narrowing.permissions === undefined ? {} : { permissions: narrowing.permissions }),
          };

          const run = yield* observed(
            GitHub.call(AccessToken, { params: { installation_id: draw.installationId }, payload }),
            () => json({ token: "ghs_x", expires_at: "2030-01-01T00:00:00Z" }, 201),
          );

          expect(Exit.isSuccess(run.exit), `${narrowing.name}: the call succeeds`).toBe(true);
          expect(run.requests.length, `${narrowing.name}: one request`).toBe(1);

          const [request] = run.requests;

          expect(request?.route, `${narrowing.name}: the token route`).toBe(TOKEN_ROUTE);
          expect(request?.auth._tag, `${narrowing.name}: sent as the App`).toBe("App");
          expect(request?.path, `${narrowing.name}: the installation in the path`).toBe(
            `/app/installations/${draw.installationId}/access_tokens`,
          );
          expect(request?.body, `${narrowing.name}: exactly the parts given`).toEqual(payload);
          expect(
            Object.values(request?.body ?? {}).filter((value) => value === null),
            `${narrowing.name}: no null`,
          ).toEqual([]);
        }
      }),
    RUNS,
  );
});

describe("T2, the answer", () => {
  // Plant: read `token` as a plain `Schema.String` (the Redacted line goes red); read `permissions` as `Login.Permissions` (a
  // drawn key no Schema names is dropped, red); read `expires_at` as text (the instant line goes red).
  it.effect.prop(
    "the answer gives the token as a Redacted of GitHub's text, expires_at as the instant GitHub wrote in any offset, and GitHub's own permissions, repository selection and repositories, each there exactly when GitHub sent it",
    { draw: answers },
    ({ draw }) =>
      Effect.gen(function* () {
        const sent = body(draw);
        const run = yield* observed(
          GitHub.call(AccessToken, { params: { installation_id: 678 }, payload: {} }).pipe(Effect.flatMap(read)),
          () => json(sent, 201),
        );

        expect(Exit.isSuccess(run.exit), "the call and its read succeed").toBe(true);

        if (Exit.isFailure(run.exit)) {
          return;
        }

        const given = run.exit.value;

        expect(Redacted.isRedacted(given.token), "the token is Redacted").toBe(true);
        expect(Redacted.value(given.token), "and is GitHub's text").toBe(sent.token);
        expect(DateTime.toEpochMillis(given.expires_at), "the instant GitHub wrote").toBe(draw.seconds * 1000);
        expect(given.permissions, "GitHub's permissions, whole").toEqual(sent.permissions);
        expect(given.repository_selection, "the selection, when sent").toBe(sent.repository_selection);
        expect(
          given.repositories?.map((each) => each.full_name),
          "the repositories, when sent",
        ).toEqual(sent.repositories?.map((each) => each.full_name));
      }),
    RUNS,
  );
});

describe("T3, the token never shows", () => {
  // Plant: read `token` as a plain `Schema.String` (every form of the token is found in the answer's text).
  it.effect.prop(
    "no form of the token is in the answer's text, its JSON or Node's inspect of it, and of what read gives",
    { draw: answers },
    ({ draw }) =>
      Effect.gen(function* () {
        const sent = body(draw);
        const run = yield* observed(GitHub.call(AccessToken, { params: { installation_id: 678 }, payload: {} }), () =>
          json(sent, 201),
        );

        expect(Exit.isSuccess(run.exit), "the call succeeds").toBe(true);

        if (Exit.isFailure(run.exit)) {
          return;
        }

        const answer = yield* read(run.exit.value);
        const texts = [run.exit.value, answer].flatMap((value) => [
          String(value),
          JSON.stringify(value),
          inspect(value, { depth: null }),
        ]);

        expect(
          tokenForms(sent.token).filter((form) => texts.some((text) => text.includes(form))),
          "no form of the token",
        ).toEqual([]);
      }),
    RUNS,
  );

  it("type: a token ask takes no per-call token, since it goes as the App", () => {
    // type: the route's auth decides what a call takes; no input is drawn.
    const ask = () =>
      // @ts-expect-error a route declared auth: "app" takes no token
      GitHub.call(AccessToken, { params: { installation_id: 1 }, payload: {} }, { token: Redacted.make("t") });

    expect(typeof ask).toBe("function");
  });
});

/** A drawn answer with one key left out. */
const leftOut = (sent: ReturnType<typeof body>, key: string): object =>
  Object.fromEntries(Object.entries(sent).filter(([each]) => each !== key));

/** GitHub's 201 with a changed answer: JSON of any shape, which `json` does not take. */
const changed = (value: object): GitHub.Reply => ({
  status: 201,
  headers: { "content-type": "application/json; charset=utf-8" },
  body: JSON.stringify(value),
});

/** (ud1) to (ud8): one detail of the answer that does not read, while its token does. */
const unreadDetails: ReadonlyArray<readonly [label: string, change: (sent: ReturnType<typeof body>) => object]> = [
  ["(ud1) expires_at soon", (sent) => ({ ...sent, expires_at: "soon" })],
  ["(ud2) expires_at empty", (sent) => ({ ...sent, expires_at: "" })],
  ["(ud3) expires_at absent", (sent) => leftOut(sent, "expires_at")],
  ["(ud4) expires_at a number", (sent) => ({ ...sent, expires_at: 5 })],
  ["(ud5) repository_selection some", (sent) => ({ ...sent, repository_selection: "some" })],
  ["(ud6) repositories a text", (sent) => ({ ...sent, repositories: "o/x" })],
  [
    "(ud7) a repository whose id is text",
    (sent) => ({ ...sent, repositories: [{ id: "1", name: "x", full_name: "o/x" }] }),
  ],
  ["(ud8) single_file a number", (sent) => ({ ...sent, single_file: 7 })],
];

/** (ut1) to (ut4): a token that is not text. */
const textless: ReadonlyArray<readonly [label: string, change: (sent: ReturnType<typeof body>) => object]> = [
  ["(ut1) token absent", (sent) => leftOut(sent, "token")],
  ["(ut2) token a number", (sent) => ({ ...sent, token: 7 })],
  ["(ut3) token null", (sent) => ({ ...sent, token: null })],
  ["(ut4) token an object holding the token", (sent) => ({ ...sent, token: { held: sent.token } })],
];

describe("T22, the token reads apart from the rest", () => {
  // Plant: the route's answer stays `Answer` ((ud) red: the call fails); `read` fills a default for a bad `expires_at` ((ud1) red);
  // `read` fails with `side: "input"` ((ud) red); `Issued` reads `token` as `Unknown` ((ut2) red: the call succeeds).
  it.effect.prop(
    "T22 test: the token reads whatever else GitHub's answer holds: for each detail that does not read, (ud1) to (ud8), the call gives the token, Redacted and GitHub's text, and read fails GitHubError of the token route with an Undecodable answer, with no form of the token in its text, its JSON, Node's inspect, its cause's inspect or any text its properties reach; for each token that is not text, (ut1) to (ut4), the call itself fails Undecodable answer; a readable answer reads to what T2 says",
    { draw: answers },
    ({ draw }) =>
      Effect.gen(function* () {
        const sent = body(draw);
        const ask = GitHub.call(AccessToken, { params: { installation_id: 678 }, payload: {} });

        for (const [label, change] of unreadDetails) {
          const run = yield* observed(ask, () => changed(change(sent)));

          expect(Exit.isSuccess(run.exit), `${label}: the call succeeds`).toBe(true);

          if (Exit.isFailure(run.exit)) {
            continue;
          }

          const issued = run.exit.value;

          expect(Redacted.isRedacted(issued.token), `${label}: the token is Redacted`).toBe(true);
          expect(Redacted.value(issued.token), `${label}: and is GitHub's text`).toBe(sent.token);

          const error = failure(yield* Effect.exit(read(issued)));

          expect(
            [
              error?._tag,
              error?.operation,
              error?.reason._tag,
              error?.reason._tag === "Undecodable" && error.reason.side,
            ],
            `${label}: read fails as the call did before`,
          ).toEqual(["GitHubError", TOKEN_ROUTE, "Undecodable", "answer"]);

          const texts = [
            String(error),
            JSON.stringify(error),
            inspect(error, { depth: null }),
            inspect(error?.reason.cause, { depth: null }),
            ...(error === undefined ? [] : reachable(error)),
          ];

          expect(
            tokenForms(sent.token).filter((form) => texts.some((text) => text.includes(form))),
            `${label}: no form of the token in read's failure`,
          ).toEqual([]);
        }

        for (const [label, change] of textless) {
          const run = yield* observed(ask, () => changed(change(sent)));
          const error = failure(run.exit);

          expect(
            [
              error?._tag,
              error?._tag === "GitHubError" && error.reason._tag,
              error?._tag === "GitHubError" && error.reason._tag === "Undecodable" && error.reason.side,
            ],
            `${label}: the call fails Undecodable answer`,
          ).toEqual(["GitHubError", "Undecodable", "answer"]);
        }

        const run = yield* observed(ask, () => json(sent, 201));

        expect(Exit.isSuccess(run.exit), "readable: the call succeeds").toBe(true);

        if (Exit.isSuccess(run.exit)) {
          const answer = yield* read(run.exit.value);

          expect(Redacted.value(answer.token), "readable: the same token").toBe(sent.token);
          expect(DateTime.toEpochMillis(answer.expires_at), "readable: the instant GitHub wrote").toBe(
            draw.seconds * 1000,
          );
        }
      }),
    RUNS,
  );
});
