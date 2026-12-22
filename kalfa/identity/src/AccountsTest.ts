// The laws every `Accounts` adapter passes, AC1 to AC5, exported by the `/test` entry point as `accounts`. A runner gives an `AccountsSubject`: a layer that
// builds a new site for each run, the site's name, and how to script what the site answers next. Each law draws a token and an account id, and runs every
// kind of answer (authorize, deny, expire, unreachable, rate limited, and each reason a site refuses our app with) in each run, so every class is reached every time. It watches every span and log line
// a run makes, and looks for the token in each, in every form a careless line could write it.
import { describe, expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Cause,
  Effect,
  Exit,
  type Layer,
  Option,
  Predicate,
  Redacted,
  Stream,
} from "effect";

import {
  accountNumber,
  displays,
  secretForms,
  showsAny,
  spanText,
  tokenText,
} from "./Accounts.test-support.ts";
import { Accounts, type Authorizing } from "./Accounts.ts";
import type { AppRefused } from "./Errors.ts";
import { AccountId, type Site } from "./Ids.ts";
import { SEED, watched } from "./Keys.test-support.ts";
import type { SuiteOptions } from "./MembershipTest.ts";

/**
 * What a runner gives the account laws: the site's name, a layer that builds a new site for each run of each law, and how to script what that site answers
 * next.
 *
 * @category models
 */
export interface AccountsSubject<R, E> {
  readonly site: Site;
  readonly accounts: Layer.Layer<Accounts | R, E>;
  readonly script: (answer: Scripted) => Effect.Effect<void, never, R>;
}

/**
 * What a site answers its next authorize, as a runner scripts it: an authorize of an account (its number and the token the site hands out for it), or a
 * refusal: the person's no (`deny`, `expire`), the site unable to answer (`unreachable`, `rateLimited`), or the site saying no to our app itself (`refuse`,
 * with the reason it gives).
 *
 * @category models
 */
export type Scripted =
  | { readonly _tag: "authorize"; readonly id: AccountId; readonly token: string }
  | { readonly _tag: "deny" }
  | { readonly _tag: "expire" }
  | { readonly _tag: "unreachable" }
  | { readonly _tag: "rateLimited" }
  | { readonly _tag: "refuse"; readonly reason: AppRefused["reason"] };

/** What one run draws: two tokens and two account ids, never one id. */
const runTexture = Arbitrary.all({
  token: tokenText,
  other: tokenText,
  id: accountNumber,
  second: accountNumber,
});

type Run = typeof runTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** The answers that end a run with no account, each with a label, the failure and the reason it must give. */
const REFUSALS: ReadonlyArray<{
  readonly label: string;
  readonly answer: Scripted;
  readonly tag: string;
  readonly reason: string;
}> = [
  { label: "deny", answer: { _tag: "deny" }, tag: "NotAuthorized", reason: "denied" },
  { label: "expire", answer: { _tag: "expire" }, tag: "NotAuthorized", reason: "expired" },
  {
    label: "unreachable",
    answer: { _tag: "unreachable" },
    tag: "AccountsUnavailable",
    reason: "unreachable",
  },
  {
    label: "rateLimited",
    answer: { _tag: "rateLimited" },
    tag: "AccountsUnavailable",
    reason: "rateLimited",
  },
  ...(["switchedOff", "unknownApp", "unexpected"] as const).map((reason) => ({
    label: `refuse ${reason}`,
    answer: { _tag: "refuse", reason } as const,
    tag: "AppRefused",
    reason,
  })),
];

/** Every scripted answer of a draw, the authorize first, each with the word the span's answer must hold. */
const everyAnswer = (
  run: Run,
): ReadonlyArray<{ readonly label: string; readonly answer: Scripted; readonly word: string }> => [
  {
    label: "authorize",
    answer: { _tag: "authorize", id: AccountId.make(run.id), token: run.token },
    word: "authorized",
  },
  ...REFUSALS.map(({ label, answer, reason }) => ({ label, answer, word: reason })),
];

/** A second id that is never the first. */
const otherId = (run: Run): number =>
  run.second !== run.id ? run.second : run.id === Number.MAX_SAFE_INTEGER ? 1 : run.id + 1;

/** What one run of `authorize` did: every value the caller saw, how it ended, and every span and log line. */
interface Ran {
  readonly values: ReadonlyArray<Authorizing>;
  readonly exit: Exit.Exit<void, unknown>;
  readonly spans: ReadonlyArray<string>;
  readonly authorizeSpans: ReadonlyArray<ReadonlyMap<string, unknown>>;
  readonly logs: ReadonlyArray<string>;
}

/** The failure a run ended with, as plain data: its tag, its site and its reason, or how else it ended. */
const failureOf = (exit: Exit.Exit<void, unknown>): unknown => {
  if (Exit.isSuccess(exit)) {
    return "ended";
  }

  return Option.match(Cause.findErrorOption(exit.cause), {
    onNone: () => `died: ${Cause.pretty(exit.cause)}`,
    onSome: (error) =>
      Predicate.hasProperty(error, "_tag") &&
      Predicate.hasProperty(error, "site") &&
      Predicate.hasProperty(error, "reason")
        ? { _tag: error._tag, site: error.site, reason: error.reason }
        : "failed otherwise",
  });
};

/**
 * Runs the account laws, AC1 to AC5, on a subject.
 *
 * @category laws
 */
export const accounts = <R, E>(
  name: string,
  subject: AccountsSubject<R, E>,
  options: SuiteOptions,
): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };

  /** One run of `authorize` on a site built from the subject's layer, after scripting `answers` on it. */
  const authorizeOnce = (answers: ReadonlyArray<Scripted>) =>
    Effect.gen(function* () {
      const values: Array<Authorizing> = [];
      const watching = yield* watched(
        Effect.gen(function* () {
          for (const answer of answers) {
            yield* subject.script(answer);
          }

          const service = yield* Accounts;

          yield* Stream.runForEach(service.authorize, (value) =>
            Effect.sync(() => values.push(value)),
          );
        }).pipe(Effect.provide(subject.accounts)),
      );

      return {
        values,
        exit: watching.exit,
        spans: watching.spans.map(spanText),
        authorizeSpans: watching.spans
          .filter((span) => span.name === "identity.authorize")
          .map((span) => span.attributes),
        logs: watching.logs,
      } satisfies Ran;
    });

  describe(`${name}: the laws of an Accounts adapter`, () => {
    // AC1. Plant: in the memory adapter, answer the token's length as the id (red); skip `show` (`make` dies).
    it.effect.prop(
      "AC1 authorized: for an authorize of a drawn id and token, the stream gives one show, then one authorized with the subject's site and the scripted id, then ends; the account holds exactly its site and id",
      { drawn: runTexture },
      ({ drawn }) =>
        Effect.gen(function* () {
          const ran = yield* authorizeOnce([
            { _tag: "authorize", id: AccountId.make(drawn.id), token: drawn.token },
          ]);

          expect(failureOf(ran.exit), "it ends").toBe("ended");
          expect(
            ran.values.map((value) => value._tag),
            "one show, then one authorized",
          ).toEqual(["show", "authorized"]);

          const last = ran.values.at(-1);

          expect(
            last?._tag === "authorized" ? { ...last.account } : undefined,
            "the subject's site and the scripted id",
          ).toEqual({ site: subject.site, id: drawn.id });
          expect(
            last?._tag === "authorized" ? Object.keys(last.account).toSorted() : [],
            "the account holds its site and its id, and nothing else",
          ).toEqual(["id", "site"]);
        }),
      run,
    );

    // AC2. Plants: map `expire` to `AccountsUnavailable` (red); leave `AppRefused` out of `make`'s failures (the refusals die); in the memory adapter, fail
    // every refuse as `unexpected`; in `make`, remake an `AppRefused` as an `AccountsUnavailable`.
    it.effect.prop(
      "AC2 not authorized, unavailable and app refused: deny and expire fail NotAuthorized with reason denied and expired, unreachable and rateLimited fail AccountsUnavailable with reason unreachable and rateLimited, and a refuse of our app fails AppRefused with its reason, switchedOff, unknownApp or unexpected; each with the subject's site and no authorized before",
      { drawn: runTexture },
      () =>
        Effect.gen(function* () {
          for (const { label, answer, tag, reason } of REFUSALS) {
            const ran = yield* authorizeOnce([answer]);

            expect(failureOf(ran.exit), `${label}: the failure`).toEqual({
              _tag: tag,
              site: subject.site,
              reason,
            });
            expect(
              ran.values.filter((value) => value._tag === "authorized"),
              `${label}: no authorized`,
            ).toEqual([]);
          }
        }),
      run,
    );

    // AC3. Plant: name the span per step (two spans, red); put the account on a refused run (red).
    it.effect.prop(
      "AC3 one span per run: each run, authorized or not, makes exactly one identity.authorize span with the subject's site and the answer, and the account's number only when authorized",
      { drawn: runTexture },
      ({ drawn }) =>
        Effect.gen(function* () {
          for (const { label, answer, word } of everyAnswer(drawn)) {
            const ran = yield* authorizeOnce([answer]);
            const spans = ran.authorizeSpans;

            expect(spans.length, `${label}: one identity.authorize span`).toBe(1);
            expect(
              ["site", "answer", "account"].map((key) => spans[0]?.get(`kalfa.identity.${key}`)),
              `${label}: its attributes`,
            ).toEqual([subject.site, word, answer._tag === "authorize" ? drawn.id : undefined]);
          }
        }),
      run,
    );

    // AC4. Plant: share one queue across layers in the memory adapter (the second run answers the first run's id).
    it.effect.prop(
      "AC4 a fresh site per run: an authorize scripted on one run's site is never seen by the next run's site, which answers its own",
      { drawn: runTexture },
      ({ drawn }) =>
        Effect.gen(function* () {
          const first = AccountId.make(drawn.id);
          const second = AccountId.make(otherId(drawn));

          // The first site is scripted and never asked.
          yield* Effect.provide(
            subject.script({ _tag: "authorize", id: first, token: drawn.token }),
            subject.accounts,
          );

          const ran = yield* authorizeOnce([{ _tag: "authorize", id: second, token: drawn.other }]);
          const last = ran.values.at(-1);

          expect(failureOf(ran.exit), "the second run ends").toBe("ended");
          expect(
            last?._tag === "authorized" ? last.account.id : undefined,
            "the second site's own id",
          ).toBe(second);
        }),
      run,
    );

    // AC5. Plant: in the memory adapter, put the token in the span (red); hang the token on the account and have `make` pass the value through (red); type
    // `code` as a plain string (the show lines are red).
    it.effect.prop(
      "AC5 no token, code or address escapes: for every kind of answer, the scripted token, whole, encoded or any 12 characters of it, is in no span's name, attribute, event or end, no log line, no value the stream gives and no failure, however each is shown; the code and the address are in no span or log line, and a show prints its code as redacted however it is shown",
      { drawn: runTexture },
      ({ drawn }) =>
        Effect.gen(function* () {
          const held: Scripted = {
            _tag: "authorize",
            id: AccountId.make(drawn.id),
            token: drawn.token,
          };

          for (const { label, answer } of everyAnswer(drawn)) {
            // A refusal is scripted ahead of an authorize of the drawn token, so the site holds the token while it refuses.
            const ran = yield* authorizeOnce(
              answer._tag === "authorize" ? [answer] : [answer, held],
            );
            const tokens = secretForms(drawn.token);
            const failures = Exit.isFailure(ran.exit)
              ? [...displays(Cause.squash(ran.exit.cause)), Cause.pretty(ran.exit.cause)]
              : [];
            const shown = ran.values.flatMap(displays);

            expect(
              showsAny([...ran.spans, ...ran.logs, ...shown, ...failures], tokens),
              `${label}: no token`,
            ).toEqual([]);

            for (const value of ran.values) {
              if (value._tag !== "show") {
                continue;
              }

              // A code past the types that is no Redacted is read as it is, so the lines below catch it in print.
              const code = Redacted.isRedacted(value.code)
                ? Redacted.value(value.code)
                : String(value.code);

              expect(code.length, `${label}: a code is shown`).toBeGreaterThan(0);
              expect(
                showsAny([...ran.spans, ...ran.logs], [code, value.address]),
                `${label}: no code or address`,
              ).toEqual([]);
              expect(
                showsAny([...displays(value), ...failures], [code]),
                `${label}: the show prints no code`,
              ).toEqual([]);
              expect(String(value.code), `${label}: the code prints as redacted`).toBe(
                "<redacted>",
              );
            }
          }
        }),
      run,
    );
  });
};
