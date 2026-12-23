/**
 * What each agent session's files are: the commit a whole job starts from, and the commit one session was asked for with. Beside them
 * is which session each prompt is for. All are in one stream of the project's history, and only the tracker's guard lets them in.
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
import { Effect, Equal, Option, Redacted, Result, Schema } from "effect";
import * as Digest from "effect/crypto/Digest";

import { strict, TicketFailure, unavailable } from "./TicketHistory.ts";

const Target = { repository: RepositoryPath.RepositoryPath, branch: Ref.BranchName };
/** What `ask` is told of a session's files. `edits` says that there will be work to publish. */
const Files = { commit: CommitId, edits: Schema.Boolean };
/** The commit of the target branch that a job took the first time it needed the code. */
const Pinned = Schema.TaggedStruct("pinned", { job: Process.Id, ...Target, commit: CommitId });
/** One session, by every part of what names its home, and the outermost job it works for. */
export const Session = Schema.TaggedStruct("session", {
  job: Process.Id,
  start: Process.Id,
  work: Agent.Work,
  ...Files,
});
/** Which session a prompt is for, by the prompt's reference. */
const Prompted = Schema.TaggedStruct("prompt", {
  reference: Agent.Reply.fields.reference,
  ...Agent.Origin.fields,
});
type Prompted = typeof Prompted.Type;
type Named = Pick<Agent.Origin, "start" | "work">;
type Append = (
  tx: Transaction,
  entry: LedgerAdmission.Incoming,
) => Result.Result<void, TicketFailure>;

/** The first name of the stream. Its rows pass the tracker's admission alone. */
export const prefix = "session-files/";
const pinnedId = (job: typeof Process.Id.Type) => EntryId.make("pinned:" + job);
const promptId = (reference: string) => EntryId.make("prompt:" + reference);
const sessionId = (session: Named) =>
  Effect.map(
    Digest.Digest.use((digest) =>
      digest.digestHex(Digest.sha256, new TextEncoder().encode(Agent.key(session))),
    ),
    (name) => EntryId.make("session:" + name),
  );
const no = (reason: "invalid" | "denied", cause: unknown) =>
  new TicketFailure({ reason, cause: Redacted.make(cause) });

export const sessionFiles =
  (append: Append) =>
  (host: {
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
    const prompts = rowsOf(Prompted, ({ reference }) => reference);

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
     * What a session was asked for with, or nothing. Whoever fills its home reads this, and never a branch. A person's room and work
     * belong in the project's rows, not in a trace, so neither this nor `ask` gives one.
     */
    const of = Effect.fnUntraced(function* (session: Named) {
      const id = yield* sessionId(session);
      return yield* step((tx) => sessions.read(tx, id, Agent.key(session)));
    }, Effect.withTracerEnabled(false));

    /**
     * The one way for a step to ask an agent's session for work. Its files are saved before `issue` makes the private prompt. A home is
     * filled once, so the same session with other files is refused: other files need another job name in `origin`.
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
      const git = yield* Repository;
      yield* git.readCommit(row.commit).pipe(
        Effect.catchTags({
          NoSuchCommit: (cause) => Effect.fail(no("invalid", cause)),
          // It is there. Only this read of its message is too much.
          TooLarge: () => Effect.void,
          UnreadableCommit: () => Effect.void,
        }),
        Effect.mapError((cause) => (Schema.is(TicketFailure)(cause) ? cause : unavailable(cause))),
      );
      const id = yield* sessionId(row);
      const kept = yield* step((tx) => sessions.first(tx, id, row));
      if (!Equal.equals(kept, row)) return yield* no("denied", "this session has other files");
      return yield* issue(origin, prompt);
    }, Effect.withTracerEnabled(false));
    /** Saves whose prompt this is, once it was issued and before its paid turn is asked for. */
    const prompt = Effect.fnUntraced(function* (of: Omit<Prompted, "_tag">) {
      const row = Prompted.make(of);
      const kept = yield* step((tx) => prompts.first(tx, promptId(row.reference), row));
      if (!Equal.equals(kept, row)) return yield* no("denied", "this prompt is another session's");
    }, Effect.withTracerEnabled(false));
    /** Whose prompt this is, or nothing when nobody issued it here. */
    const prompted = (reference: string) =>
      step((tx) => prompts.read(tx, promptId(reference), reference)).pipe(
        Effect.withTracerEnabled(false),
      );
    return { pin, ask, of, prompt, prompted };
  };
