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
import { AccessGrant, type CodeHost, type Errors, RepositoryPath } from "@kalfa/codehost";
// oxlint-disable-next-line no-restricted-imports -- edge: the one module that joins the GitHub grant adapter (X1)
import * as CodeHostGitHub from "@kalfa/codehost/github";
// oxlint-disable-next-line no-restricted-imports -- edge: the one module that builds the App's login (X1)
import * as GitHub from "@kalfa/github";
// oxlint-disable-next-line no-restricted-imports -- edge: the one module that logs in as the App (X1)
import * as GitHubLive from "@kalfa/github/live";
import { LongestWait, Redirects } from "@kalfa/github/Settings";
import type { RemoteLedger, Revision } from "@kalfa/ledger";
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
  type KeepError,
  type Record,
  type Why,
} from "./Record.ts";
import * as RepositoryVariable from "./RepositoryVariable.ts";
import * as Requests from "./Requests.ts";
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
 * order they were kept. A bot write ends with its reply and the send permit it held, or passed over with nothing sent, when another run of
 * its request was ahead of it.
 *
 * @category models
 */
export type Outcome = Data.TaggedEnum<{
  Granted: { readonly records: ReadonlyArray<Record> };
  Refused: { readonly records: ReadonlyArray<Record> };
  Failed: { readonly records: ReadonlyArray<Record>; readonly why: Why };
  Variable: { readonly reply: RepositoryVariable.Response };
  Write: { readonly reply: Requests.Reply; readonly permit: Requests.Permit };
  PassedOver: { readonly response: Requests.Response };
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

/** Every ask the grant route takes once it is read: a bare grant, a variable write, or a bot write with its digest. */
type Asked = Wanted | typeof ConfigVariable.Set.Type | Requests.Digested;

/** What a run does: an ask, and for a bot write the revision its request was read at, where it takes the send permit. */
type Running =
  | Exclude<Asked, Requests.Digested>
  | (Requests.Digested & { readonly read: Revision });

/** What an ask needs. */
type Needs =
  | RemoteLedger
  | RelationshipStore
  | Secrets.Secrets
  | HttpClient.HttpClient
  | SecureRandom.SecureRandom
  | Digest.Digest
  | Effect.Services<typeof Settings.group>;

/**
 * Step 1: every action the host gives for `wanted`, checked for `asker` now and each decision kept under the ask `id`, refused ones included.
 * It asks no request.
 */
const checkAsker = (asker: Settings.AskerName, id: AskId, wanted: Asked) =>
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
      id,
      wanted: { repository: ask.repository, actions: ask.actions },
    };
    // `gives` asks no request.
    const unsentGrants = yield* Effect.provide(
      AccessGrant.AccessGrants,
      grants.pipe(Layer.provide(Layer.succeed(GitHub.GitHub, unsent))),
    );

    return {
      settings,
      ask,
      grants,
      asking,
      ...(yield* Passed.guard(asking, ask, unsentGrants)),
    };
  });

/** Sends a bot write's calls over `host`, each through `BotWrite.run`. */
const send = <R>(
  wanted: Requests.Digested,
  asking: BotWrite.Asking,
  records: ReadonlyArray<Record>,
  host: Layer.Layer<ChangeRequest.Host | CodeHost.CommentWriter | CodeHost.CommitWriter, never, R>,
): Effect.Effect<Requests.Reply, never, R | RemoteLedger> => {
  const writeChangeRequest = (changeRequest: ChangeRequest.Wanted) =>
    ChangeRequest.write(changeRequest, asking, records, host);

  return Match.valueTags(wanted, {
    OpenChangeRequest: writeChangeRequest,
    CloseChangeRequest: writeChangeRequest,
    CommentOnIssue: (comment) => Comment.post(comment, asking, records, host),
    CommitOnBranch: (commit) => CommitWrite.run(commit, asking, records, host),
  });
};

/**
 * Asks for an access grant on `wanted.repository` for `wanted.actions`, as `asker` and under the ask `id`, with every check and record above.
 * It answers the outcome and its records; the grant itself, and its secret, go out of scope here.
 *
 * @category grants
 */
const run = (
  asker: Settings.AskerName,
  id: AskId,
  wanted: Running,
): Effect.Effect<Outcome, GrantStopped, Needs> =>
  Effect.gen(function* () {
    // 1. Every action the host gives, checked and kept.
    const { settings, ask, grants, asking, decided, passed } = yield* checkAsker(asker, id, wanted);
    const operation = "_tag" in wanted ? Option.some(wanted) : Option.none();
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

      if (operation.value._tag === "SetRepositoryVariable") {
        const reply = yield* RepositoryVariable.set(
          operation.value,
          { asker, ask: asking.id, repository: ask.repository },
          records,
        ).pipe(Effect.provide(CodeHostGitHub.repositoryVariables(given.success)));
        return Outcome.Variable({ reply });
      }

      // The last step before a write can start: only the run that takes its request's permit goes on. A bot write names its repository by
      // GitHub's repository id, which a grant the core just made always keeps.
      const botWrite = operation.value;
      const target = Requests.locate(botWrite, BotWrite.repositoryOf(given.success.given));
      const taken = yield* Requests.take(asker, asking.id, botWrite.request, target, botWrite.read);
      const host = CodeHostGitHub.granted(given.success, settings);

      return yield* Requests.Taken.$match(taken, {
        Mine: ({ permit }) =>
          Effect.map(
            send(
              botWrite,
              {
                asker,
                ask: asking.id,
                request: { id: botWrite.request, digest: botWrite.digest },
                permit,
              },
              records,
              host,
            ),
            (reply) => Outcome.Write({ reply, permit }),
          ),
        Theirs: ({ holder }) =>
          Effect.succeed(Outcome.PassedOver({ response: Requests.unanswered(holder) })),
        Refused: ({ reply }) => Effect.succeed(Outcome.PassedOver({ response: reply })),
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

/**
 * An outcome as a reply: its status, its records, and why when the gate refused a start.
 *
 * @category grants
 */
export const replyOf = (outcome: Outcome): Requests.Response =>
  Outcome.$match(outcome, {
    Granted: ({ records }): Requests.Reply => ({ code: 200, records }),
    Refused: ({ records }): Requests.Reply => ({ code: 403, records }),
    Failed: ({ why, records }): Requests.Reply => ({
      code: why.reason === "key_missing" ? 503 : 502,
      records,
    }),
    Variable: ({ reply: { code, records } }): Requests.Reply => ({ code, records }),
    Write: ({ reply }) => reply,
    PassedOver: ({ response }) => response,
  });

/** Asks for a bare grant, as `asker`. */
export const grant = (asker: Settings.AskerName, wanted: Wanted) =>
  Effect.flatMap(drawId, (id) => run(asker, id, wanted));

/** Writes a repository variable, as `asker`. */
export const setRepositoryVariable = (
  asker: Settings.AskerName,
  wanted: typeof ConfigVariable.Set.Type,
) => Effect.flatMap(drawId, (id) => run(asker, id, wanted));

/**
 * Runs a bot write for its request, as `asker`, so that it is sent at most once.
 *
 * **Details**
 *
 * The request is opened before the first check. A first send runs, and so does a retry while no run holds the request's send permit: nothing was
 * sent then, and each run takes the permit before its first write. Once a run holds it no other sends: a retry gets the kept answer, or the one
 * its attempt's results give, or is told the request is unanswered, only once the asker's permissions hold now, with that check kept under the
 * retry's own ask. A kept 403 comes back as it was.
 *
 * A run keeps its reply as the request's answer when it held the permit and knows the outcome, or when a check refused it. Any other stop, and
 * every 503, is the caller's alone.
 *
 * @category grants
 */
export const write = (
  asker: Settings.AskerName,
  wanted: Requests.Digested,
): Effect.Effect<Requests.Response, GrantStopped, Needs> =>
  Effect.gen(function* () {
    const id = yield* drawId;
    const request = { id: wanted.request, digest: wanted.digest };
    const opened = yield* Requests.open(asker, id, request, wanted._tag);

    const keepAnswer = (outcome: Outcome, read: Revision) => {
      if (outcome._tag === "Write" && outcome.reply.code !== 503) {
        return Requests.answer(asker, id, request.id, outcome.reply, outcome.permit.revision);
      }
      return outcome._tag === "Refused"
        ? Requests.answer(asker, id, request.id, { code: 403, records: outcome.records }, read)
        : Effect.void;
    };
    const runAt = (read: Revision) =>
      // An interrupt that comes once the run has ended waits until its answer is kept.
      Effect.uninterruptibleMask((restore) =>
        restore(run(asker, id, { ...wanted, read })).pipe(
          Effect.tap((outcome) => keepAnswer(outcome, read)),
          Effect.map(replyOf),
          Effect.catch(() => Effect.succeed<Requests.Response>({ code: 503, records: [] })),
        ),
      );
    /** Nothing of `found` is read before the asker's permissions hold now. */
    const showChecked = <E>(found: Effect.Effect<Requests.Response, E, RemoteLedger>) =>
      Effect.flatMap(checkAsker(asker, id, wanted), ({ decided, passed }) =>
        Option.isNone(passed)
          ? Effect.succeed<Requests.Response>({ code: 403, records: decided })
          : found,
      );

    return yield* Requests.Opened.$match(opened, {
      Changed: () =>
        Effect.succeed<Requests.Response>({ code: 409, records: [], refused: "request_changed" }),
      First: ({ read }) => runAt(read),
      Same: ({ state }) =>
        Requests.State.$match(state, {
          Unsent: ({ read }) => runAt(read),
          Refused: ({ reply }) => Effect.succeed<Requests.Response>(reply),
          Single: ({ ask, reply }) =>
            showChecked(Effect.succeed(Option.getOrElse(reply, () => Requests.unanswered(ask)))),
          Spent: (spent) =>
            showChecked(
              Option.match(spent.reply, {
                onNone: () => Requests.settled(spent, wanted._tag),
                onSome: (reply) => Effect.succeed<Requests.Response>(reply),
              }),
            ),
        }),
    });
  });
