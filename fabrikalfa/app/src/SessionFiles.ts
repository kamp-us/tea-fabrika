/**
 * What each agent session's files are: the commit a whole job starts from, the commit one session was asked for with, and each commit it was
 * moved to since. All rows are in one stream of the project's history, and only the tracker's guard lets them in.
 */
import * as Agent from "@kalfa/agents/program";
import { RepositoryPath } from "@kalfa/codehost";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { Repository } from "@kalfa/git/Repository";
import type { ProjectId } from "@kalfa/identity";
import { EntryId, Ledger, type LedgerAdmission, type Transaction } from "@kalfa/ledger";
import { BranchHosts } from "@kalfa/os";
import type { PayingHost } from "@kalfa/os/node";
import { Process } from "@kalfa/program";
import { Effect, Equal, Option, Redacted, Result, Schema, Semaphore } from "effect";
import * as Digest from "effect/crypto/Digest";

import { strict, TicketFailure, unavailable } from "./TicketHistory.ts";

const Target = { repository: RepositoryPath.RepositoryPath, branch: Ref.BranchName };
/** What `ask` is told of a session's files. `edits` says that there will be work to publish. */
const Files = { commit: CommitId, edits: Schema.Boolean };
/** The commit of the target branch that a job took the first time it needed the code. */
const Pinned = Schema.TaggedStruct("pinned", { job: Process.Id, ...Target, commit: CommitId });
/** One session, by every part of what names its home, and the outermost job it works for. */
const Session = Schema.TaggedStruct("session", {
  job: Process.Id,
  start: Process.Id,
  work: Agent.Work,
  ...Files,
});
type Named = Pick<Agent.Origin, "start" | "work">;
/** A turn, by its reference, and the commit that the session's folder held from before its prompt was sent. */
const Turn = { commit: CommitId, turn: Schema.NonEmptyString };
const Moved = Schema.TaggedStruct("moved", { start: Process.Id, work: Agent.Work, ...Turn });
type Append = (
  tx: Transaction,
  entry: LedgerAdmission.Incoming,
) => Result.Result<void, TicketFailure>;

/** The first name of the stream. Its rows pass the tracker's admission alone. */
export const prefix = "session-files/";
const pinnedId = (job: typeof Process.Id.Type) => EntryId.make("pinned:" + job);
const sessionId = (session: Named) =>
  Effect.map(
    Digest.Digest.use((digest) =>
      digest.digestHex(Digest.sha256, new TextEncoder().encode(Agent.key(session))),
    ),
    (name) => EntryId.make("session:" + name),
  );
const movedId = (session: EntryId, n: number) => EntryId.make("moved:" + session + ":" + n);
const no = (reason: "invalid" | "denied", cause: unknown) =>
  new TicketFailure({ reason, cause: Redacted.make(cause) });

export const sessionFiles = (append: Append) => {
  /** One move of a session at a time, whichever program of the project asks. */
  const locks = new Map<string, Semaphore.Semaphore>();
  return (host: {
    readonly project: ProjectId;
    /** Finds the job behind a step's saved request. The caller never states it. */
    readonly jobOf: PayingHost["jobOf"];
  }) => {
    const stream = prefix + host.project;
    const step = <A>(run: (tx: Transaction) => Result.Result<A, TicketFailure>) =>
      Effect.gen(function* () {
        const ledger = yield* Ledger;
        return yield* ledger.transaction(run).pipe(
          Effect.mapError(unavailable),
          Effect.flatMap(Effect.fromResult),
          Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
        );
      });
    /** The rows of one kind. `nameOf` is what a row's id stands for, so a row under another's id is never an answer. */
    const rowsOf = <A extends { readonly _tag: string }>(
      schema: Schema.Codec<A, Schema.JsonObject>,
      nameOf: (row: A) => string,
    ) => {
      const decode = Schema.decodeUnknownResult(schema, strict);
      const read = (tx: Transaction, id: EntryId, name: string) =>
        Option.match(tx.get(stream, id), {
          onNone: () => Result.succeed(Option.none<A>()),
          onSome: ({ type, body }) =>
            Result.flatMap(Result.mapError(decode(body), unavailable), (row) =>
              type === row._tag && nameOf(row) === name
                ? Result.succeed(Option.some(row))
                : Result.fail(unavailable("a row that is not what its id says")),
            ),
        });
      /** The row that is there, or this one from now on. */
      const first = (tx: Transaction, id: EntryId, row: A) =>
        Result.gen(function* () {
          const before = yield* read(tx, id, nameOf(row));
          if (Option.isSome(before)) return before.value;
          const body = Schema.encodeSync(schema)(row);
          yield* append(tx, { stream, id, type: row._tag, body, metadata: {} });
          return row;
        });
      return { read, first };
    };
    const pins = rowsOf(Pinned, ({ job }) => job);
    const sessions = rowsOf(Session, Agent.key);
    const moves = rowsOf(Moved, Agent.key);
    /** Every move of a session, oldest first. */
    const movesOf = (tx: Transaction, id: EntryId, session: Named) =>
      Result.gen(function* () {
        const found: (typeof Moved.Type)[] = [];
        for (;;) {
          const next = yield* moves.read(tx, movedId(id, found.length), Agent.key(session));
          if (Option.isNone(next)) return found;
          found.push(next.value);
        }
      });
    /** Holds a commit that a caller names against our own repository. */
    const known = Effect.fnUntraced(function* (commit: CommitId) {
      const git = yield* Repository;
      yield* git.readCommit(commit).pipe(
        Effect.catchTags({
          NoSuchCommit: (cause) => Effect.fail(no("invalid", cause)),
          // It is there. Only this read of its message is too much.
          TooLarge: () => Effect.void,
          UnreadableCommit: () => Effect.void,
        }),
        Effect.mapError((cause) => (Schema.is(TicketFailure)(cause) ? cause : unavailable(cause))),
      );
    });

    /**
     * The commit a job starts from, for as long as it runs: the branch's own at the first call, and that one ever after, wherever the
     * branch goes. The first step that needs the code calls it with the outermost job's process id.
     */
    const pin = Effect.fn("SessionFiles.pin")(function* (
      job: typeof Process.Id.Type,
      { repository, branch }: Schema.Struct.Type<typeof Target>,
    ) {
      const id = pinnedId(job);
      const before = yield* step((tx) => pins.read(tx, id, job));
      if (Option.isSome(before)) return before.value.commit;
      const branches = yield* BranchHosts;
      // The host is asked outside the Ledger's step, so another caller may have saved its commit by then.
      const head = yield* branches.head(repository, branch).pipe(
        Effect.catchTag("HostRefused", (cause) => Effect.fail(no("invalid", cause))),
        Effect.mapError((cause) => (Schema.is(TicketFailure)(cause) ? cause : unavailable(cause))),
      );
      if (Option.isNone(head)) return yield* no("invalid", "no such branch");
      const row = Pinned.make({ job, repository, branch, commit: head.value });
      return (yield* step((tx) => pins.first(tx, id, row))).commit;
    });

    /**
     * What a session was asked for with, at the commit it was last moved to, or nothing. Whoever fills its home reads this, and never a
     * branch. A person's room and work belong in the project's rows, not in a trace, so nothing here that names a session gives one.
     */
    const of = Effect.fnUntraced(function* (session: Named) {
      const id = yield* sessionId(session);
      return yield* step((tx) =>
        Result.gen(function* () {
          const row = yield* sessions.read(tx, id, Agent.key(session));
          const last = (yield* movesOf(tx, id, session)).at(-1);
          return Option.map(row, (asked) => (last ? { ...asked, commit: last.commit } : asked));
        }),
      );
    }, Effect.withTracerEnabled(false));

    /**
     * The one way for a step to ask an agent's session for work. Its files are saved before `issue` makes the private prompt. A session with
     * work to publish stands on one commit, so the same one with another commit is refused: that needs another job name in `origin`. With
     * nothing to publish it may be asked at another commit, and then `move` puts that one there before the prompt is sent.
     */
    const ask = Effect.fnUntraced(function* <A, E, R>(
      request: Parameters<PayingHost["jobOf"]>[0],
      origin: Agent.Origin,
      prompt: Agent.PrivateRequest,
      { commit, edits }: Schema.Struct.Type<typeof Files>,
      issue: (origin: Agent.Origin, prompt: Agent.PrivateRequest) => Effect.Effect<A, E, R>,
    ) {
      const job = yield* host.jobOf(request).pipe(
        Effect.mapError(unavailable),
        Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
      );
      const { start, work } = origin;
      const row = yield* Schema.decodeUnknownEffect(
        Session,
        strict,
      )({ _tag: "session", job, start, work, commit, edits }).pipe(
        Effect.mapError((cause) => no("invalid", cause)),
      );
      yield* known(row.commit);
      const id = yield* sessionId(row);
      const kept = yield* step((tx) => sessions.first(tx, id, row));
      const same = edits ? row : { ...row, commit: kept.commit };
      if (!Equal.equals(kept, same)) return yield* no("denied", "this session has other files");
      return yield* issue(origin, prompt);
    }, Effect.withTracerEnabled(false));

    /**
     * Puts the commit of one turn into its session's folder, before the prompt of that turn is sent. Only for a session with nothing to
     * publish, and for each turn of such a session. `fill` replaces all that is in the folder. A stop before the row repeats it, and once the
     * row is there it is never repeated. The newest turn before this one may still run or be sent until `isOver` says no more, and then
     * this fails as `unavailable`. So no fill meets a running turn. `isOver` is asked by the turn's reference. For the newest saved turn this does
     * nothing and says yes, also when a later turn's fill failed since: that turn is over then, so its prompt must not be sent again.
     */
    const move = Effect.fnUntraced(
      function* <E, F, R, S>(
        session: Named,
        to: Schema.Struct.Type<typeof Turn>,
        how: {
          readonly isOver: (turn: string) => Effect.Effect<boolean, E, R>;
          readonly fill: (commit: CommitId) => Effect.Effect<void, F, S>;
        },
      ) {
        const { start, work } = session;
        const row = yield* Schema.decodeUnknownEffect(
          Moved,
          strict,
        )({ _tag: "moved", start, work, ...to }).pipe(
          Effect.mapError((cause) => no("invalid", cause)),
        );
        const id = yield* sessionId(session);
        const { asked, before } = yield* step((tx) =>
          Result.all({
            asked: sessions.read(tx, id, Agent.key(session)),
            before: movesOf(tx, id, session),
          }),
        );
        if (Option.isNone(asked) || asked.value.edits)
          return yield* no("denied", "this session keeps its files");
        yield* known(row.commit);
        const last = before.at(-1);
        if (before.some(({ turn }) => turn === row.turn))
          return Equal.equals(last, row)
            ? undefined
            : yield* no("denied", "the files of this turn are gone, or were others");
        if (last && !(yield* how.isOver(last.turn)))
          return yield* unavailable("the turn before this one may still run");
        yield* how.fill(row.commit);
        yield* step((tx) => moves.first(tx, movedId(id, before.length), row));
      },
      (run, session) => {
        const name = stream + ":" + Agent.key(session);
        const lock = locks.get(name) ?? Semaphore.makeUnsafe(1);
        locks.set(name, lock);
        return lock.withPermit(run);
      },
      Effect.withTracerEnabled(false),
    );
    return { pin, ask, of, move };
  };
};
