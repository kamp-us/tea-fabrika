// The gate laws' world (L1 to L4 and L11 of the plan for ticket 3803): a memory ledger with the bot write gate, and the records a law
// appends to it by hand, each stamped with the build it names. No GitHub and no Worker: the gate alone.
import {
  AccessGrant,
  ChangeRequest,
  Comment,
  HostAccount,
  Issue,
  RepositoryPath,
} from "@kalfa/codehost";
import {
  child,
  defaults,
  type Entry,
  EntryId,
  EntryName,
  RemoteLedger,
  Revision,
} from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Arbitrary, DateTime, Effect, Layer, Result, Schema, Stream } from "effect";

import * as BotWriteGate from "./BotWriteGate.ts";
import * as HostCommit from "./HostCommit.ts";
import * as Law from "./laws.test-support.ts";
import {
  AskId,
  ChangeRequestCloseAttempt,
  ChangeRequestNoteAttempt,
  ChangeRequestOpenAttempt,
  CommentWritten,
  CommitWritten,
  Granted,
  type Record,
  RecordJson,
  STREAM,
  WriteStarted,
} from "./Record.ts";
import { AskerName } from "./Settings.ts";
import * as Target from "./Target.ts";

/** The ledger every gate law runs on: the memory ledger with the one admission list the Worker uses. */
export const gated = MemoryLedger.layer(defaults, BotWriteGate.admissions).pipe(
  Layer.provide(BotWriteGate.layer),
);

/** The metadata slot a law marks an entry with that a build before requests kept. */
const OLD = "kept-before-requests";

/** The gated ledger, with one way in past the gate: an entry marked by `putOld`, as a build before requests kept it. */
export const gatedAfterOld = MemoryLedger.layer(defaults, BotWriteGate.admissions).pipe(
  Layer.provide(
    Layer.effect(
      BotWriteGate.BotWriteGate,
      Effect.map(BotWriteGate.BotWriteGate, (gate) => ({
        admit: (entry, tx, prefix) =>
          OLD in entry.metadata ? Result.void : gate.admit(entry, tx, prefix),
      })),
    ),
  ),
  Layer.provide(BotWriteGate.layer),
);

const encode = Schema.encodeSync(RecordJson);
const name = Schema.decodeSync(EntryName);

/** A build stamp as `@kalfa/telemetry/ledger` writes it. */
const stamp = (revision: string) => ({
  build: { "vcs.ref.head.revision": revision, "service.version": "0.0.0" },
});

/** The entry id each record is kept under: the same names `Record.keep` and `BotWrite.run` use. */
const idOf = (record: Record): EntryId => {
  const names: { readonly [tag: string]: string } = {
    Granted: "granted",
    ChangeRequestOpenAttempt: "change-request-open-attempt",
    ChangeRequestCloseAttempt: "change-request-close-attempt",
    ChangeRequestNoteAttempt: "change-request-note-attempt",
    CommentWritten: "comment-written",
    CommitWritten: "commit-written",
  };
  const named = record._tag === "WriteStarted" ? `started-${record.operation}` : names[record._tag];
  if (named === undefined) throw new Error(`no gate law keeps a ${record._tag}`);
  return child(name(named), EntryId.make(record.ask));
};

/** Appends one entry by hand on `stream`, stamped with `build` when given, and answers what the ledger said: kept, or the refusal's reason. */
const putEntry = (
  entry: { readonly id: EntryId; readonly type: string; readonly body: Schema.Json },
  stream: string,
  build?: string,
) =>
  RemoteLedger.use((ledger) =>
    ledger
      .append(stream, entry.id, {
        type: entry.type,
        body: entry.body,
        ...(build === undefined ? {} : { metadata: stamp(build) }),
      })
      .pipe(
        Effect.as("kept"),
        Effect.catchTag("AdmissionRefused", (refused) => Effect.succeed(refused.reason)),
      ),
  );

/** Appends a start's JSON as a build before requests kept it, on a `gatedAfterOld` ledger. */
export const putOld = (body: Schema.JsonObject, id: EntryId, stream: string) =>
  RemoteLedger.use((ledger) =>
    ledger.append(stream, id, { type: "WriteStarted", body, metadata: { [OLD]: true } }),
  );

/** Appends one record by hand and nothing else: a start with no `Requested` of its own. */
export const putAlone = (record: Record, stream: string, build?: string) =>
  putEntry({ id: idOf(record), type: record._tag, body: encode(record) }, stream, build);

/** What a request's first entry says, as the route keeps it on `fabrikalfa/requests/<asker>/<id>`. */
export interface Asked {
  readonly asker: string;
  readonly ask: string;
  readonly id: string;
  readonly digest: string;
}

/** The request of a law's start: its id and digest follow from its ask, so each ask has its own. */
export const requestOf = (ask: string) => ({ id: `request-${ask}`, digest: Law.sha256(ask) });

/**
 * Keeps a request's `Requested` by hand, as `asked` says it, on the stream of `on`'s asker and id. `sends` is how a request whose runs take a
 * send permit is kept; left out, it is a row main's code kept before permits.
 */
export const putRequested = (
  asked: Asked,
  on: Pick<Asked, "asker" | "id"> = asked,
  build?: string,
  sends?: "by_permit",
) =>
  putEntry(
    {
      id: EntryId.make("requested"),
      type: "Requested",
      body: {
        _tag: "Requested",
        asker: asked.asker,
        ask: asked.ask,
        at: "2026-12-21T00:00:00.000Z",
        request: asked.id,
        digest: asked.digest,
        for: "CommentOnIssue",
        ...(sends === undefined ? {} : { sends }),
      },
    },
    `fabrikalfa/requests/${on.asker}/${on.id}`,
    build,
  );

/** Keeps a request's send permit by hand, for `asked`'s ask and `target`. */
export const putPermitted = (asked: Asked, target: Target.Target) =>
  putEntry(
    {
      id: EntryId.make("permitted"),
      type: "Permitted",
      body: {
        _tag: "Permitted",
        asker: asked.asker,
        ask: asked.ask,
        at: "2026-12-21T00:00:01.000Z",
        request: asked.id,
        target: encodeTarget(target),
      },
    },
    `fabrikalfa/requests/${asked.asker}/${asked.id}`,
  );

/** Appends one record by hand, as `putAlone`, and first, for a start, the `Requested` and the send permit its request needs. */
export const put = (record: Record, stream: string, build?: string) => {
  if (record._tag !== "WriteStarted") return putAlone(record, stream, build);
  const asked = { asker: record.asker, ask: record.ask, ...requestOf(record.ask) };
  return putRequested(asked, asked, undefined, "by_permit").pipe(
    Effect.andThen(putPermitted(asked, record.target)),
    Effect.andThen(putAlone(record, stream, build)),
  );
};

/** Every entry of a stream. */
export const entriesOf = (stream: string) =>
  RemoteLedger.use((ledger) =>
    ledger.read(stream, Revision.make(0)).pipe(Stream.runCollect, Effect.orDie),
  ).pipe(Effect.map((all): ReadonlyArray<Entry> => all));

// ---- the scene a law draws

const hex = (length: number) =>
  Arbitrary.array(Law.pick("0123456789abcdef".split("")), {
    minLength: length,
    maxLength: length,
  }).pipe(Arbitrary.map((chars) => chars.join("")));

/** One drawn scene: two askers, three asks, two repository ids, a number, two builds, a start time and an operation. */
export const scene = Arbitrary.all({
  asker: Law.askerName,
  other: Law.askerName,
  asks: Arbitrary.array(hex(32), { minLength: 6, maxLength: 6 }),
  repository: Law.pick(Law.REPOSITORIES),
  renamed: Law.pick(Law.REPOSITORIES),
  id: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2 ** 40 }))),
  number: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 }))),
  builds: Arbitrary.array(hex(40), { minLength: 2, maxLength: 2 }),
  start: Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ minimum: 1_700_000_000_000, maximum: 1_900_000_000_000 })),
  ),
  operation: Law.pick(Target.OPERATIONS),
}).pipe(
  Arbitrary.filter(
    (drawn) =>
      drawn.asker !== drawn.other &&
      new Set(drawn.asks).size === drawn.asks.length &&
      drawn.builds[0] !== drawn.builds[1],
  ),
);

type Scene = typeof scene extends Arbitrary.Arbitrary<infer A> ? A : never;

const branch = Schema.decodeSync(ChangeRequest.SourceBranch.fields.name);
const link = Schema.decodeSync(Comment.Link);
const commitTarget = Schema.decodeSync(HostCommit.Target);
const commitResult = Schema.decodeSync(HostCommit.Result);
const path = Schema.decodeSync(RepositoryPath.RepositoryPath);
const encodeTarget = Schema.encodeSync(Schema.toCodecJson(Target.Target));
const decodeStart = Schema.decodeUnknownSync(Schema.toCodecJson(WriteStarted));
const at = (millis: number) => DateTime.makeUnsafe(millis);

/** The commit target's repository and branch: the one repository and branch shape a host commit takes. */
const COMMIT_REPOSITORY = "kamp-us/tea-fabrika";

/** The world of a scene: who asks, the repository as GitHub numbers it, and the records a law appends. */
export const worldOf = (drawn: Scene) => {
  const asker = Schema.decodeSync(AskerName)(drawn.asker);
  const other = Schema.decodeSync(AskerName)(drawn.other);
  const asks = drawn.asks.map((each) => AskId.make(each));
  const [a0, a1, a2, a3] = [0, 1, 2, 3].map((index) => {
    const ask = asks[index];
    if (ask === undefined) throw new Error("a scene draws four asks");
    return ask;
  });
  const [build = "", otherBuild = ""] = drawn.builds;
  const repositoryOf = (operation: Target.Operation, id: number, typed: string) =>
    new Target.Repository({
      host: "github.com",
      id: AccessGrant.RepositoryId.make(id),
      path: path(operation === "commit" ? COMMIT_REPOSITORY : typed),
    });
  /** The target of an operation on the repository with GitHub id `id`, written as `typed`, at `number`. */
  const targetOf = (
    operation: Target.Operation,
    options: { readonly id?: number; readonly typed?: string; readonly number?: number } = {},
  ): Target.Target => {
    const repository = repositoryOf(
      operation,
      options.id ?? drawn.id,
      options.typed ?? drawn.repository,
    );
    switch (operation) {
      case "open":
        return Target.Target.cases.Branches.make({
          repository,
          source: branch(`work/${drawn.number}`),
          target: branch("main"),
        });
      case "commit":
        return Target.Target.cases.Branch.make({
          repository,
          branch: branch(`fabrikalfa/try/${drawn.number}`),
        });
      default:
        return Target.Target.cases.Numbered.make({
          repository,
          number: options.number ?? drawn.number,
        });
    }
  };
  const started = at(drawn.start);
  const expires = DateTime.add(started, { minutes: 30 });
  /** A `Granted` of `ask` for `operation`'s need, on the repository with GitHub id `id`, unless a class changes a field. */
  const granted = (
    ask: AskId,
    operation: Target.Operation,
    change: {
      readonly asker?: typeof asker;
      readonly id?: number | undefined;
      readonly actions?: ReadonlyArray<AccessGrant.Action>;
      readonly expires?: DateTime.Utc;
    } = {},
  ) => {
    const repository = path(operation === "commit" ? COMMIT_REPOSITORY : drawn.repository);
    const actions = Schema.decodeSync(AccessGrant.Actions)(
      change.actions ??
        (Target.needs[operation] === "push" ? ["push"] : ["open", "close", "comment"]),
    );
    const id = "id" in change ? change.id : drawn.id;
    return new Granted({
      asker: change.asker ?? asker,
      ask,
      at: DateTime.subtract(started, { minutes: 1 }),
      for: { repository, actions },
      given: new AccessGrant.Given({
        account: new HostAccount.HostAccount({
          id: HostAccount.AccountId.make(99),
          name: "fabrikalfa[bot]",
        }),
        repository,
        ...(id === undefined ? {} : { repositoryId: AccessGrant.RepositoryId.make(id) }),
        gives: actions,
        actions,
        expires: change.expires ?? expires,
      }),
    });
  };
  const start = (
    ask: AskId,
    operation: Target.Operation,
    target: Target.Target = targetOf(operation),
    change: {
      readonly asker?: typeof asker;
      readonly at?: DateTime.Utc;
      readonly request?: "none";
    } = {},
  ) =>
    // Read from its JSON form, so a law writes a start as the ledger keeps it: one from before requests has no `request`.
    decodeStart({
      _tag: "WriteStarted",
      asker: change.asker ?? asker,
      ask,
      at: DateTime.formatIso(change.at ?? started),
      operation,
      target: encodeTarget(target),
      ...(change.request === "none" ? {} : { request: requestOf(ask) }),
    });
  /** The result an operation keeps, applied, refused or lost. */
  const result = (
    ask: AskId,
    operation: Target.Operation,
    known: "applied" | "refused" | "unknown",
    change: { readonly at?: DateTime.Utc; readonly asker?: typeof asker } = {},
  ): Record => {
    const fields = {
      asker: change.asker ?? asker,
      ask,
      at: change.at ?? DateTime.add(started, { seconds: 1 }),
    };
    const lost = { _tag: "Failed", why: { reason: "write_may_have_applied" } } as const;
    const refused = { _tag: "Failed", why: { reason: "host_refused", refused: "denied" } } as const;
    const id = new ChangeRequest.ChangeRequestId({
      repository: path(drawn.repository),
      number: ChangeRequest.ChangeNumber.make(drawn.number),
    });
    switch (operation) {
      case "open":
        return new ChangeRequestOpenAttempt({
          ...fields,
          for: {
            repository: path(drawn.repository),
            source: branch(`work/${drawn.number}`),
            target: branch("main"),
          },
          result:
            known === "applied"
              ? { _tag: "FoundOrOpened", id, state: "Draft" }
              : known === "unknown"
                ? lost
                : refused,
        });
      case "close":
        return new ChangeRequestCloseAttempt({
          ...fields,
          for: id,
          result: known === "applied" ? { _tag: "Closed" } : known === "unknown" ? lost : refused,
        });
      case "closeNote":
        return new ChangeRequestNoteAttempt({
          ...fields,
          for: id,
          result: known === "applied" ? { _tag: "Posted" } : known === "unknown" ? lost : refused,
        });
      case "comment":
        return new CommentWritten({
          ...fields,
          for: new Issue.IssueId({
            repository: path(drawn.repository),
            number: Issue.IssueNumber.make(drawn.number),
          }),
          result:
            known === "applied"
              ? { _tag: "Posted", link: link("https://github.invalid/c") }
              : known === "unknown"
                ? lost
                : refused,
        });
      case "commit":
        return new CommitWritten({
          ...fields,
          for: commitTarget({
            repository: COMMIT_REPOSITORY,
            branch: `fabrikalfa/try/${drawn.number}`,
            old: "a".repeat(40),
          }),
          result:
            known === "applied"
              ? commitResult({ _tag: "Committed", next: "b".repeat(40) })
              : known === "unknown"
                ? lost
                : refused,
        });
    }
  };
  if (a0 === undefined || a1 === undefined || a2 === undefined || a3 === undefined)
    throw new Error("a scene draws four asks");
  return {
    asker,
    other,
    asks: [a0, a1, a2, a3] as const,
    /** Every drawn ask, six of them, for a law that fills a stream past one page. */
    pool: asks,
    build,
    otherBuild,
    started,
    expires,
    targetOf,
    granted,
    start,
    result,
  };
};

/** Keeps a `Granted` on the records stream, stamped with `build`. */
export const grant = (record: Granted, build: string) => put(record, STREAM, build);
