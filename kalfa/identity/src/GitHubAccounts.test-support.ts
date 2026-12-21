// What the laws of the GitHub site share: a scripted GitHub over `@kalfa/github/test`'s fake, the plans it answers from, the subject the shared account
// and link laws take, and a clock that skips ahead. Nothing here calls the real GitHub: every token, code and id is drawn or made up.
//
// A plan says what GitHub answers one run of the device flow: the code request, each poll (the last answer repeats), and `GET /user`, which answers only a
// request sent with the plan's own access token and gives every other one GitHub's 401. A reply is GitHub's JSON with a status, or no answer at all, which
// the scripted service gives as the live client would: a `GitHubError` whose reason is `Unavailable`.
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { Arbitrary, Clock, Context, Effect, Layer, Redacted, type Schema } from "effect";
import { TestClock } from "effect/testing";

import { accountNumber, tokenText } from "./Accounts.test-support.ts";
import type { AccountsSubject, Scripted } from "./AccountsTest.ts";
import * as GitHubAccounts from "./GitHubAccounts.ts";
import { between } from "./Keys.test-support.ts";

// ---- what GitHub answers

/**
 * One answer of GitHub: its JSON and status, or no answer at all.
 */
export type Reply =
  | { readonly _tag: "said"; readonly status: number; readonly body: Schema.Json }
  | { readonly _tag: "noAnswer" };

/** GitHub's JSON, with status 200 unless given. */
export const said = (body: Schema.Json, status = 200): Reply => ({ _tag: "said", status, body });

/** No answer: the connection failed. */
export const noAnswer: Reply = { _tag: "noAnswer" };

/** What GitHub answers one run of the device flow. */
export interface Plan {
  readonly code: Reply;
  /** The answer to each poll, in order; the last one repeats. */
  readonly polls: ReadonlyArray<Reply>;
  /** The answer to `GET /user`, given only to a request sent with `accessToken`. */
  readonly user: Reply;
  readonly accessToken?: string;
}

/** The address GitHub names for the person to type the code at. */
const ADDRESS = "https://github.com/login/device";

/** The client id every law's layer is built with: made up. */
const CLIENT_ID = "Iv1.0123456789abcdef";

/** The code answer: a device code, a user code, and how long they last, 5 seconds between polls. */
export const codeAnswer = (deviceCode: string, userCode: string, expiresIn: number): Reply =>
  said({
    device_code: deviceCode,
    user_code: userCode,
    verification_uri: ADDRESS,
    expires_in: expiresIn,
    interval: 5,
  });

export const PENDING = said({ error: "authorization_pending" });

export const SLOW_DOWN = said({ error: "slow_down", interval: 10 });

export const DENIED = said({ error: "access_denied" });

export const EXPIRED = said({ error: "expired_token" });

/** A 5xx, as GitHub says it. */
export const SERVER_ERROR = said({ message: "Service Unavailable" }, 503);

/** A 429: a rate limit, which the fake fails at once with `longestWait` of 0. */
export const LIMITED = said({ message: "API rate limit exceeded" }, 429);

/** A token that does not expire. */
export const lasting = (access: string): Reply =>
  said({ access_token: access, token_type: "bearer", scope: "" });

/** A token that expires, with its refresh token. */
export const expiring = (access: string, refresh: string): Reply =>
  said({
    access_token: access,
    expires_in: 28_800,
    refresh_token: refresh,
    refresh_token_expires_in: 15_811_200,
    token_type: "bearer",
    scope: "",
  });

/** `GET /user`'s answer for an account: the id beside fields the adapter never reads. */
export const userAnswer = (id: Schema.Json): Reply =>
  said({ login: "octocat", id, name: "The Octocat", email: null });

/** GitHub's answer to a request with no token it takes. */
const BAD_CREDENTIALS = said({ message: "Bad credentials" }, 401);

// ---- the scripted GitHub

/** What a scripted GitHub saw: the auth of each `GET /user`, in order. */
interface Seen {
  readonly users: ReadonlyArray<GitHub.Auth>;
}

/**
 * A scripted GitHub's control: queue what it answers next, and read what it saw.
 */
export class ScriptedGitHub extends Context.Service<
  ScriptedGitHub,
  {
    readonly plan: (plan: Plan) => Effect.Effect<void>;
    readonly seen: Effect.Effect<Seen>;
  }
>()("@kalfa/identity/test/ScriptedGitHub") {}

/** A request that got no answer, as the live client gives it. */
const unanswered = (operation: string) =>
  new GitHub.GitHubError({
    operation,
    reason: new GitHub.Unavailable({ mayHaveApplied: false, cause: new Error("no answer") }),
  });

/** The fake's route text for the one REST route the adapter reads. */
const USER_ROUTE = "GET /user";

/**
 * A new scripted GitHub for each build: the `GitHub` service, over `@kalfa/github/test`'s fake so its real reading runs, and its control.
 */
const scripted: Layer.Layer<GitHub.GitHub | ScriptedGitHub> = Layer.effectContext(
  Effect.gen(function* () {
    const queue: Array<Plan> = [];
    const users: Array<GitHub.Auth> = [];
    let current: Plan | undefined;
    let polls = 0;
    // The reply the fake gives next: set just before each request reaches it.
    let next: Reply = noAnswer;

    const replyOf = (reply: Reply) =>
      reply._tag === "said" ? { status: reply.status, body: reply.body } : { body: null };

    const fake = yield* Effect.provide(
      GitHub.GitHub.useSync((github) => github),
      GitHubTest.layer(
        [
          GitHubTest.answerDeviceFlow(() => replyOf(next)),
          {
            route: USER_ROUTE,
            reply: () => {
              const reply = replyOf(next);

              return {
                status: reply.status ?? 200,
                headers: { "content-type": "application/json; charset=utf-8" },
                body: JSON.stringify(reply.body),
              };
            },
          },
        ],
        { longestWait: "0 seconds" },
      ),
    );

    /** Sends through the fake with `reply` as its answer, or fails as no answer. */
    const through = <A>(
      reply: Reply,
      operation: string,
      send: Effect.Effect<A, GitHub.GitHubError | GitHub.RateLimited>,
    ) =>
      reply._tag === "noAnswer"
        ? Effect.fail(unanswered(operation))
        : Effect.andThen(
            Effect.sync(() => {
              next = reply;
            }),
            send,
          );

    const service: GitHub.GitHub["Service"] = {
      ...fake,
      send: (request) =>
        Effect.suspend(() => {
          if (request.route !== USER_ROUTE || current === undefined) {
            return fake.send(request);
          }

          users.push(request.auth);

          const auth = request.auth;
          const allowed =
            auth._tag === "Token" &&
            current.accessToken !== undefined &&
            Redacted.value(auth.token) === current.accessToken;

          return through(allowed ? current.user : BAD_CREDENTIALS, USER_ROUTE, fake.send(request));
        }),
      sendDeviceFlow: (request) =>
        Effect.suspend(() => {
          const send = fake.sendDeviceFlow;

          if (send === undefined) {
            return Effect.die("the fake has no device flow");
          }

          if (request._tag === "AskCode") {
            current = queue.shift();
            polls = 0;

            if (current === undefined) {
              return Effect.die(new Error("the scripted GitHub has no plan queued"));
            }

            return through(current.code, "POST /login/device/code", send(request));
          }

          const plan = current;

          if (plan === undefined) {
            return Effect.die(new Error("the scripted GitHub was polled with no plan"));
          }

          const reply = plan.polls[Math.min(polls, plan.polls.length - 1)] ?? noAnswer;

          polls++;

          return through(reply, "POST /login/oauth/access_token", send(request));
        }),
    };

    return Context.make(GitHub.GitHub, service).pipe(
      Context.add(
        ScriptedGitHub,
        ScriptedGitHub.of({
          plan: (plan) =>
            Effect.sync(() => {
              queue.push(plan);
            }),
          seen: Effect.sync(() => ({ users: [...users] })),
        }),
      ),
    );
  }),
);

// ---- the clock

/**
 * The `TestClock`, with each sleep moving it forward by the same length at once: the flow's polls go out with no real wait, and time still moves.
 */
const skipAhead: Layer.Layer<never> = Layer.effect(
  Clock.Clock,
  TestClock.testClockWith((clock) =>
    Effect.succeed<Clock.Clock>({ ...clock, sleep: (duration) => clock.adjust(duration) }),
  ),
);

// ---- the subject of the shared laws

/** How long a code lasts in a shared law's plan: long enough that a one-minute rate limit is no expiry. */
const LONG = 900;

/** The plan for a shared law's scripted answer. Each plan's device code and user code are made from its number. */
const planOf = (answer: Scripted, number: number): Plan => {
  const code = codeAnswer(`dc${number}x${"d".repeat(20)}`, `WDJB-${1000 + number}`, LONG);
  const refused = (polls: ReadonlyArray<Reply>): Plan => ({
    code,
    polls,
    user: userAnswer(1),
  });

  switch (answer._tag) {
    case "authorize":
      return {
        code,
        polls: [PENDING, lasting(answer.token)],
        user: userAnswer(answer.id),
        accessToken: answer.token,
      };
    case "deny":
      return refused([PENDING, DENIED]);
    case "expire":
      return refused([PENDING, EXPIRED]);
    case "unreachable":
      return { code: SERVER_ERROR, polls: [], user: userAnswer(1) };
    case "rateLimited":
      return refused([PENDING, LIMITED]);
    case "refuse":
      switch (answer.reason) {
        case "switchedOff":
          return { code: said({ error: "device_flow_disabled" }), polls: [], user: userAnswer(1) };
        case "unknownApp":
          return {
            code: said({ error: "incorrect_client_credentials" }),
            polls: [],
            user: userAnswer(1),
          };
        case "unexpected":
          return refused([PENDING, said({ error: "unsupported_grant_type" })]);
      }
  }
};

/**
 * The GitHub site for the App with this client id, over a scripted GitHub, with the clock that skips ahead: a new GitHub for each build.
 */
export const accountsFor = (clientId: string) =>
  GitHubAccounts.layer({ clientId }).pipe(
    Layer.provideMerge(scripted),
    Layer.provideMerge(skipAhead),
  );

const accounts = accountsFor(CLIENT_ID);

/** Queues a plan on the scripted GitHub. */
export const plan = (each: Plan) => ScriptedGitHub.use((github) => github.plan(each));

let planned = 0;

/**
 * The subject the shared account and link laws take: the GitHub site, each scripted answer made a plan of GitHub's own answers.
 */
export const subject: AccountsSubject<GitHub.GitHub | ScriptedGitHub, never> = {
  site: GitHubAccounts.site,
  accounts,
  script: (answer) =>
    Effect.suspend(() => {
      planned++;

      return plan(planOf(answer, planned));
    }),
};

// ---- the draws of the adapter's own laws

const CODE_LETTERS = [..."BCDFGHJKLMNPQRSTVWXZ"];

/** A user code as GitHub writes it: four letters, a dash, four letters. */
const userCodeText: Arbitrary.Arbitrary<string> = Arbitrary.array(
  between(0, CODE_LETTERS.length - 1),
  { minLength: 8, maxLength: 8 },
).pipe(
  Arbitrary.map((drawn) => {
    const letters = drawn.map((index) => CODE_LETTERS[index]).join("");

    return `${letters.slice(0, 4)}-${letters.slice(4)}`;
  }),
);

const CLIENT_LETTERS = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"];

/** (p) An App's client id as GitHub writes it: `Iv1.` and 16 letters and digits. */
const clientIdText: Arbitrary.Arbitrary<string> = Arbitrary.array(
  between(0, CLIENT_LETTERS.length - 1),
  { minLength: 16, maxLength: 16 },
).pipe(Arbitrary.map((drawn) => `Iv1.${drawn.map((index) => CLIENT_LETTERS[index]).join("")}`));

/**
 * What one run of the adapter's laws draws: the tokens, the codes, an id, how many polls are pending, how long a code lasts in (g), and the client id the
 * site is built with (p).
 */
export const texture = Arbitrary.all({
  clientId: clientIdText,
  access: tokenText,
  refresh: tokenText,
  deviceCode: tokenText,
  userCode: userCodeText,
  id: accountNumber,
  pendings: between(0, 3),
  expiresIn: between(10, 30),
});

export type Drawn = typeof texture extends Arbitrary.Arbitrary<infer A> ? A : never;
