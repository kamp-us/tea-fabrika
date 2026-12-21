/**
 * An account on another site, what authorizing our app there gives, and the `Accounts` port that runs it on one site.
 *
 * **Details**
 *
 * A human links an account on another site by authorizing our app there: the site shows a code at an address, the person says yes, and the site tells us the
 * account's number. A run that gives no account ends in one of three failures: the person said no (`NotAuthorized`), the site could not answer
 * (`AccountsUnavailable`), or the site said no to our app itself (`AppRefused`). The adapter of a site holds whatever token the site hands out inside its own run, reads the account's number with it, and drops it before
 * it answers: no value this port gives has a token, so no project, change, span or error past it can hold one. `Accounts.make` wraps an adapter so every
 * adapter gets the same checks and one span: exactly one `show`, then exactly one `authorized` of the adapter's own site, then the end. Each value is read
 * again through its schema, which keeps only its own fields, so a token an adapter wrongly hangs on a value is gone, and a failure is made again from its site
 * and reason. A defect of the adapter dies again with no cause kept, so a token it died with stays behind. A broken order, an account or a failure of another site, or a value that is not one of these is a bug in the adapter, and the stream dies; the
 * defect names the fault and never the value.
 */
import { Cause, Context, Effect, Option, Ref, Result, Schema, Stream } from "effect";

import { AccountsUnavailable, AppRefused, NotAuthorized } from "./Errors.ts";
import { AccountId, Site } from "./Ids.ts";

/**
 * An account on another site: the site and the site's own number for it. Two are the same account when both fields are equal.
 *
 * @category models
 */
export const OutsideAccount = Schema.Struct({ site: Site, id: AccountId });

export type OutsideAccount = typeof OutsideAccount.Type;

/**
 * What an authorize gives, in order: what the person is shown (the code, hidden from every printed form, and the address to type it at), then the account the
 * site answered with.
 *
 * @category models
 */
export const Authorizing = Schema.TaggedUnion({
  show: { code: Schema.Redacted(Schema.String), address: Schema.String },
  authorized: { account: OutsideAccount },
});

export type Authorizing = typeof Authorizing.Type;

/** The one stream of an adapter: show, then authorized. */
type Authorize = Stream.Stream<Authorizing, Refusal>;

/** How an authorize ends with no account: the person's no, a site that could not answer, or a site that said no to our app itself. */
type Refusal = NotAuthorized | AccountsUnavailable | AppRefused;

/** Where a run stands: nothing yet, the code shown, or the account given. */
type Stage = "start" | "shown" | "authorized";

// The default keeps only the schema's own fields, so a token hung on a value is dropped.
const decode = Schema.decodeUnknownResult(Authorizing);

const decodeFailure = Schema.decodeUnknownResult(
  Schema.Union([NotAuthorized, AccountsUnavailable, AppRefused]),
);

/** A failure made again from its site and reason alone, so nothing an adapter hung on it gets past. */
const remade = (failure: Refusal): Refusal => {
  switch (failure._tag) {
    case "NotAuthorized":
      return new NotAuthorized({ site: failure.site, reason: failure.reason });
    case "AccountsUnavailable":
      return new AccountsUnavailable({ site: failure.site, reason: failure.reason });
    case "AppRefused":
      return new AppRefused({ site: failure.site, reason: failure.reason });
  }
};

/** A bug in the adapter: the stream dies, with the fault and never the value, which may hold what no span or error may. */
const fault = (site: Site, what: string): Effect.Effect<never> =>
  Effect.die(new Error(`the ${site} adapter of Accounts ${what}`));

/** One value of the adapter, read again and checked against where the run stands. */
const step = (site: Site, stage: Ref.Ref<Stage>, value: unknown): Effect.Effect<Authorizing> =>
  Effect.gen(function* () {
    const now = yield* Ref.get(stage);
    const read = decode(value);

    if (Result.isFailure(read)) {
      return yield* fault(site, "answered a value that is no show and no authorized");
    }

    const authorizing = read.success;

    if (authorizing._tag === "show") {
      if (now !== "start") {
        return yield* fault(
          site,
          `answered a show after a ${now === "shown" ? "show" : "authorized"}`,
        );
      }

      yield* Ref.set(stage, "shown");

      return authorizing;
    }

    if (now !== "shown") {
      return yield* fault(
        site,
        now === "start" ? "answered an authorized before a show" : "answered a second authorized",
      );
    }

    if (authorizing.account.site !== site) {
      return yield* fault(site, `answered an account of ${authorizing.account.site}`);
    }

    yield* Ref.set(stage, "authorized");
    yield* Effect.annotateCurrentSpan({
      "kalfa.identity.answer": "authorized",
      "kalfa.identity.account": authorizing.account.id,
    });

    return authorizing;
  });

/** A failure of the adapter, made again from its site and reason, or a defect when it is of another site, of no known kind, or after the account. */
const refused = (
  site: Site,
  stage: Ref.Ref<Stage>,
  error: unknown,
): Effect.Effect<never, Refusal> =>
  Effect.gen(function* () {
    if ((yield* Ref.get(stage)) === "authorized") {
      return yield* fault(site, "failed after an authorized");
    }

    const made = decodeFailure(error);

    if (Result.isFailure(made)) {
      return yield* fault(site, "failed with no NotAuthorized, AccountsUnavailable or AppRefused");
    }

    const failure = made.success;

    if (failure.site !== site) {
      return yield* fault(site, `failed naming ${failure.site}`);
    }

    yield* Effect.annotateCurrentSpan({ "kalfa.identity.answer": failure.reason });

    return yield* Effect.fail(remade(failure));
  });

/**
 * How the adapter's stream stopped short of its end: a defect of its own dies again with no cause kept, since what it died with may hold a token; a failure is
 * checked and made again; an interrupt passes through.
 */
const stopped = (
  site: Site,
  stage: Ref.Ref<Stage>,
  cause: Cause.Cause<unknown>,
): Effect.Effect<never, Refusal> => {
  if (Cause.hasDies(cause)) {
    return fault(site, "died");
  }

  return Option.match(Cause.findErrorOption(cause), {
    // No failure and no defect: only an interrupt, which passes through as one, keeping which fiber stopped it.
    onNone: () =>
      Effect.failCause(Cause.fromReasons(cause.reasons.filter(Cause.isInterruptReason))),
    onSome: (error) => refused(site, stage, error),
  });
};

/** The end of the adapter's stream: a defect unless the account came. */
const ended = (site: Site, stage: Ref.Ref<Stage>): Effect.Effect<void> =>
  Effect.flatMap(Ref.get(stage), (now) =>
    now === "authorized"
      ? Effect.void
      : fault(site, `ended ${now === "start" ? "with nothing" : "after the show"}`),
  );

/**
 * The port the core declares: one site, and the stream that authorizes our app there and answers the account. An app with two sites gives two layers.
 *
 * @category services
 */
export class Accounts extends Context.Service<
  Accounts,
  {
    readonly site: Site;
    /** Show, then authorized, then the end; or `NotAuthorized`, `AccountsUnavailable` or `AppRefused`. No value holds a token. */
    readonly authorize: Authorize;
  }
>()("@kalfa/identity/Accounts") {
  /**
   * Wraps an adapter: one `identity.authorize` span per run, with the site, the answer and, when authorized, the account's number; the order checked; each
   * value read again through its schema and each failure made again, so nothing an adapter hangs on them gets past.
   */
  static make(adapter: {
    readonly site: Site;
    readonly authorize: Authorize;
  }): Accounts["Service"] {
    const site = adapter.site;

    return {
      site,
      authorize: Stream.unwrap(
        Effect.map(Ref.make<Stage>("start"), (stage) =>
          adapter.authorize.pipe(
            Stream.catchCause((cause) => Stream.fromEffect(stopped(site, stage, cause))),
            Stream.mapEffect((value) => step(site, stage, value)),
            Stream.concat(Stream.fromEffectDrain(ended(site, stage))),
            Stream.withSpan("identity.authorize", { attributes: { "kalfa.identity.site": site } }),
          ),
        ),
      ),
    };
  }
}
