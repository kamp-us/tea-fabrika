// AC6, `Accounts.make` refuses a broken adapter: a stream out of order, an account or a failure of another site, a failure after the account, or an end
// before it, dies before any value past the fault reaches the caller, and an account an adapter hung a token on comes out as exactly its site and id. The
// adapters are made by hand here, past the types where a broken one would be. It runs in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Cause, Effect, Exit, Option, Redacted, Stream } from "effect";

import {
  accountNumber,
  displays,
  secretForms,
  showsAny,
  spanText,
  tokenText,
} from "./Accounts.test-support.ts";
import { Accounts, type Authorizing, type OutsideAccount } from "./Accounts.ts";
import { AccountsUnavailable, AppRefused, NotAuthorized } from "./Errors.ts";
import { AccountId, Site } from "./Ids.ts";
import { SEED, watched } from "./Keys.test-support.ts";

const texture = Arbitrary.all({ id: accountNumber, token: tokenText, code: tokenText });

/** What a caller of a wrapped adapter saw: every value, and how the stream ended. */
const runWrapped = (adapter: Accounts["Service"]) =>
  Effect.gen(function* () {
    const seen: Array<Authorizing> = [];
    const exit = yield* Effect.exit(
      Stream.runForEach(Accounts.make(adapter).authorize, (value) =>
        Effect.sync(() => seen.push(value)),
      ),
    );

    return { seen, exit };
  });

/** A wrapped adapter's run as `runWrapped` gives it, with the text of every span and log line it made, and its failure shown every way. */
const runWatched = (adapter: Accounts["Service"]) =>
  Effect.gen(function* () {
    const run = yield* watched(runWrapped(adapter));

    if (Exit.isFailure(run.exit)) {
      return yield* Effect.die(new Error("a wrapped run is never failed itself"));
    }

    const { seen, exit } = run.exit.value;
    const failure = Exit.isFailure(exit)
      ? [...displays(Cause.squash(exit.cause)), Cause.pretty(exit.cause)]
      : [];

    return {
      seen,
      exit,
      printed: [...run.spans.map(spanText), ...run.logs, ...seen.flatMap(displays), ...failure],
    };
  });

/** Whether a stream died: a defect, and no typed failure. */
const died = (exit: Exit.Exit<void, unknown>): boolean =>
  Exit.isFailure(exit) &&
  Cause.hasDies(exit.cause) &&
  Option.isNone(Cause.findErrorOption(exit.cause));

// AC6. Plant: take the values as given (the order lines land); forward the adapter's account object (the token stays on it); drop the catch of the adapter's
// defects (the token shows in the failure and the span); fail with the adapter's own error (the token shows, and the keys hold it); pass an `AppRefused`
// through as given (the token stays on it); drop the site check for an `AppRefused`.
it.effect.prop(
  "AC6 make refuses a broken adapter: an authorized with no show, two shows, two authorized, a value after authorized, an account of another site, a failure or an app refusal naming another site, a failure after authorized, and an end before authorized each die, with no value past the fault reaching the caller; an account with a token hung on it comes out as exactly its site and id; an adapter that dies with the token in an Error or a plain object dies with no cause of its own; a NotAuthorized, an AccountsUnavailable and an AppRefused of each reason with the token hung on them reach the caller with exactly _tag, site and reason; and in none of these does the token show in a value, the failure, a span or a log line",
  { drawn: texture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const site = Site.make("github");
      const other = Site.make("slack-a");
      const id = AccountId.make(drawn.id);
      const show: Authorizing = {
        _tag: "show",
        code: Redacted.make(drawn.code),
        address: "https://example.invalid/device",
      };
      const account: OutsideAccount = { site, id };
      const authorized: Authorizing = { _tag: "authorized", account };
      const elsewhere: Authorizing = { _tag: "authorized", account: { site: other, id } };
      const values = (...each: ReadonlyArray<Authorizing>) => Stream.fromIterable(each);
      const broken: ReadonlyArray<{
        readonly note: string;
        readonly authorize: Accounts["Service"]["authorize"];
        readonly before: ReadonlyArray<Authorizing>;
      }> = [
        { note: "an authorized with no show", authorize: values(authorized), before: [] },
        { note: "two shows", authorize: values(show, show, authorized), before: [show] },
        {
          note: "two authorized",
          authorize: values(show, authorized, authorized),
          before: [show, authorized],
        },
        {
          note: "a show after authorized",
          authorize: values(show, authorized, show),
          before: [show, authorized],
        },
        { note: "an account of another site", authorize: values(show, elsewhere), before: [show] },
        {
          note: "a failure naming another site",
          authorize: Stream.concat(
            values(show),
            Stream.fail(new NotAuthorized({ site: other, reason: "denied" })),
          ),
          before: [show],
        },
        {
          note: "an unavailability naming another site",
          authorize: Stream.fail(new AccountsUnavailable({ site: other, reason: "unreachable" })),
          before: [],
        },
        {
          note: "an app refusal naming another site",
          authorize: Stream.fail(new AppRefused({ site: other, reason: "switchedOff" })),
          before: [],
        },
        {
          note: "a failure after authorized",
          authorize: Stream.concat(
            values(show, authorized),
            Stream.fail(new NotAuthorized({ site, reason: "expired" })),
          ),
          before: [show, authorized],
        },
        { note: "an end after the show", authorize: values(show), before: [show] },
        { note: "an end with nothing", authorize: values(), before: [] },
      ];

      for (const { note, authorize, before } of broken) {
        const { seen, exit } = yield* runWrapped({ site, authorize });

        expect(died(exit), `${note}: it dies`).toBe(true);
        expect(
          seen.map((value) => value._tag),
          `${note}: no value past the fault`,
        ).toEqual(before.map((value) => value._tag));
      }

      // A token hung on the account, past the types: the value an adapter answers is no `OutsideAccount` value, only assignable to one.
      const hung = { site, id, token: drawn.token };
      const { seen, exit } = yield* runWrapped({
        site,
        authorize: values(show, { _tag: "authorized", account: hung }),
      });
      const last = seen.at(-1);

      expect(Exit.isSuccess(exit), "the hung account: it ends").toBe(true);
      expect(
        last?._tag === "authorized" ? Object.keys(last.account).toSorted() : [],
        "exactly its site and id",
      ).toEqual(["id", "site"]);
      expect(
        last?._tag === "authorized" ? { ...last.account } : undefined,
        "the very site and id",
      ).toEqual({
        site,
        id,
      });
      expect(
        showsAny(seen.flatMap(displays), secretForms(drawn.token)),
        "the token shows nowhere",
      ).toEqual([]);

      // An adapter that dies, past the types, with the token in what it dies with.
      const tokens = secretForms(drawn.token);

      for (const [note, defect] of [
        [
          "a defect that is an Error naming the token",
          new Error(`token response ${drawn.token} did not parse`),
        ],
        [
          "a defect that is a plain object holding the token",
          { token: drawn.token, reason: "bad json" },
        ],
      ] as const) {
        const ran = yield* runWatched({
          site,
          authorize: Stream.concat(values(show), Stream.die(defect)),
        });

        expect(died(ran.exit), `${note}: it dies`).toBe(true);
        expect(
          ran.seen.map((value) => value._tag),
          `${note}: the show only`,
        ).toEqual(["show"]);
        expect(showsAny(ran.printed, tokens), `${note}: the token shows nowhere`).toEqual([]);
      }

      // A failure with the token hung on an extra key, past the types.
      for (const [note, error] of [
        [
          "a NotAuthorized",
          Object.assign(new NotAuthorized({ site, reason: "denied" }), { token: drawn.token }),
        ],
        [
          "an AccountsUnavailable",
          Object.assign(new AccountsUnavailable({ site, reason: "rateLimited" }), {
            token: drawn.token,
          }),
        ],
        ...(["switchedOff", "unknownApp", "unexpected"] as const).map(
          (reason) =>
            [
              `an AppRefused ${reason}`,
              Object.assign(new AppRefused({ site, reason }), { token: drawn.token }),
            ] as const,
        ),
      ] as const) {
        const ran = yield* runWatched({
          site,
          authorize: Stream.concat(values(show), Stream.fail(error)),
        });
        const found = Exit.isFailure(ran.exit)
          ? Cause.findErrorOption(ran.exit.cause)
          : Option.none();

        expect(
          Option.map(found, (each) => ({ ...each })),
          `${note}: the caller's error holds its tag, site and reason`,
        ).toEqual(Option.some({ _tag: error._tag, site, reason: error.reason }));
        expect(
          Option.map(found, (each) => Object.keys(each).toSorted()),
          `${note}: and no other key`,
        ).toEqual(Option.some(["_tag", "reason", "site"]));
        expect(showsAny(ran.printed, tokens), `${note}: the token shows nowhere`).toEqual([]);
      }
    }),
  { arbitrary: { runs: 5, seed: SEED } },
);
