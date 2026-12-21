/**
 * An access grant: a short-lived credential the host gives one host account for one repository and some actions. This file holds the ask, what was
 * given, the service that gives one, and `make`, which wraps an adapter's one function.
 *
 * **Details**
 *
 * An ask names one repository, its actions, and the key of the app's proof, and is frozen when made. Asking for a grant needs that proof: the key stays in the Effect's
 * needs until the app's permission check gives it, so a program with no check does not run. Only the app, which made the key, can fill it; an ask
 * does not give it back. What the host gives for an ask (`gives`) is known
 * before it is asked: the asked actions and every one it cannot give apart from them. The grant reads the proof's `object`, which must be
 * `object(repository)` exactly, and its `actions`, which must hold every action the host gives; any other proof is a fault in the code and dies
 * before the host is asked (decision 1796).
 *
 * The host's answer is then checked in a fixed order, the same on every host: it opens exactly the asked repository, every asked action, no action
 * outside what the host gives unless `codehost.grant.wider` allows it, and it is not already out of time. Its expiry is the sooner of the host's own and
 * `codehost.grant.lasts` from the moment the grant was asked. The secret sits beside a Schema of everything else, so no codec can write it. An
 * answer the check refuses, or that an interrupt keeps from the caller, is revoked at once with the revoke it carries, since nobody holds its
 * secret; a grant it gives is not.
 */
import { Context, DateTime, type Duration, Effect, Option, type Redacted, Schema } from "effect";

import {
  GrantRefused,
  type GrantError,
  type HostRefused,
  type HostUnavailable,
  type HostUnreadable,
} from "./Errors.ts";
import * as HostAccount from "./HostAccount.ts";
import { ACTIONS, Action, Actions, ordered } from "./internal/action.ts";
import { Answered } from "./internal/answered.ts";
import { RepositoryId } from "./internal/repositoryId.ts";
import { RepositoryPath } from "./RepositoryPath.ts";
import type * as Settings from "./Settings.ts";

export { ACTIONS, Action, Actions, Answered, RepositoryId };

/**
 * What an access grant reads from a proof: the object the app's permission check was for, and the actions it allowed there. The app's guard
 * builds it after its checks, `{ object, actions: grants.gives(ask.actions) }`.
 *
 * @category models
 */
export interface Proof {
  readonly object: string;
  readonly actions: ReadonlyArray<Action>;
}

/**
 * The object a permission check names for an ask of this repository: `repository:` and the path, byte for byte.
 *
 * @category constructors
 */
export const object = <P extends string>(repository: P): `repository:${P}` =>
  `repository:${repository}`;

/**
 * The span's attributes of an ask, and what a record keeps of it: the repository and the asked actions, with no proof and no key.
 *
 * @category models
 */
export interface AskAttributes {
  readonly "kalfa.codehost.repository": string;
  readonly "kalfa.codehost.grant.asked": ReadonlyArray<Action>;
}

// The reader of an ask's proof key. `Ask`'s static block sets it when the class is defined, before any ask exists; the file never exports it, so
// only `make` reads the key, and no holder of an ask can fill the proof with no check.
let readProof: <I>(ask: Ask<I>) => Context.Key<I, Proof>;

/**
 * An ask for an access grant: one repository, its actions, the object a proof must name, and the key of the app's proof. Only `ask` makes one.
 * It is frozen when made, its actions and attributes too, and its class and prototype when the class is defined, so what the guard checked is
 * what the host is asked.
 *
 * @category models
 */
export class Ask<I> {
  // A `#` member, so no object made by hand can match an `Ask` (only `make` gives one), and no code outside this file reads the key.
  readonly #proof: Context.Key<I, Proof>;
  readonly repository: RepositoryPath;
  readonly actions: Actions;
  readonly object: `repository:${string}`;
  readonly attributes: AskAttributes;

  // Takes the list as given: the copy it keeps is read once through `Actions` and frozen, so no caller's list is frozen or kept.
  private constructor(
    repository: RepositoryPath,
    actions: ReadonlyArray<Action>,
    proof: Context.Key<I, Proof>,
  ) {
    const owned = Object.freeze(Schema.decodeSync(Actions)(ordered(actions)));

    this.repository = repository;
    this.actions = owned;
    this.object = object(repository);
    this.attributes = Object.freeze({
      "kalfa.codehost.repository": repository,
      "kalfa.codehost.grant.asked": owned,
    });
    this.#proof = proof;
    Object.freeze(this);
  }

  /** An ask of one repository and at least one action. Repeats are dropped and the actions put in the order of `ACTIONS`. */
  static make<I>(
    repository: RepositoryPath,
    actions: readonly [Action, ...Array<Action>],
    options: { readonly proof: Context.Key<I, Proof> },
  ): Ask<I> {
    return new Ask(repository, actions, options.proof);
  }

  static {
    readProof = (ask) => ask.#proof;
    Object.freeze(this.prototype);
    Object.freeze(this);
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
export class Asked extends Schema.Class<Asked, { readonly brand: unique symbol }>(
  "@kalfa/codehost/AccessGrant/Asked",
)({
  repository: RepositoryPath,
  actions: Actions,
}) {}

/**
 * An access grant as given, everything but its secret: who it acts as, the one repository it opens, what the host gives for the ask (the set the
 * app checked), the actions it really opens, and the first instant it opens nothing. Plain, a Schema, and safe to record.
 * `repositoryId` is the host's own number for that repository. This is what a record reads back, of any age: one made before the id was kept
 * has none. A grant the core just made holds a `Fresh`, whose id is always there.
 *
 * @category models
 */
export class Given extends Schema.Class<Given, { readonly brand: unique symbol }>(
  "@kalfa/codehost/AccessGrant/Given",
)({
  account: HostAccount.HostAccount,
  repository: RepositoryPath,
  repositoryId: Schema.optionalKey(RepositoryId),
  gives: Actions,
  actions: Actions,
  expires: Schema.DateTimeUtc,
}) {}

/**
 * What the core gives now: a `Given` whose repository id is always there, since every answer names the number of each repository it lists.
 * It is a `Given`, so a record keeps it as one and writes the same fields.
 *
 * @category models
 */
export class Fresh extends Given.extend<Fresh>("@kalfa/codehost/AccessGrant/Fresh")({
  repositoryId: RepositoryId,
}) {}

/**
 * A short-lived credential: what was given, and the secret, hidden. It is not a Schema, so no codec can write the secret; a record keeps `given`.
 *
 * @category models
 */
export class AccessGrant {
  readonly given: Fresh;
  readonly secret: Redacted.Redacted<string>;

  readonly revoke: Answer["revoke"];

  constructor(fields: {
    readonly given: Fresh;
    readonly secret: Redacted.Redacted<string>;
    readonly revoke?: Answer["revoke"];
  }) {
    this.given = fields.given;
    this.secret = fields.secret;
    this.revoke = fields.revoke ?? Effect.void;
  }

  /**
   * Why the grant does not open this action on this repository at this instant, or none when it does. From `expires` on it is `expired`,
   * whatever was asked, since a grant out of time opens nothing; before, a repository that is not the grant's (exact text) or an action it
   * does not open is `grant`.
   */
  refusal(
    repository: RepositoryPath,
    action: Action,
    at: DateTime.Utc,
  ): Option.Option<"expired" | "grant"> {
    if (!DateTime.isLessThan(at, this.given.expires)) {
      return Option.some("expired");
    }

    return repository === this.given.repository && this.given.actions.includes(action)
      ? Option.none()
      : Option.some("grant");
  }

  /** True when the grant opens this action on this repository, exact text, at this instant: before `expires`, never at it. */
  opens(repository: RepositoryPath, action: Action, at: DateTime.Utc): boolean {
    return Option.isNone(this.refusal(repository, action, at));
  }
}

/**
 * What an adapter answers: the account the grant acts as, the repositories and the actions the host really opened, the host's own expiry, the
 * secret, and how to end that secret at the host. Each listed repository is its path with the host's own number for it. `"all"` is the host's
 * word for every repository it can reach.
 *
 * @category models
 */
export interface Answer {
  readonly account: HostAccount.HostAccount;
  readonly repositories:
    | "all"
    | ReadonlyArray<{ readonly path: RepositoryPath; readonly id: RepositoryId }>;
  readonly actions: ReadonlyArray<Action>;
  readonly expires: DateTime.Utc;
  readonly secret: Redacted.Redacted<string>;
  /**
   * Ends this answer's secret at the host. The core runs it once when it refuses the answer, or an interrupt keeps it from the caller, and
   * never on a grant. A host that cannot end a secret early answers `Effect.void`.
   */
  readonly revoke: Effect.Effect<void, HostUnavailable | HostRefused | HostUnreadable>;
}

/**
 * What an adapter fills: one function, which asks the host and answers what it really gave. The core runs it with interrupts held, so an
 * answer always reaches the check or its revoke. `restore` lets them back in: wrap with it only a part that holds no secret the answer will
 * carry yet, or one under the adapter's own revoke. A `give` that never calls it cannot be interrupted.
 *
 * @category models
 */
export type Give = (
  asked: Asked,
  restore: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>,
) => Effect.Effect<Answer, HostUnavailable | HostRefused | HostUnreadable>;

/**
 * What a host gives for an ask: the asked actions and every one it cannot give apart from them, in the order of `ACTIONS`. Pure and known before the
 * host is asked, so the app's permission check runs on all of it.
 *
 * @category models
 */
export type Gives = (asked: Actions) => Actions;

/**
 * What a host that can give any set of actions exactly gives: the ask itself.
 *
 * @category constructors
 */
export const exactly: Gives = (asked) => asked;

/**
 * The service that gives access grants. It is its own service, beside `CodeHost` and the writers, so a program that only reads or writes cannot ask
 * for one. `gives` says what this host gives for an ask before it is asked: the set the app's check must allow.
 *
 * @category services
 */
export class AccessGrants extends Context.Service<
  AccessGrants,
  {
    readonly gives: Gives;
    readonly grant: <I>(ask: Ask<I>) => Effect.Effect<AccessGrant, GrantError, I>;
  }
>()("@kalfa/codehost/AccessGrants") {}

/** What the rule reads besides the ask and the answer: what the host gives, when the grant was asked, how long it may last, and whether it may open more. */
interface Bounds {
  readonly gives: Actions;
  readonly asked: DateTime.Utc;
  readonly lasts: Duration.Duration;
  readonly wider: boolean;
}

// The answer must open exactly the asked repository, as exact text, and no other: its id is the one the answer lists for it.
const askedRepositoryId = <I>(ask: Ask<I>, answer: Answer): Option.Option<RepositoryId> => {
  if (answer.repositories === "all" || answer.repositories.length !== 1) {
    return Option.none();
  }

  const [only] = answer.repositories;

  return only !== undefined && only.path === ask.repository ? Option.some(only.id) : Option.none();
};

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
          gives: bounds.gives,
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

  const repositoryId = askedRepositoryId(ask, answer);

  if (Option.isNone(repositoryId)) {
    return yield* refuse("repositories");
  }

  if (ask.actions.some((action) => !opened.includes(action))) {
    return yield* refuse("narrower");
  }

  // Judged against what the host gives, which the app checked: an action inside it is no wider.
  const wider = opened.some((action) => !bounds.gives.includes(action));

  if (wider && !bounds.wider) {
    return yield* refuse("wider");
  }

  const expires = DateTime.min(DateTime.addDuration(bounds.asked, bounds.lasts), answer.expires);
  const answered = yield* DateTime.now;

  if (!DateTime.isGreaterThan(expires, answered)) {
    return yield* refuse("expired");
  }

  const given = new Fresh({
    account: answer.account,
    repository: ask.repository,
    repositoryId: repositoryId.value,
    gives: bounds.gives,
    actions: Schema.decodeSync(Actions)(opened),
    expires,
  });

  yield* Effect.annotateCurrentSpan({
    "kalfa.codehost.grant.opened": given.actions,
    "kalfa.codehost.grant.expires": DateTime.formatIso(expires),
    "kalfa.codehost.grant.wider": wider,
  });

  return new AccessGrant({ given, secret: answer.secret, revoke: answer.revoke });
});

// A refused answer's revoke, run once. How it ended goes on the span and never changes the refusal: the secret also runs out on its own.
const revoked = (revoke: Answer["revoke"]) =>
  Effect.matchEffect(revoke, {
    onSuccess: () => Effect.annotateCurrentSpan({ "kalfa.codehost.grant.revoked": true }),
    onFailure: (error) =>
      Effect.annotateCurrentSpan({
        "kalfa.codehost.grant.revoked": false,
        "kalfa.codehost.grant.revoke.error": error._tag,
      }),
  });

/** What a host gives for an ask, if it is a host's: every asked action, each once, in the order of `ACTIONS`. */
const givenFor = (asked: Actions, gives: ReadonlyArray<Action>): boolean =>
  Schema.is(Actions)(gives) && asked.every((action) => gives.includes(action));

/**
 * Wraps an adapter's `give` and `gives` into the service: what the host gives, the proof check, the rule, and one `codehost.grant` span for each
 * grant. It hands `give` each ask once and never retries.
 *
 * **Details**
 *
 * `gives` must hold every asked action, each once, in the order of `ACTIONS`, and give no request: one that does not is a fault in the adapter, and
 * the grant dies before the proof is read. The proof must be for the ask's object and allow every action the host gives, else the grant dies and
 * the host is never asked. Once the proof passes, the span holds the repository, the asked actions and what the host gives; a grant that dies before
 * that leaves them off. On success the span holds the opened actions, `expires` as ISO text and whether the grant opens an action outside what the
 * host gives; on a refusal its reason. No span holds the secret or the account.
 * A refused answer is revoked before the refusal returns, and the span says whether that worked (`kalfa.codehost.grant.revoked`) and, when not, the
 * revoke's error (`kalfa.codehost.grant.revoke.error`); the refusal is the same either way. An interrupt waits while the host answers, except
 * where `give` restores, and an answer it keeps from the caller is revoked the same way.
 *
 * @category constructors
 */
export const make = (
  host: { readonly give: Give; readonly gives: Gives },
  settings: Settings.GrantValues,
): AccessGrants["Service"] => {
  const lasts = Schema.decodeSync(Schema.DurationFromString)(settings.lasts);

  return {
    gives: host.gives,
    grant: Effect.fn("codehost.grant")(function* <I>(ask: Ask<I>) {
      const gives = host.gives(ask.actions);

      if (!givenFor(ask.actions, gives)) {
        return yield* Effect.die(
          `the host gives [${gives.join(", ")}] for [${ask.actions.join(", ")}]: not every asked action, once, in order`,
        );
      }

      const proof = yield* readProof(ask);

      if (proof.object !== ask.object) {
        return yield* Effect.die(`the proof is for ${proof.object}, not for ${ask.object}`);
      }

      const unchecked = gives.filter((action) => !proof.actions.includes(action));

      if (unchecked.length > 0) {
        return yield* Effect.die(
          `the proof for ${ask.object} does not allow ${unchecked.join(", ")}, which the host gives`,
        );
      }

      // Only once the proof passes: before it, the ask is a claim no check has read.
      yield* Effect.annotateCurrentSpan({ ...ask.attributes, "kalfa.codehost.grant.gives": gives });

      // Before the host is asked, so a slow answer never makes a grant last longer.
      const asked = yield* DateTime.now;

      // Interrupts wait while the host answers, so no answer is dropped before its revoke is in place.
      return yield* Effect.uninterruptibleMask((restore) =>
        host.give(new Asked({ repository: ask.repository, actions: ask.actions }), restore).pipe(
          Effect.flatMap((answer) =>
            restore(check(ask, answer, { gives, asked, lasts, wider: settings.wider })).pipe(
              // In place before interrupts are let back in. On a refusal or an interrupt, never on a grant: nobody holds the secret.
              Effect.onError(() => revoked(answer.revoke)),
            ),
          ),
        ),
      );
    }),
  };
};
