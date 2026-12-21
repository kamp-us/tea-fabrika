/**
 * Asking GitHub for an access grant as the fabrikalfa App, behind the app's permission checks, with a record of every decision and of the
 * grant.
 *
 * **Details**
 *
 * An ask runs in this order, and each step runs only if the one before it allowed it:
 *
 * 1. Every action the host gives for the ask (`gives`, decision 2731) is checked for the asker on the repository, and each decision is kept
 *    before the next check. Any refusal ends the ask: no key is read and no request is sent.
 * 2. The app's permission to fetch its key is checked for `app:fabrikalfa` and kept. A refusal ends the ask the same way.
 * 3. The key is fetched through Secrets with that check's proof, the App logs in with it for this ask only, and GitHub is asked.
 * 4. What GitHub gave (`Granted`, with no secret) or why it gave nothing (`GrantFailed`) is kept.
 *
 * A grant needs the proof key `Checked`, which this module does not export. Its value is a `Passed`, which only `Passed.guard` makes, and only
 * after every check of `gives` passed: so a program that skips the guard does not compile. A failed keep stops the ask where it is.
 */
// oxlint-disable-next-line no-restricted-imports -- edge: the one module that asks for an access grant (X1)
import { AccessGrant, type Errors, RepositoryPath } from "@kalfa/codehost";
// oxlint-disable-next-line no-restricted-imports -- edge: the one module that joins the GitHub grant adapter (X1)
import * as CodeHostGitHub from "@kalfa/codehost/github";
// oxlint-disable-next-line no-restricted-imports -- edge: the one module that builds the App's login (X1)
import * as GitHub from "@kalfa/github";
// oxlint-disable-next-line no-restricted-imports -- edge: the one module that logs in as the App (X1)
import * as GitHubLive from "@kalfa/github/live";
import { LongestWait, Redirects } from "@kalfa/github/Settings";
import type { Failure, Refusal, RemoteLedger } from "@kalfa/ledger";
import {
  type Denied,
  Permission,
  type PermissionsUnavailable,
  type RelationshipStore,
} from "@kalfa/permissions";
import type {
  PublicKeys,
  Recorder,
  RouteMissing,
  RouteRefused,
  SecretsRefused,
  SecretsSettings,
  SecretsUnavailable,
} from "@kalfa/secrets";
// oxlint-disable-next-line no-restricted-imports -- edge: the one module that declares the App's key and starts Secrets with it (X1)
import { Secret, Secrets } from "@kalfa/secrets";
// oxlint-disable-next-line no-restricted-imports -- edge: Secrets here reads the App's key from the Worker's env through this store (X1)
import * as CloudflareStore from "@kalfa/secrets/cloudflare";
import {
  Context,
  Data,
  DateTime,
  Duration,
  Effect,
  Layer,
  Match,
  Option,
  Result,
  Schema,
} from "effect";
import type * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import type { HttpClient } from "effect/http";

import * as BotWrite from "./BotWrite.ts";
import * as ChangeRequest from "./ChangeRequest.ts";
import * as Comment from "./Comment.ts";
import * as CommitWrite from "./CommitWrite.ts";
import * as ConfigVariable from "./ConfigVariable.ts";
import type * as HostCommit from "./HostCommit.ts";
import {
  MayClose,
  MayComment,
  MayOpen,
  MayPostCheck,
  MayPush,
  MayPutHostSettings,
  MayPutRefRule,
  MayPutRepositoryVariable,
  MayRead,
  model,
} from "./Model.ts";
import {
  type AskId,
  Decided,
  drawId,
  Granted,
  GrantFailed,
  keep,
  type Record,
  type Why,
} from "./Record.ts";
import * as RepositoryVariable from "./RepositoryVariable.ts";
import * as Settings from "./Settings.ts";

/**
 * A bare grant asks for one repository and at least one action. Push and variable writes require separate typed asks.
 *
 * @category models
 */
export const Wanted = Schema.Struct({
  repository: RepositoryPath.RepositoryPath,
  actions: Schema.NonEmptyArray(
    Schema.Literals(
      AccessGrant.ACTIONS.filter(
        (action) => action !== "push" && action !== "putRepositoryVariable",
      ),
    ),
  ),
});

export type Wanted = typeof Wanted.Type;

/**
 * The app may fetch a secret: checked for `app:fabrikalfa` before the App's key is read. Not exported: no other module can check it, so
 * no other module can fetch the key.
 */
class MayFetch extends Permission<MayFetch>()("fabrikalfa/MayFetch", {
  model,
  on: "secret",
  permission: "fetch",
}) {}

/** The App's key: fetched only with `MayFetch`'s proof (decision 1796), from the store its route names. Not exported, as `MayFetch`. */
const AppKey = Secret.make("github/app-key", { fetch: MayFetch });

/**
 * The Secrets service over the Cloudflare store, with the App's key as its one declared secret: the service the grant fetches the key
 * through. Secrets answers only the declaration it was given, so no other module can fetch the key through it.
 *
 * @category secrets
 */
export const secrets = (
  settings: SecretsSettings.Values,
): Layer.Layer<
  Secrets.Secrets,
  RouteMissing | RouteRefused,
  Recorder.Recorder | PublicKeys.PublicKeys | CloudflareStore.WorkerVersion
> => Secrets.layer({ stores: [CloudflareStore.store], declared: [AppKey], settings });

/** The app itself, as the model names it: the subject of the key's fetch check. */
const APP = "app:fabrikalfa";

/** One check of an action: any permission class of the model on a repository, checked for an asker. */
interface ActionCheck {
  readonly check: (
    subject: `asker:${string}`,
    object: `repository:${string}`,
  ) => Effect.Effect<unknown, Denied | PermissionsUnavailable, RelationshipStore>;
}

/** Each action's check. A record of every action, so a ninth action does not compile until it has one. */
const may: { readonly [A in AccessGrant.Action]: ActionCheck } = {
  read: MayRead,
  push: MayPush,
  open: MayOpen,
  close: MayClose,
  postCheck: MayPostCheck,
  comment: MayComment,
  putRefRule: MayPutRefRule,
  putHostSettings: MayPutHostSettings,
  putRepositoryVariable: MayPutRepositoryVariable,
};

/** One ask as its records name it: who asked, its id, and what was asked. */
interface Asking {
  readonly asker: Settings.AskerName;
  readonly id: AskId;
  readonly wanted: {
    readonly repository: RepositoryPath.RepositoryPath;
    readonly actions: AccessGrant.Actions;
  };
}

/** The ledger's failures and refusals a keep passes on. */
type KeepError = Exclude<Refusal, { readonly _tag: "BadEntry" | "RevisionConflict" }> | Failure;

/** A decision as kept, with the proof when the check passed. */
interface Decision<P> {
  readonly record: Decided;
  readonly proof: Option.Option<P>;
}

/** Runs one check, keeps its decision as the n-th of the ask, and gives both back. A denial is a refused decision, never a failure. */
const decide = <P>(
  asking: Asking,
  n: number,
  checked: { readonly subject: string; readonly permission: string; readonly object: string },
  check: Effect.Effect<P, Denied | PermissionsUnavailable, RelationshipStore>,
): Effect.Effect<
  Decision<P>,
  PermissionsUnavailable | KeepError,
  RelationshipStore | RemoteLedger
> =>
  Effect.gen(function* () {
    const proof = yield* check.pipe(
      Effect.asSome,
      Effect.catchTag("Denied", () => Effect.succeedNone),
    );
    const record = new Decided({
      asker: asking.asker,
      ask: asking.id,
      at: yield* DateTime.now,
      for: checked,
      result: Option.isSome(proof) ? "allowed" : "refused",
    });

    yield* keep(record, n);

    return { record, proof };
  });

/** The brand of a passed guard. Not exported, and declared only, so no value outside `Passed` has the type. */
declare const PassedBrand: unique symbol;

/**
 * What the grant reads as the app's proof: the object and every action the host gives, each checked and allowed. Only `guard` makes one.
 */
class Passed implements AccessGrant.Proof {
  declare readonly [PassedBrand]: true;
  readonly object: string;
  readonly actions: AccessGrant.Actions;

  private constructor(object: string, actions: AccessGrant.Actions) {
    this.object = object;
    this.actions = actions;
  }

  /**
   * Checks every action the host gives for the ask, reading `gives` from the grants service itself, and keeps each decision. It gives the
   * decisions, and a `Passed` only when every one was allowed.
   */
  static readonly guard = (
    asking: Asking,
    ask: AccessGrant.Ask<Checked>,
    grants: AccessGrant.AccessGrants["Service"],
  ): Effect.Effect<
    { readonly decided: ReadonlyArray<Decided>; readonly passed: Option.Option<Passed> },
    PermissionsUnavailable | KeepError,
    RelationshipStore | RemoteLedger
  > =>
    Effect.gen(function* () {
      const gives = grants.gives(ask.actions);
      const subject = `asker:${asking.asker}` as const;
      const decisions = yield* Effect.forEach(gives, (action, index) =>
        decide(
          asking,
          index + 1,
          { subject, permission: action, object: ask.object },
          may[action].check(subject, ask.object),
        ),
      );
      const decided = decisions.map((each) => each.record);

      return {
        decided,
        passed: decisions.every((each) => Option.isSome(each.proof))
          ? Option.some(new Passed(ask.object, gives))
          : Option.none(),
      };
    });
}

export type {
  /**
   * The proof a grant reads, as a type only: a value of it comes from `Passed.guard` alone, so a plain `{ object, actions }` is none.
   *
   * @category models
   */
  Passed,
};

/** The key of the proof a grant needs. NOT exported: no other module can name it, and its value is a `Passed`. */
class Checked extends Context.Service<Checked, Passed>()("fabrikalfa/Grant/Checked") {}

/**
 * How an ask ended: a grant, a refusal by a check, or a grant every check allowed that did not come. Each holds the ask's records, in the
 * order they were kept.
 *
 * @category models
 */
export type Outcome = Data.TaggedEnum<{
  Granted: { readonly records: ReadonlyArray<Record> };
  Refused: { readonly records: ReadonlyArray<Record> };
  Failed: { readonly records: ReadonlyArray<Record>; readonly why: Why };
  Variable: { readonly reply: RepositoryVariable.Response };
  Comment: { readonly reply: Comment.Response };
  ChangeRequest: { readonly reply: ChangeRequest.Response };
  Commit: { readonly reply: CommitWrite.Response };
}>;

/**
 * Makes each outcome.
 *
 * @category constructors
 */
export const Outcome = Data.taggedEnum<Outcome>();

/** A GitHub that sends nothing: the grants service built over it reads `gives`, which asks no request. */
const unsent: GitHub.GitHub["Service"] = {
  send: () => Effect.die(new Error("no request leaves before every check passed")),
  poll: Duration.seconds(30),
};

/** Why a grant that every check allowed did not come: the host's refusal or failure, or a login that failed. */
const whyOf = (error: Errors.GrantError | GitHub.GitHubError | GitHub.RateLimited): Why =>
  Match.value(error).pipe(
    Match.tagsExhaustive({
      GrantRefused: (refused): Why => ({ reason: refused.reason }),
      HostUnavailable: (): Why => ({ reason: "host_unavailable" }),
      // Codehost's own word for the refusal: never its cause, which may hold what GitHub said.
      HostRefused: (refused): Why => ({ reason: "host_refused", refused: refused.reason }),
      HostUnreadable: (): Why => ({ reason: "host_unreadable" }),
      // The login is checked when its Layer is built, before any grant request: every failure there is the login's.
      GitHubError: (): Why => ({ reason: "login" }),
      RateLimited: (): Why => ({ reason: "login" }),
    }),
  );

/**
 * Every failure that stops an ask with no outcome: a keep the ledger failed or refused, a store of relationships that could not be read, and
 * a key fetch Secrets could not do or record. Records kept before it stay kept.
 *
 * @category errors
 */
export type GrantStopped = KeepError | PermissionsUnavailable | SecretsUnavailable | SecretsRefused;

/**
 * Asks for an access grant on `wanted.repository` for `wanted.actions`, as `asker`, with every check and record above. It answers the
 * outcome and its records; the grant itself, and its secret, go out of scope here.
 *
 * @category grants
 */
const run = (
  asker: Settings.AskerName,
  wanted:
    | Wanted
    | typeof ConfigVariable.Set.Type
    | typeof Comment.Wanted.Type
    | ChangeRequest.Wanted
    | typeof HostCommit.Wanted.Type,
): Effect.Effect<
  Outcome,
  GrantStopped,
  | RemoteLedger
  | RelationshipStore
  | Secrets.Secrets
  | HttpClient.HttpClient
  | SecureRandom.SecureRandom
  | Digest.Digest
  | Effect.Services<typeof Settings.group>
> =>
  Effect.gen(function* () {
    const settings = yield* Settings.group;
    const operation = "_tag" in wanted ? Option.some(wanted) : Option.none();
    const ask =
      "_tag" in wanted
        ? Match.valueTags(wanted, {
            CommentOnIssue: ({ on }) =>
              AccessGrant.ask(on.repository, ["comment"], { proof: Checked }),
            CommitOnBranch: ({ repository }) =>
              AccessGrant.ask(repository, ["push"], { proof: Checked }),
            OpenChangeRequest: ({ repository }) =>
              AccessGrant.ask(repository, ChangeRequest.actions, { proof: Checked }),
            CloseChangeRequest: ({ on }) =>
              AccessGrant.ask(on.repository, ChangeRequest.actions, { proof: Checked }),
            SetRepositoryVariable: ({ repository }) =>
              AccessGrant.ask(
                RepositoryPath.RepositoryPath.make(repository),
                ["putRepositoryVariable"],
                {
                  proof: Checked,
                },
              ),
          })
        : AccessGrant.ask(wanted.repository, wanted.actions, { proof: Checked });
    const exactComment = Option.exists(operation, (value) => value._tag === "CommentOnIssue");
    const exactPullRequests = Option.exists(
      operation,
      (value) => value._tag === "OpenChangeRequest" || value._tag === "CloseChangeRequest",
    );
    const exactPush = Option.exists(operation, (value) => value._tag === "CommitOnBranch");
    const grants = CodeHostGitHub.grants(
      exactComment || exactPullRequests || exactPush ? { ...settings, wider: false } : settings,
      { exactComment, exactPullRequests, exactPush },
    );
    const asking: Asking = {
      asker,
      id: yield* drawId,
      wanted: { repository: ask.repository, actions: ask.actions },
    };
    const kept = (record: Granted | GrantFailed) => Effect.as(keep(record, 0), record);
    const failed = (records: ReadonlyArray<Record>, why: Why) =>
      Effect.gen(function* () {
        const record = yield* kept(
          new GrantFailed({
            asker,
            ask: asking.id,
            at: yield* DateTime.now,
            for: asking.wanted,
            why,
          }),
        );

        return Outcome.Failed({ records: [...records, record], why });
      });

    // 1. Every action the host gives, checked and kept, refused ones included. `gives` asks no request.
    const unsentGrants = yield* Effect.provide(
      AccessGrant.AccessGrants,
      grants.pipe(Layer.provide(Layer.succeed(GitHub.GitHub, unsent))),
    );
    const { decided, passed } = yield* Passed.guard(asking, ask, unsentGrants);

    if (Option.isNone(passed)) {
      return Outcome.Refused({ records: decided });
    }

    // 2. The key, behind its own check, for the app.
    const fetch = yield* decide(
      asking,
      decided.length + 1,
      { subject: APP, permission: "fetch", object: AppKey.object },
      MayFetch.check(APP, AppKey.object),
    );
    const checks = [...decided, fetch.record];

    if (Option.isNone(fetch.proof)) {
      return Outcome.Refused({ records: checks });
    }

    const key = yield* MayFetch.provide(fetch.proof.value)(AppKey).pipe(
      Effect.asSome,
      Effect.catchTag("SecretMissing", () => Effect.succeedNone),
    );

    if (Option.isNone(key)) {
      return yield* failed(checks, { reason: "key_missing" });
    }

    const login = GitHubLive.layer({
      login: new GitHub.Login.App({ appId: settings.id, key: key.value }),
      settings: Option.isNone(operation)
        ? settings
        : {
            ...settings,
            longestWait: LongestWait.make("0 seconds"),
            redirects: Redirects.make(0),
          },
    });
    const provision = AccessGrant.AccessGrants.use((grants) => grants.grant(ask)).pipe(
      Effect.provideService(Checked, passed.value),
      Effect.provide(grants),
    );
    const use = Effect.gen(function* () {
      const given = yield* (
        Option.isNone(operation)
          ? provision
          : Effect.acquireRelease(provision, (grant) => Effect.ignore(grant.revoke), {
              interruptible: true,
            })
      ).pipe(Effect.result);
      if (Result.isFailure(given)) {
        return yield* failed(checks, whyOf(given.failure));
      }

      const record = yield* kept(
        new Granted({
          asker,
          ask: asking.id,
          at: yield* DateTime.now,
          for: asking.wanted,
          given: given.success.given,
        }),
      );
      const records = [...checks, record];
      if (Option.isNone(operation)) {
        return Outcome.Granted({ records });
      }

      const fields = { asker, ask: asking.id };
      // A bot write names its repository by GitHub's repository id; a grant that kept none starts no write (409 no_repository_id).
      const repository = BotWrite.repositoryOf(given.success.given);
      const writeChangeRequest = (changeRequest: ChangeRequest.Wanted) =>
        Option.match(repository, {
          onNone: () =>
            Effect.succeed(
              Outcome.ChangeRequest({
                reply: { code: 409, records, refused: "no_repository_id" },
              }),
            ),
          onSome: (named) =>
            ChangeRequest.write(
              changeRequest,
              { ...fields, repository: named },
              records,
              CodeHostGitHub.granted(given.success, settings),
            ).pipe(Effect.map((reply) => Outcome.ChangeRequest({ reply }))),
        });
      return yield* Match.valueTags(operation.value, {
        OpenChangeRequest: writeChangeRequest,
        CloseChangeRequest: writeChangeRequest,
        SetRepositoryVariable: (variable) =>
          RepositoryVariable.set(variable, { ...fields, repository: ask.repository }, records).pipe(
            Effect.provide(CodeHostGitHub.repositoryVariables(given.success)),
            Effect.map((reply) => Outcome.Variable({ reply })),
          ),
        CommentOnIssue: (comment) =>
          Option.match(repository, {
            onNone: () =>
              Effect.succeed(
                Outcome.Comment({ reply: { code: 409, records, refused: "no_repository_id" } }),
              ),
            onSome: (named) =>
              Comment.post(
                comment,
                { ...fields, repository: named },
                records,
                CodeHostGitHub.granted(given.success, settings),
              ).pipe(Effect.map((reply) => Outcome.Comment({ reply }))),
          }),
        CommitOnBranch: (commit) =>
          Option.match(repository, {
            onNone: () =>
              Effect.succeed(
                Outcome.Commit({ reply: { code: 409, records, refused: "no_repository_id" } }),
              ),
            onSome: (named) =>
              CommitWrite.run(
                commit,
                { ...fields, repository: named },
                records,
                CodeHostGitHub.granted(given.success, settings),
              ).pipe(Effect.map((reply) => Outcome.Commit({ reply }))),
          }),
      });
    });

    const result = yield* use.pipe(Effect.scoped, Effect.provide(login), Effect.result);
    if (Result.isSuccess(result)) {
      return result.success;
    }
    if (result.failure._tag === "GitHubError" || result.failure._tag === "RateLimited") {
      return yield* failed(checks, whyOf(result.failure));
    }
    return yield* Effect.fail(result.failure);
  }).pipe(Effect.withSpan("fabrikalfa.grant"));

export const grant = (asker: Settings.AskerName, wanted: Wanted) => run(asker, wanted);

export const setRepositoryVariable = (
  asker: Settings.AskerName,
  wanted: typeof ConfigVariable.Set.Type,
) => run(asker, wanted);

export const commentOnIssue = (asker: Settings.AskerName, wanted: typeof Comment.Wanted.Type) =>
  run(asker, wanted);

export const writeChangeRequest = (asker: Settings.AskerName, wanted: ChangeRequest.Wanted) =>
  run(asker, wanted);

export const commitOnBranch = (asker: Settings.AskerName, wanted: typeof HostCommit.Wanted.Type) =>
  run(asker, wanted);
