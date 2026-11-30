// AC6, `Accounts.make` refuses a broken adapter: a stream out of order, an account or a failure of another site, a failure after the account, or an end
// before it, dies before any value past the fault reaches the caller, and an account an adapter hung a token on comes out as exactly its site and id. The
// adapters are made by hand here, past the types where a broken one would be. It runs in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Cause, Effect, Exit, Option, Redacted, Stream } from "effect";
import { accountNumber, displays, secretForms, showsAny, tokenText } from "./Accounts.test-support.ts";
import { Accounts, type Authorizing, type OutsideAccount } from "./Accounts.ts";
import { AccountsUnavailable, NotAuthorized } from "./Errors.ts";
import { AccountId, Site } from "./Ids.ts";
import { SEED } from "./Keys.test-support.ts";

const texture = Arbitrary.all({ id: accountNumber, token: tokenText, code: tokenText });

/** What a caller of a wrapped adapter saw: every value, and how the stream ended. */
const runWrapped = (adapter: Accounts["Service"]) =>
  Effect.gen(function* () {
    const seen: Array<Authorizing> = [];
    const exit = yield* Effect.exit(
      Stream.runForEach(Accounts.make(adapter).authorize, (value) => Effect.sync(() => seen.push(value))),
    );

    return { seen, exit };
  });

/** Whether a stream died: a defect, and no typed failure. */
const died = (exit: Exit.Exit<void, unknown>): boolean =>
  Exit.isFailure(exit) && Cause.hasDies(exit.cause) && Option.isNone(Cause.findErrorOption(exit.cause));

// AC6. Plant: take the values as given (the order lines land); forward the adapter's account object (the token stays on it).
it.effect.prop(
  "AC6 make refuses a broken adapter: an authorized with no show, two shows, two authorized, a value after authorized, an account of another site, a failure naming another site, a failure after authorized, and an end before authorized each die, with no value past the fault reaching the caller; an account with a token hung on it comes out as exactly its site and id, and the token shows nowhere",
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
        { note: "two authorized", authorize: values(show, authorized, authorized), before: [show, authorized] },
        { note: "a show after authorized", authorize: values(show, authorized, show), before: [show, authorized] },
        { note: "an account of another site", authorize: values(show, elsewhere), before: [show] },
        {
          note: "a failure naming another site",
          authorize: Stream.concat(values(show), Stream.fail(new NotAuthorized({ site: other, reason: "denied" }))),
          before: [show],
        },
        {
          note: "an unavailability naming another site",
          authorize: Stream.fail(new AccountsUnavailable({ site: other, reason: "unreachable" })),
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
      expect(last?._tag === "authorized" ? { ...last.account } : undefined, "the very site and id").toEqual({
        site,
        id,
      });
      expect(showsAny(seen.flatMap(displays), secretForms(drawn.token)), "the token shows nowhere").toEqual([]);
    }),
  { arbitrary: { runs: 5, seed: SEED } },
);
