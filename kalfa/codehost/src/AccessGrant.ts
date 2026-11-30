/**
 * An access grant: a short-lived credential the host gives one host account for one repository and some actions. This file holds the ask, what was
 * given, the service that gives one, and `make`, which wraps an adapter's one function.
 *
 * **Details**
 *
 * An ask names one repository, its actions, and the key of the app's proof. Asking for a grant needs that proof: the key stays in the Effect's
 * needs until the app's permission check gives it, so a program with no check does not run. The grant reads only the proof's `object`, which must
 * be `object(repository)` exactly; a proof for any other object is a fault in the code and dies before the host is asked (decision 0057).
 *
 * The host's answer is then checked in a fixed order, the same on every host: it opens exactly the asked repository, every asked action, no action
 * that was not asked unless `codehost.grant.wider` allows it, and it is not already out of time. Its expiry is the sooner of the host's own and
 * `codehost.grant.lasts` from the moment the grant was asked. The secret sits beside a Schema of everything else, so no codec can write it.
 */
import { Context, DateTime, type Duration, Effect, type Redacted, Schema } from "effect";
import {
  GrantRefused,
  type GrantError,
  type HostRefused,
  type HostUnavailable,
  type HostUnreadable,
} from "./Errors.ts";
import * as HostAccount from "./HostAccount.ts";
import { ACTIONS, Action, ordered } from "./internal/action.ts";
import { Answered } from "./internal/answered.ts";
import { RepositoryPath } from "./RepositoryPath.ts";
import type * as Settings from "./Settings.ts";

export { ACTIONS, Action, Answered };

// Each action comes after the one before it in `ACTIONS`: no repeat, and the one order.
const inOrder = (actions: ReadonlyArray<Action>): boolean =>
  actions.every(
    (action, index) => index === 0 || ACTIONS.indexOf(actions[index - 1] ?? action) < ACTIONS.indexOf(action),
  );

/**
 * Schema for the actions of an ask or a grant: at least one, with no repeat, in the order of `ACTIONS`. Two equal lists are then the same bytes.
 *
 * @category models
 */
export const Actions = Schema.Array(Action).check(
  Schema.isMinLength(1),
  Schema.makeFilter(
    (actions: ReadonlyArray<Action>) => inOrder(actions) || "Expected actions with no repeat, in the glossary's order",
  ),
);

export type Actions = typeof Actions.Type;

/**
 * What an access grant reads from a proof: the object the app's permission check was for. Any value with this text counts, so a proof is whatever
 * the app's Permissions makes.
 *
 * @category models
 */
export interface Proof {
  readonly object: string;
}

/**
 * The object a permission check names for an ask of this repository: `repository:` and the path, byte for byte.
 *
 * @category constructors
 */
export const object = <P extends string>(repository: P): `repository:${P}` => `repository:${repository}`;

/**
 * The span's attributes of an ask, and what a record keeps of it: the repository and the asked actions, with no proof and no key.
 *
 * @category models
 */
export interface AskAttributes {
  readonly "kalfa.codehost.repository": string;
  readonly "kalfa.codehost.grant.asked": ReadonlyArray<Action>;
}

/**
 * An ask for an access grant: one repository, its actions, the object a proof must name, and the key of the app's proof. Only `ask` makes one.
 *
 * @category models
 */
export class Ask<I> {
  // A `#` member, so no object made by hand can match an `Ask`: only `make` gives one.
  readonly #proof: Context.Key<I, Proof>;
  readonly repository: RepositoryPath;
  readonly actions: Actions;
  readonly object: `repository:${string}`;
  readonly attributes: AskAttributes;

  private constructor(repository: RepositoryPath, actions: Actions, proof: Context.Key<I, Proof>) {
    this.repository = repository;
    this.actions = actions;
    this.object = object(repository);
    this.attributes = { "kalfa.codehost.repository": repository, "kalfa.codehost.grant.asked": actions };
    this.#proof = proof;
  }

  /** The key of the app's proof, which the grant asks for in its needs. */
  get proof(): Context.Key<I, Proof> {
    return this.#proof;
  }

  /** An ask of one repository and at least one action. Repeats are dropped and the actions put in the order of `ACTIONS`. */
  static make<I>(
    repository: RepositoryPath,
    actions: readonly [Action, ...Array<Action>],
    options: { readonly proof: Context.Key<I, Proof> },
  ): Ask<I> {
    return new Ask(repository, Schema.decodeSync(Actions)(ordered(actions)), options.proof);
  }
}

/**
 * Makes an ask: one repository, at least one action, and the key of the app's proof. Repeats are dropped and the actions put in the order of
 * `ACTIONS`.
 *
 * @category constructors
 */
export const ask = <I>(
  repository: RepositoryPath,
  actions: readonly [Action, ...Array<Action>],
  options: { readonly proof: Context.Key<I, Proof> },
): Ask<I> => Ask.make(repository, actions, options);

/**
 * What an adapter is asked: the repository and the actions, with no proof and no key.
 *
 * @category models
 */
export class Asked extends Schema.Class<Asked, { readonly brand: unique symbol }>("@kalfa/codehost/AccessGrant/Asked")({
  repository: RepositoryPath,
  actions: Actions,
}) {}

/**
 * An access grant as given, everything but its secret: who it acts as, the one repository it opens, the actions it really opens, and the first
 * instant it opens nothing. Plain, a Schema, and safe to record.
 *
 * @category models
 */
export class Given extends Schema.Class<Given, { readonly brand: unique symbol }>("@kalfa/codehost/AccessGrant/Given")({
  account: HostAccount.HostAccount,
  repository: RepositoryPath,
  actions: Actions,
  expires: Schema.DateTimeUtc,
}) {}

/**
 * A short-lived credential: what was given, and the secret, hidden. It is not a Schema, so no codec can write the secret; a record keeps `given`.
 *
 * @category models
 */
export class AccessGrant {
  readonly given: Given;
  readonly secret: Redacted.Redacted<string>;

  constructor(fields: { readonly given: Given; readonly secret: Redacted.Redacted<string> }) {
    this.given = fields.given;
    this.secret = fields.secret;
  }

  /** True when the grant opens this action on this repository, exact text, at this instant: before `expires`, never at it. */
  opens(repository: RepositoryPath, action: Action, at: DateTime.Utc): boolean {
    return (
      repository === this.given.repository &&
      this.given.actions.includes(action) &&
      DateTime.isLessThan(at, this.given.expires)
    );
  }
}

/**
 * What an adapter answers: the account the grant acts as, the repositories and the actions the host really opened, the host's own expiry, and the
 * secret. `"all"` is the host's word for every repository it can reach.
 *
 * @category models
 */
export interface Answer {
  readonly account: HostAccount.HostAccount;
  readonly repositories: "all" | ReadonlyArray<RepositoryPath>;
  readonly actions: ReadonlyArray<Action>;
  readonly expires: DateTime.Utc;
  readonly secret: Redacted.Redacted<string>;
}

/**
 * What an adapter fills: one function, which asks the host and answers what it really gave.
 *
 * @category models
 */
export type Give = (asked: Asked) => Effect.Effect<Answer, HostUnavailable | HostRefused | HostUnreadable>;

/**
 * The service that gives access grants. It is its own service, beside `CodeHost` and the writers, so a program that only reads or writes cannot ask
 * for one.
 *
 * @category services
 */
export class AccessGrants extends Context.Service<
  AccessGrants,
  { readonly grant: <I>(ask: Ask<I>) => Effect.Effect<AccessGrant, GrantError, I> }
>()("@kalfa/codehost/AccessGrants") {}

/** What the rule reads besides the ask and the answer: when the grant was asked, how long it may last, and whether it may open more than asked. */
interface Bounds {
  readonly asked: DateTime.Utc;
  readonly lasts: Duration.Duration;
  readonly wider: boolean;
}

// The answer must open exactly the asked repository, as exact text, and no other.
const sameRepository = <I>(ask: Ask<I>, answer: Answer): boolean =>
  answer.repositories !== "all" && answer.repositories.length === 1 && answer.repositories[0] === ask.repository;

// The rule, steps 3 to 7: the repository, the actions (narrower, then wider), the expiry, then the grant and its success attributes.
const check = Effect.fnUntraced(function* <I>(ask: Ask<I>, answer: Answer, bounds: Bounds) {
  const opened = ordered(answer.actions);

  const refuse = (reason: GrantRefused["reason"]) =>
    Effect.andThen(
      Effect.annotateCurrentSpan({ "kalfa.codehost.grant.refused": reason }),
      Effect.fail(
        new GrantRefused({
          reason,
          asked: ask.actions,
          opened,
          answered: new Answered({
            account: answer.account,
            repositories: answer.repositories,
            actions: answer.actions,
            expires: answer.expires,
          }),
        }),
      ),
    );

  if (!sameRepository(ask, answer)) {
    return yield* refuse("repositories");
  }

  if (ask.actions.some((action) => !opened.includes(action))) {
    return yield* refuse("narrower");
  }

  const wider = opened.some((action) => !ask.actions.includes(action));

  if (wider && !bounds.wider) {
    return yield* refuse("wider");
  }

  const expires = DateTime.min(DateTime.addDuration(bounds.asked, bounds.lasts), answer.expires);
  const answered = yield* DateTime.now;

  if (!DateTime.isGreaterThan(expires, answered)) {
    return yield* refuse("expired");
  }

  const given = new Given({
    account: answer.account,
    repository: ask.repository,
    actions: Schema.decodeSync(Actions)(opened),
    expires,
  });

  yield* Effect.annotateCurrentSpan({
    "kalfa.codehost.grant.opened": given.actions,
    "kalfa.codehost.grant.expires": DateTime.formatIso(expires),
    "kalfa.codehost.grant.wider": wider,
  });

  return new AccessGrant({ given, secret: answer.secret });
});

/**
 * Wraps an adapter's `give` into the service: the proof check, the rule, and one `codehost.grant` span for each grant. It hands `give` each ask once
 * and never retries.
 *
 * **Details**
 *
 * The span holds the repository and the asked actions; on success the opened actions, `expires` as ISO text and whether the grant opens more than
 * asked; on a refusal its reason. No span holds the secret or the account.
 *
 * @category constructors
 */
export const make = (give: Give, settings: Settings.GrantValues): AccessGrants["Service"] => {
  const lasts = Schema.decodeSync(Schema.DurationFromString)(settings.lasts);

  return {
    grant: Effect.fn("codehost.grant")(function* <I>(ask: Ask<I>) {
      yield* Effect.annotateCurrentSpan({ ...ask.attributes });

      const proof = yield* ask.proof;

      if (proof.object !== ask.object) {
        return yield* Effect.die(`the proof is for ${proof.object}, not for ${ask.object}`);
      }

      // Before the host is asked, so a slow answer never makes a grant last longer.
      const asked = yield* DateTime.now;
      const answer = yield* give(new Asked({ repository: ask.repository, actions: ask.actions }));

      return yield* check(ask, answer, { asked, lasts, wider: settings.wider });
    }),
  };
};
