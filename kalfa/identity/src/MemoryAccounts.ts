/**
 * The memory site: an `Accounts` adapter kept in the process, for tests and for an app run with no outside site. Part of the `@kalfa/identity/memory` entry
 * point.
 *
 * **Details**
 *
 * `accounts(site)` builds a new site each time its layer is built, with its control service, `MemorySite`. `script` queues what the site answers next: an
 * authorize of an account (its number and the token the site hands out for it), or a refusal (`deny`, `expire`, `unreachable`, `rateLimited`, or `refuse`
 * with the reason the site says no to our app with). Each run of
 * `authorize` takes the next answer; none left is a defect. An authorize shows a fixed code and address, then, as a real site does, looks the account's number
 * up by the token it handed out, drops the token, and answers the account. A denial and an expiry come after the code is shown; an unreachable site and a
 * refusal of our app fail before. It goes through `Accounts.make`, as every adapter does. It imports no kalfa package.
 */
import { Context, Effect, Layer, Option, Redacted, Ref, Stream } from "effect";

import { Accounts, type Authorizing } from "./Accounts.ts";
import type { Scripted } from "./AccountsTest.ts";
import { AccountsUnavailable, AppRefused, NotAuthorized } from "./Errors.ts";
import type { AccountId, Site } from "./Ids.ts";

/**
 * The memory site's control: script what it answers next.
 *
 * @category services
 */
export class MemorySite extends Context.Service<
  MemorySite,
  { readonly script: (answer: Scripted) => Effect.Effect<void> }
>()("@kalfa/identity/MemorySite") {}

/** The code the memory site shows, and where. */
const CODE = "MEMO-RY42";

const ADDRESS = "https://memory.invalid/device";

/** What the site holds: the answers still to give, oldest first, and the account each token it handed out stands for. */
interface Held {
  readonly queue: ReadonlyArray<Scripted>;
  readonly tokens: ReadonlyMap<string, AccountId>;
}

/**
 * A new memory site of this name for each build, with its control.
 *
 * @category layers
 */
export const accounts = (site: Site): Layer.Layer<Accounts | MemorySite> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const held = yield* Ref.make<Held>({ queue: [], tokens: new Map() });

      const script = (answer: Scripted) =>
        Ref.update(held, (now) => ({
          queue: [...now.queue, answer],
          tokens:
            answer._tag === "authorize"
              ? new Map([...now.tokens, [answer.token, answer.id]])
              : now.tokens,
        }));

      const next = Ref.modify(held, (now): readonly [Option.Option<Scripted>, Held] => {
        const [first, ...rest] = now.queue;

        return first === undefined
          ? [Option.none(), now]
          : [Option.some(first), { ...now, queue: rest }];
      });

      const show: Authorizing = { _tag: "show", code: Redacted.make(CODE), address: ADDRESS };

      // The account a token stands for, read as a site's own account call reads it; the token goes no further.
      const accountFor = (token: string) =>
        Effect.flatMap(Ref.get(held), (now) =>
          Option.match(Option.fromNullishOr(now.tokens.get(token)), {
            onNone: () => Effect.die(new Error("the memory site handed out no such token")),
            onSome: (id): Effect.Effect<Authorizing> =>
              Effect.succeed({ _tag: "authorized", account: { site, id } }),
          }),
        );

      const answered = (
        answer: Scripted,
      ): Stream.Stream<Authorizing, NotAuthorized | AccountsUnavailable | AppRefused> => {
        switch (answer._tag) {
          case "authorize":
            return Stream.concat(Stream.succeed(show), Stream.fromEffect(accountFor(answer.token)));
          case "deny":
            return Stream.concat(
              Stream.succeed(show),
              Stream.fail(new NotAuthorized({ site, reason: "denied" })),
            );
          case "expire":
            return Stream.concat(
              Stream.succeed(show),
              Stream.fail(new NotAuthorized({ site, reason: "expired" })),
            );
          case "unreachable":
            return Stream.fail(new AccountsUnavailable({ site, reason: "unreachable" }));
          case "refuse":
            return Stream.fail(new AppRefused({ site, reason: answer.reason }));
          case "rateLimited":
            return Stream.concat(
              Stream.succeed(show),
              Stream.fail(new AccountsUnavailable({ site, reason: "rateLimited" })),
            );
        }
      };

      const authorize = Stream.unwrap(
        Effect.flatMap(next, (answer) =>
          Option.match(answer, {
            onNone: () => Effect.die(new Error("the memory site has no answer scripted")),
            onSome: (each) => Effect.succeed(answered(each)),
          }),
        ),
      );

      return Context.make(Accounts, Accounts.make({ site, authorize })).pipe(
        Context.add(MemorySite, MemorySite.of({ script })),
      );
    }),
  );
