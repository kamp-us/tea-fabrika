# Plan: ticket 2700, `@kalfa/github` brings in auth-app's two retries

Ticket https://github.com/kamp-us/tea-fabrika/issues/2700, part of job 1's map
https://github.com/kamp-us/tea-fabrika/issues/2659, found in review of https://github.com/kamp-us/tea-fabrika/pull/2688
(ticket https://github.com/kamp-us/tea-fabrika/issues/2661, plan `.kalfa/quests/github-app-login-PLAN.md`). Branch
`fabrikalfa/auth-app-retries`. Version: `kalfa/` (neither `next/` nor today's version). Product code changes in one file,
`kalfa/github/src/internal/login.ts`; the laws in `src/Login.test.ts` and `src/Login.test-support.ts`; prose in
`kalfa/github/README.md`.

**Said plainly first.** We log in through auth-app but never use its `hook`, so two of its retries are lost. This plan
copies both into our login service, with auth-app's own numbers and auth-app's own signing:

1. **Clock skew.** When GitHub turns down the App's JWT because our clock is off, sign it again on GitHub's clock (read
   from the reply's `date` header) and send it once more.
2. **A new token's first 401.** A token GitHub gave less than 5 seconds ago may not have reached all its servers yet. A
   401 then is sent again after 1 s, then 2 s, then 3 s..., while each try starts inside those 5 seconds.

We do not wire `auth.hook` itself; the reasons are under "Why not `auth.hook`". We reuse auth-app's parts instead: its
`timeDifference` option signs the second JWT, and its installation answer's `createdAt` starts the 5 seconds.

**No doubt above 20%.** Every call below is at 80% or more except the two span attributes (75%), which the lead can
drop without changing anything else.

```ts
// A sketch of the whole idea, in src/internal/login.ts. Names are the plan's; Effect API details are the builder's to check.
const service: GitHub.GitHub["Service"] = {
  poll: wire.poll,
  send: (request) =>
    GitHub.Auth.$match(request.auth, {
      // Sent with a JWT: one more send, signed on GitHub's clock, when GitHub refuses it for its time.
      App: () => asApp(request),
      Login: () => (login._tag === "App" ? asApp(request) : asInstallation(login, request)),
      // Sent with the installation token: again after 1 s, 2 s, 3 s..., on a 401 within 5 s of the token's making.
      Token: (auth) => wire.send({ ...request, auth }),
      None: (auth) => wire.send({ ...request, auth }),
    }),
};
```

## How others do it

- **auth-app's own way** (`@octokit/auth-app` 8.3.1, pinned exact in `pnpm-workspace.yaml`; read in
  `kalfa/github/node_modules/@octokit/auth-app/dist-src/`, and the same code in `dist-node/index.js`, which is what runs):
  - `hook.js` lines 7-15: three GitHub texts mean "your JWT's time is off": `'Expiration time' claim ('exp') is too far in
    the future`, `'Expiration time' claim ('exp') must be a numeric value representing the future time at which the
    assertion expires`, and `'Issued at' claim ('iat') must be an Integer representing the time that the assertion was
    issued`. They are matched against the error's message, which `@octokit/request` 10 builds from GitHub's `message`
    field (`fetch-wrapper.js` `toErrorMessage`), for any status of 400 or more.
  - `hook.js` lines 22-49: on a request signed with the App's JWT, if one of those texts comes back and the reply has a
    `date` header, `diff = floor((Date.parse(date) - Date.parse(new Date().toString())) / 1000)` (whole seconds, since
    `toString` drops the milliseconds), then `getAppAuthentication({ ...state, timeDifference: diff })` signs a new JWT
    and the request is sent once more. Whatever comes back then is the answer. The difference is not kept: the next
    request starts from the system clock again.
  - `get-app-authentication.js` lines 22-25: `timeDifference` makes the JWT's `now` `floor(Date.now() / 1000) +
    timeDifference`; 0 is the same as none. `universal-github-app-jwt` 2.2.2 `index.js` then sets `iat = now - 30` and
    `exp = iat + 600`.
  - `hook.js` lines 56-94, `sendRequestWithRetries`: a request sent with the installation token reads how long ago the
    token was made (`Date` minus its `createdAt`) at the start of each try. On a 401, if that was under 5,000 ms, it
    waits `retries × 1 s` (1 s, 2 s, 3 s...) and tries again; at 5,000 ms or more it throws. Any other status is thrown
    at once. Every try sends the same token.
  - `get-installation-authentication.js` line 106: `createdAt` is `new Date().toISOString()` when the token answer came;
    a cached token keeps the `createdAt` it was made with (`cache.js`), so a call 3 s after the login also gets retries.
  - `index.js` lines 34-49: `createAppAuth` takes `timeDifference` as an option and keeps it in `state`, where
    `getAppAuthentication` reads it.
- **GitHub's docs** ("Generating a JSON Web Token (JWT) for a GitHub App"): set `iat` 60 s in the past to allow for clock
  drift, and `exp` no more than 10 minutes ahead. GitHub answers 401 to a JWT outside that.
- **Effect** (effect 4.1.3, `node_modules/effect/AGENTS.md` "Working with DateTime" and "Working with Schedules", and the
  repo's `.kalfa/patterns/effect-state-and-time.md`): time comes from `Clock` (`DateTime.now`), never `Date` inside an
  Effect, so a law runs on `TestClock`; a repeat is a `Schedule` with `Effect.repeat`, never a hand loop with `sleep`.
  `Effect.repeat` takes `{ schedule, while }`, where `while` may be an Effect (`Effect.d.ts` `Repeat.Options`), and gives
  the last value. `Schedule.modifyDelay` reads `attempt` from the schedule's metadata (`Schedule.d.ts` `InputMetadata`).
- **Elm and OTP.** Neither has a client-side clock-skew rule; both keep a retry next to the one place that sends (Elm's
  effect manager, an OTP process that owns the connection). Here that place is the login service's `send`, under
  `call`, which is where auth-app's `hook` sits in Octokit too.

## What is settled, and what it decides here

Searched `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` for "skew", "clock", "retry",
"retries", "auth-app", "hook", "installation token", and read the hits.

| Settled                                                     | Where                                                                          | What it decides here                                                                                                      |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| auth-app logs us in, and clock skew is one reason to use it | decision 2655                                                                  | Use auth-app's behavior and its own signing (`timeDifference`), not our own JWT code                                      |
| Time comes from `Clock`; a repeat is a named `Schedule`     | `.kalfa/patterns/effect-state-and-time.md`, effect's `AGENTS.md`               | The 5 s window and the waits read `DateTime.now` and sleep through a `Schedule`; laws drive them with `TestClock`         |
| Reach for what Effect ships before a helper                 | `.kalfa/patterns/effect-reach-for-what-ships.md`                               | `Effect.repeat`, `Schedule.spaced`, `Schedule.modifyDelay`, `DateTime.make` (it reads an HTTP date: `hasZone` sees `GMT`) |
| auth-app's one request goes through our client              | 2661's plan and the README ("auth-app's one request goes through this client") | The token ask gets the skew resend because it goes through `service.send` as the App, like every other JWT request        |
| The package never logs or prints                            | README, "What this package never does"                                         | auth-app's `log.warn` lines are not copied; the facts go on the call's span instead                                       |
| `ClientError` holds GitHub's own words                      | README, "Errors"                                                               | After the last 401, the call fails with GitHub's own 401, not auth-app's rewritten message                                |

## Why not `auth.hook`

The owner rule is to use what auth-app already does first, so this was weighed first. Wiring the hook is not clean:

- **It decides who a request goes as by its URL, not by our route's `auth`.** It sends one of its 22 `/app...` paths
  (`requires-app-auth.js`) with the JWT and everything else with the installation token, and it overwrites
  `authorization` every time. An `auth: "none"` route (`GET /zen`) would go with the installation token, a call's own
  `token` would be replaced, and an App login could not send a login route at all (the hook throws "installationId option
  is required"). That breaks laws L1, L2 and L8 and the README's "Who each route goes as".
- **It wants Octokit's `request`, which our wire is not.** It calls `request.endpoint.merge(route, parameters)`, reads
  `request.endpoint.DEFAULTS.baseUrl`, calls `request.defaults({ baseUrl })`, and expects a failure thrown as a
  `RequestError` with `status`, `message` and `response.headers`. Our wire takes a filled path and answers a `Reply`.
  Making ours look like Octokit's means rebuilding `@octokit/endpoint`'s route parsing and `RequestError` around our wire:
  a wrapper, which the owner rules out.
- **Its waits are `setTimeout` and its clock is `new Date()`.** They run outside Effect: not interruptible, not seen by a
  span, and not moved by `TestClock`, so every retry law would wait for real (up to 6 s a case).
- **It writes `console.warn` on each retry** (`state.log.warn`, which `createAppAuth` points at `console.warn`), and this
  package never prints.

So we reuse auth-app's parts: `createAppAuth({ ..., timeDifference })` signs the second JWT exactly as the hook's
`getAppAuthentication({ ...state, timeDifference })` does, and the installation answer's `createdAt` starts the window.
The texts, the 5 s, the `retries × 1 s` waits and the "measure at the start of each try" rule are copied with a pointer to
the hook's lines, so a pin bump that changes them shows in one diff.

**A correction to a fact in the brief.** In Octokit, a direct `auth({ type: "installation" })` sends the token ask through
`state.request`, which is Octokit's hooked request, so it gets the skew retry. But when the hook itself needs a token for
a call, it asks with `request.defaults(...)` (`hook.js` line 60), where `request` is the inner request the hook wraps, so
that token ask gets no skew retry. (Read from auth-app's code and Octokit core's `authStrategy` wiring as I know it;
`@octokit/core` is not installed here, so this is 80% sure.) Ours sends every token ask through `service.send` as the
App, so every token ask gets the resend. That is what the ticket asks ("the token ask still gets our redirect rules,
headers and spans"), so it is a call, not a question.

## Calls taken

- **The skew resend applies to every request we sign with a JWT** (95%): an `auth: "app"` route, a login route on an App
  login, `GET /app` and the token ask at build, and a token ask at a refresh. That is the hook's rule (it resends what it
  signed with a JWT), applied to our routing. A request sent with an installation token or a call's own token is never
  resent for skew: its 401 is about the token, not the clock.
- **A skew refusal is read from GitHub's `message` field** (90%), through `wire.errorBody`, which `call` already uses. The
  three texts match the message itself, and auth-app's suffix (` - <documentation_url>`) never takes part in a match.
- **The status is 400 or more, as `@octokit/request` throws for** (85%). GitHub sends these texts with 401; matching only
  401 would differ from auth-app for no gain.
- **A `date` header that is missing or unreadable means no resend** (85%). auth-app resends nothing without a header. With
  an unreadable one, its `Date.parse` gives `NaN`, `timeDifference: NaN` is falsy, and it resends a JWT signed on the same
  clock, which GitHub refuses again: an accident, not a rule. Ours passes the reply on, so the call fails with GitHub's
  401 at once.
- **The difference is not kept** (85%). auth-app forgets it after the one resend, so a skewed App login pays one more
  round trip per JWT request. Keeping it would be a new thing auth-app does not do. If a real skewed clock shows this cost,
  that is a new ticket.
- **The second JWT comes from a second `createAppAuth`**, made at the resend with the same `appId`, `privateKey` and
  `request` and with `timeDifference` (90%). It signs and nothing else: `auth({ type: "app" })` makes no request. Its
  failure goes through `asking`, like the first signing.
- **The 401 window is measured on Effect's `Clock`** (85%): `DateTime.now` at the start of each try, minus `createdAt`
  read with `DateTime.make`. The waits sleep through a `Schedule`. A `createdAt` that does not read means no resend.
  `createdAt` itself is auth-app's `Date`; live, Effect's `Clock` reads the same system time (`Clock.currentTimeMillis`
  is `Date.now()`), so the two agree. The skew difference is also taken against `Clock`, while auth-app signs with
  `Date.now() + difference`; live they are one clock, and the laws set them to the same instant (see "Time in the
  laws").
- **Every try sends the same token, and no token ask is sent** (95%), as auth-app's `sendRequestWithRetries` reuses its
  `options`. Asking for a fresh token would undo auth-app's cache and is not what it does.
- **A failure of the wire ends the retries** (95%): `Unavailable` or `RateLimited` is passed on as it is. auth-app retries
  only a thrown 401; a request that got no answer is not a 401.
- **After the last 401, the call fails with GitHub's own `ClientError` 401** (90%). auth-app rewrites its error's message
  ("After N retries within Xs..."); ours keeps GitHub's words, as the README says `ClientError` does, and the count goes
  on the span.
- **Two span attributes record what happened** (75%): `kalfa.github.skew`, the whole seconds the resend was signed with,
  and `kalfa.github.retries`, how many times a 401 was sent again, each set on the current `github.call` span only when it
  happened. auth-app writes these facts to `console.warn`; we never log, and the design reference's "record wide" says a
  fact that exists only when it happens goes in now. Neither holds a secret. The lead can drop them with no other change.
- **None of the numbers is a setting** (90%). The 5 s, the `retries × 1 s` and the three texts are auth-app's and GitHub's
  behavior, not ours to tune; a setting would let them drift from auth-app's on a pin bump.
- **The OAuth branches of the hook** (`/login/oauth/access_token`, `requiresBasicAuth`) are not copied: we have no OAuth
  login.

## The shape

### `src/internal/login.ts`

```ts
// Sketch. The builder checks each Effect name against effect 4.1.3.
import * as wire from "./wire.ts"; // errorBody only; wire.ts does not change

// auth-app 8.3.1 `hook.js` lines 7-15: GitHub's words for a JWT whose time it does not take.
const SKEWED: ReadonlyArray<RegExp> = [
  /'Expiration time' claim \('exp'\) is too far in the future/,
  /'Expiration time' claim \('exp'\) must be a numeric value representing the future time at which the assertion expires/,
  /'Issued at' claim \('iat'\) must be an Integer representing the time that the assertion was issued/,
];

/** How many whole seconds GitHub's clock is ahead of ours, when a reply refuses a JWT for its time and says GitHub's time. */
const skewOf = (reply: GitHub.Reply, now: DateTime.Utc): Option.Option<number> => {
  const said = wire.errorBody(reply.body).message;

  return reply.status >= 400 && said !== undefined && SKEWED.some((text) => text.test(said))
    ? Option.map(
        Option.fromUndefinedOr(reply.headers.date).pipe(Option.flatMap(DateTime.make)),
        (github) =>
          Math.floor(DateTime.toEpochMillis(github) / 1000) -
          Math.floor(DateTime.toEpochMillis(now) / 1000),
      )
    : Option.none();
};

// auth-app 8.3.1 `hook.js` lines 70-94: a token less than 5 seconds old may not have reached all of GitHub's servers.
const SPREADING = Duration.seconds(5);

/** The waits between tries: 1 s, then 2 s, then 3 s..., as auth-app's `retries * 1e3`. */
const spreading = Schedule.spaced("1 second").pipe(
  Schedule.modifyDelay(({ attempt }) => Effect.succeed(Duration.seconds(attempt))), // the builder checks `attempt` starts at 1
);
```

Inside `withApp`, beside `jwt` and `installationToken`:

```ts
// Sketch.
/** A JWT signed `seconds` off our clock, by auth-app's own `timeDifference`. */
const skewedJwt = (seconds: number, operation: string) =>
  asking(kind, operation, () =>
    createAppAuth({
      appId: login.appId,
      privateKey: Redacted.value(login.key),
      timeDifference: seconds,
      request,
    })({ type: "app" }),
  ).pipe(Effect.map((app) => bearer(app.token)));

/** A request sent with the App's JWT, and once more signed on GitHub's clock when GitHub refuses it for its time. */
const asApp = (request: GitHub.Request) =>
  Effect.gen(function* () {
    const reply = yield* jwt(request.route).pipe(
      Effect.flatMap((auth) => wire.send({ ...request, auth })),
    );
    const skew = skewOf(reply, yield* DateTime.now);

    if (Option.isNone(skew)) {
      return reply;
    }

    yield* Effect.annotateCurrentSpan({ "kalfa.github.skew": skew.value });

    return yield* skewedJwt(skew.value, request.route).pipe(
      Effect.flatMap((auth) => wire.send({ ...request, auth })),
    );
  });

/** A request sent with the installation token, and sent again on a 401 that starts within 5 seconds of the token's making. */
const asInstallation = (installation: Login.Installation, request: GitHub.Request) =>
  Effect.gen(function* () {
    const given = yield* installationToken(installation, request.route); // now { auth, createdAt }
    const madeAt = DateTime.make(given.createdAt);
    let tries = 0; // one fiber owns it: the pattern's "state one fiber owns may be a let"

    const once = Effect.zip(
      DateTime.now, // read before the send, as auth-app reads its time before each try
      Effect.suspend(() => {
        tries += 1;
        return wire.send({ ...request, auth: given.auth });
      }),
    );

    const [, reply] = yield* Effect.repeat(once, {
      schedule: spreading,
      while: ([sentAt, reply]) =>
        reply.status === 401 &&
        Option.exists(
          madeAt,
          (made) => DateTime.distance(made, sentAt) < Duration.toMillis(SPREADING),
        ),
    });

    if (tries > 1) {
      yield* Effect.annotateCurrentSpan({ "kalfa.github.retries": tries - 1 });
    }

    return reply;
  });
```

`installationToken` maps auth-app's answer to `{ auth: bearer(given.token), createdAt: given.createdAt }`; the check at
build reads only the token. `service.send` becomes the opening sketch. `withToken`, `asking`, `asLoginFailure`, the
`request` adapter, `Refused` and `logIn`'s type do not change. The file's head comment gains one sentence: auth-app's
two retries from its `hook`, done here because the client does not use the hook.

### `src/Login.test-support.ts` (test support)

- `FakeOptions` gains:
  - `github?: { readonly offset: number; readonly says: "iat" | "exp-far" }`: GitHub's clock is `offset` whole seconds
    from ours. When given, `GET /app`, the token ask and the `auth: "app"` route also judge the JWT's time against
    `floor(now / 1000) + offset`, `now` read from Effect's `Clock`: `iat` after GitHub's now answers 401 with the `iat` text
    or the "too far in the future" text (as `says` picks), and `exp` at or before GitHub's now answers 401 with the
    "numeric value representing the future time" text.
  - `date?: "readable" | "absent" | "unreadable"`: every reply carries `date` as GitHub's now in IMF-fixdate
    (`new Date(ms).toUTCString()`) by default, none, or `"not a date"`.
  - `repoReply?: (index: number) => GitHub.Reply` and `appRouteReply?: (index: number) => GitHub.Reply`: the `index`th
    reply to `GET /repos/{owner}/{repo}` and to the `auth: "app"` route, 200 by default.
  - `delay?: Duration.Input`: how long each reply takes, slept on Effect's `Clock`.
  - `sent?: Queue.Queue<void>`: offered once per request, so a law knows the first send happened before it moves the
    clock.
- `Run` gains `at: ReadonlyArray<number>`: the `Clock` time each request in `seen` was sent at.
- `atStart` also does `TestClock.setTime(START)`, so `Date` and `Clock` agree at the login. A new `clockTo(ms)` moves only
  `TestClock`.
- A model, `spreadTimes(first, delay, answers)`: the times auth-app's loop sends at, from the first try's age, the reply
  delay and how many 401s come first. Written from `hook.js` lines 70-94, so the law checks the code against auth-app's
  loop, not against itself.

## Time in the laws

`it.effect.prop` runs each law on `TestClock` (`@effect/vitest` 4.1.3, `TestEnv`). auth-app reads `Date`, which the laws
fake with `vi.useFakeTimers({ toFake: ["Date"] })`, as L4 does today.

- **At the login,** `atStart` sets `Date` and `TestClock` to `START` (2026-11-30 09:00:00 UTC, a whole second). auth-app's
  `createdAt` is then `START`, and a skew JWT is signed at `floor(START / 1000) + difference`.
- **The window.** The law moves only `TestClock` to `START + e` (`clockTo`), forks the call, takes one item from the
  `sent` queue (the first try has been sent and its sleep is coming), then `TestClock.adjust("30 seconds")` once.
  effect 4.1.3's `TestClock.adjust` wakes each sleep in order at its own time, including sleeps registered while it runs
  (`testing/TestClock.ts`, `runBody`), so each try's time is exact. `Date` stays at `START`, so a build that read `Date`
  for "now" would see an age of 0 and resend past the window: the `e ≥ 5 s` classes catch it.
- **The refresh class** moves both `Date` and `TestClock` to `START + 61 min`, so auth-app asks for a new token and its
  `createdAt` is the new time.
- **No real wait** happens anywhere. A wait that is not on Effect's `Clock` (a `setTimeout`) never wakes under
  `TestClock`, and that law times out red.

## One value traced through

An installation login (App 42, installation 7) whose clock runs 120 s fast, then a call that meets one stray 401.

1. Build at `START`. `installationToken` asks auth-app. auth-app signs a JWT (`iat = START/1000 - 30`) and calls our
   `request`, which sends the token ask through `service.send` as `Auth.App`, so `asApp`.
2. The fake's GitHub clock is `START/1000 - 120`. `iat` is 90 s after it, so it answers 401 `'Issued at' claim ('iat')
   must be an Integer ...` with `date: Mon, 30 Nov 2026 08:58:00 GMT`.
3. `skewOf` reads the text and the date: `floor(08:58:00) - floor(09:00:00) = -120`. The span of the token ask's
   `github.call` gets `kalfa.github.skew = -120`.
4. `skewedJwt(-120)` makes a second auth-app with `timeDifference: -120`; it signs `iat = START/1000 - 150`. The resend
   passes, and the fake answers 201 with `ghs_16x0zz`. auth-app caches it with `createdAt = 2026-11-30T09:00:00.000Z`.
5. The law moves `TestClock` to `START + 1.2 s` and calls `GET /repos/o/r`. `asInstallation` gets the cached token and
   its `createdAt`. Try 1 starts at 1.2 s: 401. 1.2 s < 5 s, so wait 1 s.
6. Try 2 starts at 2.2 s: 200. The span gets `kalfa.github.retries = 1`. `call` decodes `{ id: 1296269 }`.
7. The fake saw: token ask (refused), token ask (taken), `GET /repos/o/r` at 1.2 s and at 2.2 s, both with
   `ghs_16x0zz`. No other token ask.

## Generators

Existing ids keep their meaning: `(a)`, `(b)`, `(k)`, `(w)`, `(o)`, `(i)`, `(n)`, `(p)`, `(r)`, `(s)`, `(t)`
(`.kalfa/quests/github-app-login-PLAN.md`, "Generators"). New:

- `(c)` GitHub's clock minus ours, in whole seconds, each class every run: our clock fast, drawn from -86,400 to -31
  (refused: `iat` after GitHub's now); our clock slow, drawn from 570 to 86,400 (refused: `exp` at or before GitHub's
  now); and within, drawn from -30 to 569 (taken at once). The edges -31, -30, 569 and 570 are fixed classes.
- `(m)` Which skew text GitHub sends: each of the three, every run (the fast clock takes the `iat` text or the "too far"
  text, the slow clock the "numeric value" text).
- `(d)` The `date` header: readable, absent, and `"not a date"`, every run.
- `(q)` A 401 that is not about time, with a readable `date`: `A JSON web token could not be decoded`, `Bad credentials`,
  and a skew text inside a longer sentence that still matches (so the match is a search, as auth-app's). The first two
  pass every check before the text match and reach it.
- `(j)` Where a JWT goes, each every run: `GET /app` at build, the token ask at build, a token ask at a refresh (61 min),
  an `auth: "app"` route on an installation login, a login route on an App login. And where none goes: a login route on
  an installation login and a call's own token, each given a skew text.
- `(g)` GitHub refuses the resend too (its clock moves again): the second reply is a skew text as well.
- `(e)` The first try's age, from the token's `createdAt`: drawn from 0 to 7,000 ms, with fixed classes 0, 4,999,
  5,000 and 6,000 ms, and the refresh class (61 min, a new token, age 0).
- `(h)` How many 401s come before GitHub takes the token: drawn 0 to 5, and "always 401".
- `(l)` How long each reply takes: drawn 0 to 900 ms, with the fixed pair "age 4,500 ms, reply 600 ms", where the try
  starts inside the window and ends outside it.
- `(v)` Other answers inside the window: 403, 404 and 422 with a message, and a 401 followed by no answer (`Unavailable`).
- `(x)` Routes that never get the 401 resend, each given a 401 at age 0: a call's own token, an `auth: "none"` route, an
  `auth: "app"` route on an installation login, a login route on an App login.
- `(f)` Five calls at once, each meeting one 401 at age 0.

## Laws

| Id           | Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Kind                      | Inputs                                                 | Plant that turns it red                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| L9           | A JWT request GitHub refuses with a skew text and a readable `date` is sent exactly once more, with a JWT that verifies, whose `iss` is the App id, whose `iat` is `floor(START / 1000) + offset - 30` and whose `exp` is `iat + 600`, and the call succeeds; its span has `kalfa.github.skew = offset`. With no or an unreadable `date`, a 401 not about time, or a request sent with a token, it is sent once and the call fails with GitHub's `ClientError` 401 (at build: `LoginFailed { cause: ClientError 401 }`), with no `kalfa.github.skew`. A resend GitHub refuses again is not sent a third time, and the call fails with the second reply. Within the edges, one send   | test, `src/Login.test.ts` | `(a)`, `(k)`, `(c)`, `(m)`, `(d)`, `(q)`, `(j)`, `(g)` | Resend on every 401: the `(q)` classes send twice. Resend only in `call`'s login routes, not for `Auth.App`: the `(j)` token-ask classes fail. Sign the resend with plain `jwt()`: refused again, the `(c)` fast and slow classes fail. Flip the difference's sign, or keep it in milliseconds: refused again. Resend while refused: `(g)` sees three sends. Take a missing `date` as 0: `(d)` absent sends twice. Resend a token request: the `(j)` "no JWT" classes send twice. Annotate `kalfa.github.skew` on every JWT request: the within class has one                                                                                                                                    |
| L10          | A request sent with the installation token is sent again on a 401 exactly at the times auth-app's loop gives (`spreadTimes`): each try starts at the last one's start plus the reply's delay plus `k` seconds before try `k + 1`, and a try is followed by another only when it got 401 and started under 5,000 ms after the token's `createdAt`. Every try carries the same token and no token ask is sent. The call ends with the first non-401, or with GitHub's `ClientError` 401 after the last try, or with the wire's failure; its span has `kalfa.github.retries` = tries less one, only when that is above 0. The five calls at once each send twice and share no token ask | test, `src/Login.test.ts` | `(a)`, `(k)`, `(e)`, `(h)`, `(l)`, `(v)`, `(x)`, `(f)` | Drop the window check: the 5,000 ms and 6,000 ms classes resend. Use `<=` 5,000: the 5,000 ms class resends. Measure the age after the reply: the "4,500 + 600" pair stops early. Wait a fixed 1 s: the send times differ from the third try. Read "now" from `Date`: `Date` stays at `START`, so the 6,000 ms class resends. Measure from the login's first token: the refresh class stops at once. Resend any 4xx: the `(v)` 403 class sends twice. Retry on the wire's failure: the "401 then no answer" class sends three times. Ask auth-app with `refresh: true` on a 401: a token ask shows. Resend a `(x)` route: it sends twice. Annotate `retries` as 0: the no-retry classes carry it |
| L7 (widened) | No secret shows, as today, over four more runs: a skew resend that succeeds, a skew resend refused again, a 401 resend that succeeds, and 401s until past the window                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | test, `src/Login.test.ts` | `(s)` over those four, and today's runs                | Put the resend's token, or its JWT, in a span attribute in the resend branch: the new runs go red (today's runs never reach that branch)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

L1 to L6 and L8 stay as they are and keep passing: their fake gives no `github` offset, so it judges no JWT's time, and no
GitHub route answers them 401 within a window. L5's `r: 401` refusal (`refused <marker>`, with a `date` now) is a `(q)`
class too: it still sends only the check.

Every new law draws its inputs, and applies each fixed class to every draw, as the file does today. None is lint or
type: each is about what is sent and when, which only a run shows.

No law is host-only: the fake wire is the stand-in for GitHub, as for L1 to L8. W1 and W2 (`Login.integration.test.ts`,
workerd) do not change; the new code imports nothing a Worker lacks (`effect` and auth-app only).

## Files

| File                                     | What changes                                                                                                                                                                  | Product lines expected    |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `kalfa/github/src/internal/login.ts`     | `SKEWED`, `skewOf`, `SPREADING`, `spreading`, `skewedJwt`, `asApp`, `asInstallation`; `installationToken` keeps `createdAt`; `service.send` routes through them; head comment | 70                        |
| `kalfa/github/src/Login.test-support.ts` | the fake's GitHub clock, `date`, per-route replies, delay, `sent` queue, `at` times; `atStart` sets `TestClock`; `clockTo`; `spreadTimes`; the new generators                 | 0 (tests, about 150)      |
| `kalfa/github/src/Login.test.ts`         | L9, L10, L7's four runs                                                                                                                                                       | 0 (tests, about 300)      |
| `kalfa/github/README.md`                 | "Log in as the App": two bullets, clock skew and a new token's first 401; "The span": the two attributes                                                                      | 0 (prose, about 15 lines) |

**Overlap with https://github.com/kamp-us/tea-fabrika/issues/2677** (`RateLimited` from headers, another lane): this plan
changes neither `GitHub.ts`, `wire.ts` nor `GitHubLive.ts`; `login.ts` only imports `wire.errorBody`, which exists
today. The one shared file is `kalfa/github/README.md`: this plan edits "Log in as the App" and "The span", and 2677
likely edits "Errors"; a merge is by hand if both touch the same lines. When 2677 lands, a rate-limited reply reaches
the login service as a `RateLimited` failure, not a reply, so neither retry ever sees it, which is auth-app's behavior
too (it retries only a 401 and the skew texts).

## Size

About 70 product lines and 450 test lines, in two slices, each landing whole:

1. **Clock skew.** `SKEWED`, `skewOf`, `skewedJwt`, `asApp`; the fake's GitHub clock and `date`; L9; L7's two skew runs;
   the README's skew bullet and `kalfa.github.skew`. About 2.5 agent hours.
2. **A new token's first 401.** `installationToken` keeps `createdAt`; `SPREADING`, `spreading`, `asInstallation`; the
   fake's per-route replies, delay, `sent` queue and `at`; `clockTo` and `spreadTimes`; L10; L7's two 401 runs; the
   README's bullet and `kalfa.github.retries`. About 3 agent hours.

## Glossary

No new entry. `@kalfa/github` has no glossary: its words are GitHub's and auth-app's (`.kalfa/glossary/GLOSSARY-MAP.md`,
decision 1746). "Clock skew" and "installation token" appear only in this package's README.

## What this cannot tell us

- No request reaches the real GitHub, by rule. The three skew texts are auth-app's, which it matched against GitHub's
  answers; if GitHub rewords one, the resend stops happening and the call fails with GitHub's 401, as today.
- That a real token can get a stray 401 in its first 5 seconds is auth-app's report (its laws for it are skipped,
  `hook.js` line 72's comment, auth-app pull request 580); we copy the rule, we have not seen the 401.
- The laws set `Date` and `Clock` to the same instant. Live they are one clock; a host whose `Clock` is not the system
  time would sign the resend off by the gap. No such host exists here.
- A skewed App login pays a second round trip on each JWT request, as auth-app does; nothing measures how often.

## Open questions

None for the owner. Each call above follows auth-app, the ticket or a settled note. The one call under 80% is the two
span attributes (75%); the lead may drop them.

## Findings

- **auth-app gives its own token ask the skew retry only on one path.** A direct `auth({ type: "installation" })` goes
  through Octokit's hooked request; the token ask the `hook` makes for a call goes through `request.defaults(...)` of the
  inner request (`hook.js` line 60) and gets none. Read only, not reproduced, so no upstream issue (design reference,
  "Never wait on upstream"). It does not touch us: ours sends every token ask through our own service.
- **A doc comment with nothing under it.** `kalfa/github/src/Login.test.ts`, just above `loginFailed`: `/** The failure a
  run ended with, when it ended with one. */` stands alone, left from a helper that moved to `GitHub.test-support.ts`
  (`failure`). Not fixed here.
