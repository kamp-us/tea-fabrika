// L8, a login that cannot sign on an App route (ticket 2661, widened in ticket 3217 to `Login.Injected`): a plain token or an
// injected login on an `auth: "app"` route dies naming the route and the login, and sends nothing. It runs the real `logIn` over
// the fake GitHub of Login.test-support.ts, with throwaway keys made when the file loads. Nothing reaches the network. Kept out of
// Login.test.ts, which is at its line cap.
import { describe, expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Redacted } from "effect";

import { SEED, tokenForms, untyped } from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import {
  app,
  drawn,
  FindInstallation,
  installation,
  keyAt,
  markerOf,
  observe,
  REPO,
} from "./Login.test-support.ts";
import * as Login from "./Login.ts";

/** What an `auth: "app"` route's die says under each login that cannot sign: the plain token's text is kept word for word. */
const saysFor = (tag: "Token" | "Injected"): ReadonlyArray<string> =>
  tag === "Token"
    ? ["a plain token cannot sign as the App"]
    : ["Login.Injected", "cannot sign as the App"];

// L8. Plant: send the app route with the login's token (the fake sees a request, and it goes red). Widened in 3217 to
// `Login.Injected`. Plant: in `withInjected`, send the app route with `Auth.None()` (the fake sees `FindInstallation`); reuse
// `withToken`'s "a plain token" text for `Injected` (the `Login.Injected` check goes red).
describe("L8, a login that cannot sign on an App route", () => {
  it.effect.prop(
    "a Token or an Injected login on an auth: app route dies naming the route, the login and never the token, and sends nothing; a per-call token cast onto an auth: app route dies the same way",
    { draw: drawn },
    ({ draw }) =>
      Effect.gen(function* () {
        const token = `ghp_${markerOf(draw.marker, draw.length)}`;
        const pair = keyAt(draw.key);
        const known = { appId: draw.appId, publicPem: pair.publicPem };

        const runs = [
          {
            name: "a Token login",
            run: yield* observe(
              new Login.Token({ token: Redacted.make(token) }),
              known,
              GitHub.call(FindInstallation, { params: REPO }),
            ),
            sent: 0,
            says: saysFor("Token"),
          },
          {
            name: "an Injected login",
            run: yield* observe(
              new Login.Injected(),
              known,
              GitHub.call(FindInstallation, { params: REPO }),
            ),
            sent: 0,
            says: saysFor("Injected"),
          },
          ...(yield* Effect.forEach(
            [
              new Login.Token({ token: Redacted.make(`${token}x`) }),
              new Login.Injected(),
              app(draw, pair.privatePem),
              installation(draw, pair.privatePem),
            ],
            (login) =>
              Effect.map(
                observe(
                  login,
                  known,
                  GitHub.call(
                    FindInstallation,
                    { params: REPO },
                    untyped({ token: Redacted.make(token) }),
                  ),
                ),
                (run) => ({
                  name: `a per-call token cast past the types, ${login._tag}`,
                  run,
                  sent: login._tag === "Token" || login._tag === "Injected" ? 0 : 1,
                  // `call` refuses the cast token before any login sees it, so its die names no login.
                  says: [],
                }),
              ),
          )),
        ];

        for (const each of runs) {
          expect(
            Exit.isFailure(each.run.exit) && Cause.hasDies(each.run.exit.cause),
            `${each.name}: dies`,
          ).toBe(true);

          // The check of an App or installation login is sent at build; the call itself sends nothing.
          expect(
            each.run.seen.filter((request) => request.route === FindInstallation.route),
            `${each.name}: nothing sent`,
          ).toEqual([]);
          expect(each.run.seen, `${each.name}: only the check`).toHaveLength(each.sent);

          if (Exit.isFailure(each.run.exit)) {
            const rendered = Cause.pretty(each.run.exit.cause);

            expect(rendered, `${each.name}: names the route`).toContain(FindInstallation.route);

            // The die names the login that cannot sign, so the developer knows which line of theirs to read.
            for (const words of each.says) {
              expect(rendered, `${each.name}: says ${words}`).toContain(words);
            }

            for (const form of tokenForms(token)) {
              expect(rendered, `${each.name}: shows ${form}`).not.toContain(form);
            }
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 20 } },
  );
});
