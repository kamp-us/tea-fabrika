// G1 to G7, G9 and G11: the GitHub site, `@kalfa/identity/github`, over a scripted GitHub on `@kalfa/github/test`'s fake. G1 and G2 run the laws every
// `Accounts` adapter passes and the link laws on it; G3 to G6 and G11 run the classes (a) to (o) and (q) of the plans in every run, each under a
// drawn client id (p); G7 reads the one route it declares. Nothing calls the real GitHub, and the flow's polls go out on a clock that skips ahead, so no law waits in real time.
import { describe, expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Option, Predicate, Redacted, Schema, Stream } from "effect";

import { displays, secretForms, showsAny, spanText } from "./Accounts.test-support.ts";
import { Accounts, type Authorizing } from "./Accounts.ts";
import {
  codeAnswer,
  DENIED,
  type Drawn,
  EXPIRED,
  expiring,
  lasting,
  LIMITED,
  noAnswer,
  PENDING,
  type Plan,
  plan,
  type Reply,
  said,
  ScriptedGitHub,
  SERVER_ERROR,
  SLOW_DOWN,
  texture,
  userAnswer,
  accountsFor,
  subject,
} from "./GitHubAccounts.test-support.ts";
import * as GitHubAccounts from "./GitHubAccounts.ts";
import * as Root from "./index.ts";
import { SEED, watched } from "./Keys.test-support.ts";
import * as Test from "./Test.ts";

// G1. Plants: map `Expired` to `denied` (AC2 red); answer `id + 1` (AC1 red); put the token on the span (AC5 red).
// scenario: one call of `accounts` on the GitHub site; the suite carries the generated laws.
Test.accounts("github", subject, { runs: 10, timeout: 60_000 });

// G2. Plant: answer the id a module-level `let` kept from the last run (LK1 red).
// scenario: one call of `linkLaws` on the GitHub site; the suite carries the generated laws.
Test.linkLaws("github", subject, { runs: 5, timeout: 120_000 });

const run = { arbitrary: { runs: 10, seed: SEED }, timeout: 60_000 };

/** The attribute that says what GitHub refused our app with. */
const REFUSED = "kalfa.github.refused";

/** How long a code lasts in a law's plan: long enough that a one-minute rate limit is no expiry. */
const LONG = 900;

/** What one run of the site did: every value, how it ended, every span (its name, attributes and whole text), every log line, and what GitHub saw. */
interface Ran {
  readonly values: ReadonlyArray<Authorizing>;
  readonly exit: Exit.Exit<void, unknown>;
  readonly spans: ReadonlyArray<{
    readonly name: string;
    readonly attributes: ReadonlyMap<string, unknown>;
    readonly text: string;
  }>;
  readonly logs: ReadonlyArray<string>;
  readonly users: ReadonlyArray<string>;
}

/** One run of `authorize` on a new GitHub site for the drawn client id, with `each` queued. */
const authorizeOnce = (drawn: Drawn, each: Plan) =>
  Effect.gen(function* () {
    const values: Array<Authorizing> = [];
    const watching = yield* watched(
      Effect.gen(function* () {
        yield* plan(each);

        const accounts = yield* Accounts;

        yield* Stream.runForEach(accounts.authorize, (value) =>
          Effect.sync(() => values.push(value)),
        );
      }),
    );
    const seen = yield* ScriptedGitHub.use((github) => github.seen);

    return {
      values,
      exit: watching.exit,
      spans: watching.spans.map((span) => ({
        name: span.name,
        attributes: span.attributes,
        text: spanText(span),
      })),
      logs: watching.logs,
      users: seen.users.map((auth) =>
        auth._tag === "Token" ? `Token ${Redacted.value(auth.token)}` : auth._tag,
      ),
    } satisfies Ran;
  }).pipe(Effect.provide(accountsFor(drawn.clientId)));

/** How a run ended, as plain data: `ended`, `died`, or the failure's tag, site and reason. */
const endOf = (exit: Exit.Exit<void, unknown>): unknown => {
  if (Exit.isSuccess(exit)) {
    return "ended";
  }

  return Option.match(Cause.findErrorOption(exit.cause), {
    onNone: () => (Cause.hasDies(exit.cause) ? "died" : `stopped: ${Cause.pretty(exit.cause)}`),
    onSome: (error) =>
      Predicate.hasProperty(error, "_tag") &&
      Predicate.hasProperty(error, "site") &&
      Predicate.hasProperty(error, "reason")
        ? { _tag: error._tag, site: error.site, reason: error.reason }
        : "failed otherwise",
  });
};

/** The code answer of a draw. */
const codeOf = (drawn: Drawn, expiresIn = LONG): Reply =>
  codeAnswer(drawn.deviceCode, drawn.userCode, expiresIn);

/** `k` pending polls, as drawn. */
const pendingOf = (drawn: Drawn): ReadonlyArray<Reply> =>
  Array.from({ length: drawn.pendings }, () => PENDING);

/** (d) The ids every run reaches: 1, 2^53 - 1, and the drawn one. */
const idsOf = (drawn: Drawn): ReadonlyArray<number> => [1, Number.MAX_SAFE_INTEGER, drawn.id];

/** A named case of a class: its plan. */
interface Case {
  readonly cls: string;
  readonly plan: Plan;
}

/** (a) to (d), through (n): each id with a lasting and an expiring token, after k pendings and a slow-down. */
const authorizing = (drawn: Drawn): ReadonlyArray<Case & { readonly id: number }> =>
  idsOf(drawn).flatMap((id) =>
    [
      { cls: "(a) lasting", token: lasting(drawn.access) },
      { cls: "(b) expiring", token: expiring(drawn.access, drawn.refresh) },
    ].map(({ cls, token }) => ({
      cls: `${cls}, (c) ${drawn.pendings} pending and a slow-down, (d) id ${id}`,
      id,
      plan: {
        code: codeOf(drawn),
        polls: [...pendingOf(drawn), SLOW_DOWN, token],
        user: userAnswer(id),
        accessToken: drawn.access,
      },
    })),
  );

/** The three steps a refusal of GitHub's can come at, each a plan that gets there and then answers `reply`. */
const atEachStep = (
  drawn: Drawn,
  reply: Reply,
): ReadonlyArray<Case & { readonly shown: boolean }> => [
  {
    cls: "the code request",
    shown: false,
    plan: { code: reply, polls: [], user: userAnswer(drawn.id) },
  },
  {
    cls: "a poll",
    shown: true,
    plan: { code: codeOf(drawn), polls: [...pendingOf(drawn), reply], user: userAnswer(drawn.id) },
  },
  {
    cls: "GET /user",
    shown: true,
    plan: {
      code: codeOf(drawn),
      polls: [...pendingOf(drawn), lasting(drawn.access)],
      user: reply,
      accessToken: drawn.access,
    },
  },
];

/** (e) to (j): each with the failure it must end with, and whether a show came first. */
const refusing = (drawn: Drawn) => [
  {
    cls: "(e) denied",
    shown: true,
    end: { tag: "NotAuthorized", reason: "denied" },
    plan: { code: codeOf(drawn), polls: [...pendingOf(drawn), DENIED], user: userAnswer(drawn.id) },
  },
  {
    cls: "(f) expired_token",
    shown: true,
    end: { tag: "NotAuthorized", reason: "expired" },
    plan: {
      code: codeOf(drawn),
      polls: [...pendingOf(drawn), EXPIRED],
      user: userAnswer(drawn.id),
    },
  },
  {
    cls: `(g) pending until the code runs out after ${drawn.expiresIn} s`,
    shown: true,
    end: { tag: "NotAuthorized", reason: "expired" },
    plan: { code: codeOf(drawn, drawn.expiresIn), polls: [PENDING], user: userAnswer(drawn.id) },
  },
  ...atEachStep(drawn, SERVER_ERROR).map((each) => ({
    ...each,
    cls: `(h) a 5xx at ${each.cls}`,
    end: { tag: "AccountsUnavailable", reason: "unreachable" },
  })),
  ...atEachStep(drawn, noAnswer).map((each) => ({
    ...each,
    cls: `(i) no answer at ${each.cls}`,
    end: { tag: "AccountsUnavailable", reason: "unreachable" },
  })),
  ...atEachStep(drawn, LIMITED).map((each) => ({
    ...each,
    cls: `(j) a 429 at ${each.cls}`,
    end: { tag: "AccountsUnavailable", reason: "rateLimited" },
  })),
];

/** GitHub's own words, which hold the drawn access token and client id and must go nowhere. */
const secretWords = (drawn: Drawn): string =>
  `token ${drawn.access} for client ${drawn.clientId} is not allowed`;

/** An OAuth error of GitHub's with no description, and with one that holds secrets, each with what a case's name says of it. */
const describedOf = (
  drawn: Drawn,
  error: string,
): ReadonlyArray<{ readonly note: string; readonly body: Schema.Json }> => [
  { note: "", body: { error } },
  { note: ", with a description", body: { error, error_description: secretWords(drawn) } },
];

/** A case where GitHub says no to our app itself: the reason it must end with, whether a show came first, and the word its span must hold. */
interface Refusal extends Case {
  readonly reason: "switchedOff" | "unknownApp" | "unexpected";
  readonly shown: boolean;
  readonly word: string;
}

/** (k), (k2), (l), (m), (o) and (q): GitHub says no to our app itself, or answers in a way the adapter does not read. */
const appRefusing = (drawn: Drawn): ReadonlyArray<Refusal> => [
  ...(
    [
      ["device_flow_disabled", "switchedOff"],
      ["incorrect_client_credentials", "unknownApp"],
    ] as const
  ).flatMap(([error, reason]) =>
    [200, 400].flatMap((status) =>
      describedOf(drawn, error).map(({ note, body }) => ({
        cls: `(k) ${error} at ${status} on the code request${note}`,
        reason,
        shown: false,
        word: error,
        plan: {
          code: said(body, status),
          polls: [],
          user: userAnswer(drawn.id),
        },
      })),
    ),
  ),
  ...(
    [
      ["incorrect_client_credentials", "unknownApp"],
      ["unsupported_grant_type", "unexpected"],
      ["incorrect_device_code", "unexpected"],
    ] as const
  ).flatMap(([error, reason]) =>
    describedOf(drawn, error).map(({ note, body }) => ({
      cls: `(k2) ${error} on a poll after ${drawn.pendings} pending${note}`,
      reason,
      shown: true,
      word: error,
      plan: {
        code: codeOf(drawn),
        polls: [...pendingOf(drawn), said(body)],
        user: userAnswer(drawn.id),
      },
    })),
  ),
  ...(
    [
      [401, "Bad credentials"],
      [403, "Resource not accessible by integration"],
      [404, "Not Found"],
    ] as const
  ).map(([status, message]) => ({
    cls: `(l) GET /user answers ${status}`,
    reason: "unexpected" as const,
    shown: true,
    word: "ClientError",
    plan: {
      code: codeOf(drawn),
      polls: [lasting(drawn.access)],
      // GitHub's words quote the token: this failure comes after the flow has given it.
      user: said({ message: `${message}: ${drawn.access}` }, status),
      accessToken: drawn.access,
    },
  })),
  ...[0, -1, 2 ** 53, 1.5, String(drawn.id)].map((id) => ({
    cls: `(m) GET /user answers the id ${JSON.stringify(id)}`,
    reason: "unexpected" as const,
    shown: true,
    word: "Undecodable",
    plan: {
      code: codeOf(drawn),
      polls: [lasting(drawn.access)],
      user: userAnswer(id),
      accessToken: drawn.access,
    },
  })),
  // A code that holds the token is never a plain word, however the draw shrinks: a token of lowercase letters alone would be one.
  ...[
    { error: `Bearer ${drawn.access}`, note: "one that holds the access token" },
    {
      error: `bad_code for ${drawn.access}`,
      note: "one that starts with a plain word and then holds the access token",
    },
    { error: "Bad Code", note: "Bad Code" },
  ].map(({ error, note }) => ({
    cls: `(o) an OAuth code that is no plain word on the code request: ${note}`,
    reason: "unexpected" as const,
    shown: false,
    word: "ClientError",
    plan: { code: said({ error }), polls: [], user: userAnswer(drawn.id) },
  })),
  // GitHub's REST words at each step, a secret in every field: its errors come as a list of objects or as a text.
  ...[
    { form: "a list of objects", errors: [{ resource: "App", message: secretWords(drawn) }] },
    { form: "a text", errors: secretWords(drawn) },
  ].flatMap(({ form, errors }) =>
    atEachStep(
      drawn,
      said(
        {
          message: secretWords(drawn),
          documentation_url: `https://docs.github.com/?token=${drawn.access}`,
          errors,
        },
        422,
      ),
    ).map((each) => ({
      ...each,
      cls: `(q) a 422 at ${each.cls}, its errors ${form}`,
      reason: "unexpected" as const,
      word: "ClientError",
    })),
  ),
];

describe("the GitHub site", () => {
  // G3. Plants: call GetUser with no token (the fake answers 401, the run dies); for (b), send the refresh token; wrap the flow in a 10-second timeout.
  it.effect.prop(
    "G3 authorized: for a lasting and an expiring token, after k pending polls and a slow-down, and for the ids 1, 2^53 - 1 and one between, the stream gives one show of the user code and GitHub's address, then one authorized of { site: github, id }, and GET /user went once, with the access token",
    { drawn: texture },
    ({ drawn }) =>
      Effect.gen(function* () {
        for (const { cls, id, plan: each } of authorizing(drawn)) {
          const ran = yield* authorizeOnce(drawn, each);

          expect(endOf(ran.exit), `${cls}: it ends`).toBe("ended");
          expect(
            ran.values.map((value) =>
              value._tag === "show"
                ? { show: Redacted.value(value.code), address: value.address }
                : { authorized: { ...value.account } },
            ),
            `${cls}: one show, then one authorized`,
          ).toEqual([
            { show: drawn.userCode, address: "https://github.com/login/device" },
            { authorized: { site: GitHubAccounts.site, id } },
          ]);
          expect(ran.users, `${cls}: GET /user once, with the access token`).toEqual([
            `Token ${drawn.access}`,
          ]);
        }
      }),
    run,
  );

  // G4. Plants: log the access token in `step`; put the token on the span before the call; for (b), log the refresh token; in the scripted GitHub's
  // no-answer branch, log the request's device code; annotate the span with the client id; log GitHub's description (`reason.message`, which (k), (k2),
  // (l) and (q) draw to hold the token); write `reason.errors` raw on the span ((o)'s token reaches it); drop the `$` of `PLAIN`
  // ((o)'s code that starts with a plain word reaches it); put GitHub's description on `@kalfa/github`'s `github.call` span; end
  // `@kalfa/github`'s `github.deviceFlow` span with `Stream.withSpan`, which keeps the whole failure ((k), (k2), (l), (o) and (q) red).
  it.effect.prop(
    "G4 no token, code or client id escapes: in every class (a) to (q), the access token, the refresh token, the device code and the client id, whole, encoded or any 12 characters, are in no span, log line, value or failure however it is shown, GitHub's own words holding one included; the user code is in no span or log line",
    { drawn: texture },
    ({ drawn }) =>
      Effect.gen(function* () {
        const cases: ReadonlyArray<Case> = [
          ...authorizing(drawn),
          ...refusing(drawn),
          ...appRefusing(drawn),
        ];
        const secrets = [drawn.access, drawn.refresh, drawn.deviceCode, drawn.clientId].flatMap(
          secretForms,
        );

        for (const { cls, plan: each } of cases) {
          const ran = yield* authorizeOnce(drawn, each);
          const failures = Exit.isFailure(ran.exit)
            ? [...displays(Cause.squash(ran.exit.cause)), Cause.pretty(ran.exit.cause)]
            : [];
          const texts = ran.spans.map(({ text }) => text);

          expect(
            showsAny(
              [...texts, ...ran.logs, ...ran.values.flatMap(displays), ...failures],
              secrets,
            ),
            `${cls}: no token, device code or client id`,
          ).toEqual([]);
          expect(
            showsAny([...texts, ...ran.logs], [drawn.userCode]),
            `${cls}: no user code`,
          ).toEqual([]);
        }
      }),
    run,
  );

  // G5. Plants: map `RateLimited` to `unreachable`; map `Unavailable` to a defect; map `ServerError` to `rateLimited`; the old map, `Effect.die` on a
  // `ClientError` (dies); compare `reason.message` in place of `reason.errors` (every refusal `unexpected`); map `incorrect_client_credentials` to
  // `switchedOff`.
  it.effect.prop(
    "G5 refusals: access_denied fails NotAuthorized denied; expired_token and a code that runs out fail NotAuthorized expired; a 5xx or no answer at the code request, a poll or GET /user fails AccountsUnavailable unreachable, and a 429 there AccountsUnavailable rateLimited; device_flow_disabled on the code request, at 200 or 400, with a description or none, fails AppRefused switchedOff, and incorrect_client_credentials there or on a poll AppRefused unknownApp; unsupported_grant_type or incorrect_device_code on a poll, a 401, 403 or 404 on GET /user, a 422 in REST words at the code request, a poll or GET /user, an id that is no account, and an OAuth code that is no plain word fail AppRefused unexpected; each with site github, after one show when it came at a poll or GET /user and with none when it came at the code request, and never an authorized",
    { drawn: texture },
    ({ drawn }) =>
      Effect.gen(function* () {
        const cases = [
          ...refusing(drawn),
          ...appRefusing(drawn).map((each) => ({
            ...each,
            end: { tag: "AppRefused", reason: each.reason },
          })),
        ];

        for (const { cls, shown, end, plan: each } of cases) {
          const ran = yield* authorizeOnce(drawn, each);

          expect(endOf(ran.exit), `${cls}: the failure`).toEqual({
            _tag: end.tag,
            site: GitHubAccounts.site,
            reason: end.reason,
          });
          expect(
            ran.values.map((value) => value._tag),
            `${cls}: ${shown ? "one show" : "no show"}, and no authorized`,
          ).toEqual(shown ? ["show"] : []);
        }
      }),
    run,
  );

  // G6. Plant: keep `Effect.die` for `Undecodable` ((m) dies).
  it.effect.prop(
    "G6 the GitHub site never dies: across every class (a) to (q), under a drawn client id, no run ends in a defect, and no run that GitHub refused gives an authorized",
    { drawn: texture },
    ({ drawn }) =>
      Effect.gen(function* () {
        const cases: ReadonlyArray<Case & { readonly refused: boolean }> = [
          ...authorizing(drawn).map((each) => ({ ...each, refused: false })),
          ...refusing(drawn).map((each) => ({ ...each, refused: true })),
          ...appRefusing(drawn).map((each) => ({ ...each, refused: true })),
        ];

        for (const { cls, refused, plan: each } of cases) {
          const ran = yield* authorizeOnce(drawn, each);

          expect(endOf(ran.exit), `${cls}: no defect`).not.toBe("died");
          expect(
            Exit.isFailure(ran.exit) && Cause.hasDies(ran.exit.cause),
            `${cls}: nothing died`,
          ).toBe(false);

          if (refused) {
            expect(
              ran.values.filter((value) => value._tag === "authorized"),
              `${cls}: no authorized`,
            ).toEqual([]);
          }
        }
      }),
    run,
  );

  // G11. Plants: write `"refused"` for every case; skip the plain-word check, or drop the `$` of `PLAIN` ((o)'s token lands on the span, and G4 is
  // red too); annotate on success.
  it.effect.prop(
    "G11 the span says what GitHub refused with: each run GitHub refused our app in, (k), (k2), (l), (m), (o) and (q), has kalfa.github.refused on its identity.authorize span: the OAuth code for (k) and (k2), ClientError for (l), (o) and (q), Undecodable for (m); no run of (a) to (j) has it on any span",
    { drawn: texture },
    ({ drawn }) =>
      Effect.gen(function* () {
        const refusedOf = (ran: Ran) =>
          ran.spans
            .filter(({ attributes }) => attributes.has(REFUSED))
            .map(({ name, attributes }) => ({ name, word: attributes.get(REFUSED) }));

        for (const { cls, word, plan: each } of appRefusing(drawn)) {
          const ran = yield* authorizeOnce(drawn, each);

          expect(refusedOf(ran), `${cls}: on the identity.authorize span`).toEqual([
            { name: "identity.authorize", word },
          ]);
        }

        for (const { cls, plan: each } of [...authorizing(drawn), ...refusing(drawn)]) {
          const ran = yield* authorizeOnce(drawn, each);

          expect(refusedOf(ran), `${cls}: on no span`).toEqual([]);
        }
      }),
    run,
  );

  // G7. Plants: add `login: Schema.String` to the Struct; read `id` with `Schema.Number` (G6 stays green on that one, since `Accounts.make` reads the id
  // again, so this law is the one that pins the route's own Schema).
  it("G7 scenario: the one route the site declares is GET /user, and it reads only the account's id, which refuses 0, -1, 2^53, 1.5 and a text and takes 1 and 2^53 - 1", () => {
    // scenario: one declaration at head; no generated input says what a route reads. The ids are (m)'s and (d)'s edges.
    const success = GitHubAccounts.GetUser.success;
    const reads = (id: unknown) =>
      success === undefined ? false : Option.isSome(Schema.decodeUnknownOption(success)({ id }));

    expect(GitHubAccounts.GetUser.route).toBe("GET /user");
    expect(Object.keys(success?.fields ?? {})).toEqual(["id"]);
    expect([0, -1, 2 ** 53, 1.5, "583231"].filter(reads), "the ids it refuses").toEqual([]);
    expect([1, Number.MAX_SAFE_INTEGER].filter(reads), "the ids it takes").toEqual([
      1,
      Number.MAX_SAFE_INTEGER,
    ]);
  });

  // G9, the /github half of P2: it lives here, in the entry point's own layer, since a core file may not import it. Plants: export a helper from
  // GitHubAccounts.ts; re-export `layer` from index.ts.
  it("G9 scenario: /github exports exactly GetUser, layer and site, and the root gives none of them", () => {
    // scenario: the entry point at head; no generated input says what a module exports.
    const github: ReadonlyArray<unknown> = Object.values(GitHubAccounts);

    expect(Object.keys(GitHubAccounts).toSorted(), "/github's three names").toEqual([
      "GetUser",
      "layer",
      "site",
    ]);
    expect(
      Object.values(Root).filter((each) => github.includes(each)),
      "the root gives none of /github's names",
    ).toEqual([]);
  });
});
