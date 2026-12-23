import {
  AdmissionRefused,
  BadRow,
  child,
  EntryId,
  EntryName,
  Failure,
  IdReused,
  type Ledger,
  type NewEntry,
  type Refusal,
  type RemoteLedger,
  Revision,
  TooBig,
} from "@kalfa/ledger";
import { Effect, Option, Redacted, Result, Schema, Stream } from "effect";
import * as Digest from "effect/crypto/Digest";

import * as Options from "../internal/options.ts";
import {
  applyUpdate,
  Ended,
  NoSession,
  PermissionAnswered,
  RequestId,
  Session,
  type SessionId,
  TurnId,
  type Update,
} from "../values.ts";

export class UnknownTurn extends Schema.TaggedError<UnknownTurn>()("UnknownTurn", {}) {}
export class AgentsUnavailable extends Schema.TaggedError<AgentsUnavailable>()(
  "AgentsUnavailable",
  { reason: Failure },
) {
  override readonly cause = this.reason;
}
export class AgentsRefused extends Schema.TaggedError<AgentsRefused>()("AgentsRefused", {
  reason: Schema.Union([AdmissionRefused, TooBig, IdReused]),
}) {
  override readonly cause = this.reason;
}
export const bad = (cause: unknown) =>
  new AgentsUnavailable({ reason: new BadRow({ cause: Redacted.make(cause) }) });
export const unavailable = (reason: Failure) => new AgentsUnavailable({ reason });
export const write = <A>(effect: Effect.Effect<A, Refusal | Failure>) =>
  effect.pipe(
    Effect.catchTag(["BadEntry", "RevisionConflict"], Effect.die),
    Effect.mapError((reason) =>
      Schema.is(Failure)(reason) ? unavailable(reason) : new AgentsRefused({ reason }),
    ),
  );

const Opened = Schema.TaggedStruct("opened", {
  caller: Schema.NonEmptyString,
  job: Schema.NonEmptyString,
  session: Session,
});
const Reopened = Schema.TaggedStruct("reopened", {
  model: Schema.NullOr(Schema.String),
  effort: Schema.NullOr(Schema.String),
});
const Configured = Schema.TaggedStruct("configured", {
  accepted: Schema.optionalKey(Schema.NonEmptyString),
  model: Session.fields.model,
  effort: Session.fields.effort,
});
const Claim = Schema.TaggedStruct("claimed", {
  job: Schema.NonEmptyString,
  caller: Schema.NonEmptyString,
  turn: TurnId,
  text: Schema.String,
});
export type Claim = typeof Claim.Type;
const Changed = Schema.TaggedStruct("updated", {
  turn: TurnId,
  index: Schema.Natural,
  item: Schema.Json,
});
/** A claimed turn that is over with no answer to keep. Nothing works on it any more. */
const Over = Schema.TaggedStruct("over", {
  turn: TurnId,
  how: Schema.Literals(["malformed", "interrupted", "unsent"]),
});
export type Over = typeof Over.Type;
const Record = Schema.Union([Opened, Reopened, Configured, Claim, Changed, Ended, Over]);

// Only the envelope and the two ACP payloads read by applyUpdate have meaning to
// recovery. Keep the original JSON, including opaque extension data, in the log.
const count = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0), Schema.isMultipleOf(1));
const Envelope = Schema.Union([
  PermissionAnswered,
  Schema.TaggedStruct("permission_request", {
    turn: TurnId,
    request: RequestId,
    toolCall: Schema.Struct({ toolCallId: Schema.String }),
    options: Schema.Array(
      Schema.Struct({ kind: Schema.String, name: Schema.String, optionId: Schema.String }),
    ),
  }),
  Schema.TaggedStruct("update", {
    turn: TurnId,
    update: Schema.Union([
      Schema.Struct({
        sessionUpdate: Schema.Literal("usage_update"),
        used: count,
        size: count,
        cost: Schema.optionalKey(
          Schema.NullOr(Schema.Struct({ amount: Schema.Finite, currency: Schema.String })),
        ),
      }),
      Schema.Struct({
        sessionUpdate: Schema.Literal("config_option_update"),
        ...Options.Changed.fields,
      }),
      Schema.Struct({
        sessionUpdate: Schema.NonEmptyString.check(
          Schema.makeFilter((tag) => tag !== "usage_update" && tag !== "config_option_update"),
        ),
      }),
    ]),
  }),
]);
const forFold = Schema.declare((item: unknown): item is Update => Schema.is(Envelope)(item));

export const stream = (id: SessionId) => "session/" + id;
// The empty stream itself supplies the opening id. Each sender's turn supplies
// one parent, even for long ids, punctuation or unpaired UTF-16 surrogates.
const opened = EntryId.make("opened");
// A change on explicit reopen follows one exact head of this session stream.
const reopened = (revision: Revision) =>
  child(EntryName.make("reopened"), EntryId.make(String(revision)));
export const idOf = Effect.fnUntraced(function* (...parts: readonly [string, ...string[]]) {
  const digest = yield* Digest.Digest;
  const text = JSON.stringify(parts.length === 1 ? parts[0] : parts);
  return EntryId.make(yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(text)));
}, Effect.provide(Digest.layerWebCrypto));
const parentOf = (turn: TurnId) => idOf(turn);
// One claim and end per turn. Equal updates are distinct by their place inside that turn.
const claimed = (parent: EntryId) => child(EntryName.make("claimed"), parent);
const updated = (parent: EntryId, index: number) =>
  child(EntryName.make("updated-" + index), parent);
const ended = (parent: EntryId) => child(EntryName.make("ended"), parent);
const over = (parent: EntryId) => child(EntryName.make("over"), parent);
/** The rows of one turn, for a writer that saves them together with rows of its own. */
export const rowsOf = Effect.fnUntraced(function* (turn: TurnId) {
  const parent = yield* parentOf(turn);
  return {
    parent,
    over: [ended(parent), over(parent)],
    claim: (body: Claim) => ({ id: claimed(parent), entry: { type: "claimed", body } }),
    /** Fails when the update is not JSON, or is one `read` could not take back. */
    update: (index: number, item: Update) =>
      Schema.decodeUnknownOption(Schema.Json)(item).pipe(
        Option.filter(Schema.is(Envelope)),
        Option.map((json) => ({
          id: updated(parent, index),
          entry: { type: "updated", body: Changed.make({ turn, index, item: json }) },
        })),
        Result.fromOption(() => "no row can hold this update"),
      ),
    end: (body: Ended | Over) => ({
      id: body._tag === "ended" ? ended(parent) : over(parent),
      entry: { type: body._tag, body },
    }),
  };
});

export const open = (book: Ledger["Service"], session: Session, caller: string, job: string) =>
  write(
    book.append(stream(session.id), opened, {
      type: "opened",
      body: Schema.encodeSync(Opened)({ _tag: "opened", caller, job, session }),
    }),
  );

const commit = Effect.fnUntraced(function* (
  book: Ledger["Service"],
  session: SessionId,
  revision: Revision,
  key: EntryId,
  entry?: NewEntry,
) {
  const name = stream(session);
  const result = yield* write(
    book.transaction((tx) => {
      // Even an unchanged reopen can race a turn while the harness is loading.
      if (tx.head(name).revision !== revision) return undefined;
      if (!entry) return Result.succeed(undefined);
      // A successful append may be an exact resend. Only the insert owns dispatch.
      if (Option.isSome(tx.get(name, key))) return undefined;
      return Result.map(tx.append(name, key, entry), () => undefined);
    }),
  );
  if (!result) return yield* new UnknownTurn();
  if (Result.isFailure(result)) return yield* write(Effect.fail(result.failure));
});

export const reopen = (
  book: Ledger["Service"],
  revision: Revision,
  before: Session,
  after: Session,
) => {
  const model = after.model.resolved;
  const effort = after.effort.resolved;
  const changed = model !== before.model.resolved || effort !== before.effort.resolved;
  return commit(
    book,
    before.id,
    revision,
    reopened(revision),
    changed ? { type: "reopened", body: Reopened.make({ model, effort }) } : undefined,
  );
};

const configured = (revision: Revision) =>
  child(EntryName.make("configured"), EntryId.make(String(revision)));
export const configure = (
  book: Ledger["Service"],
  revision: Revision,
  { id, model, effort }: Session,
  accepted?: string,
) =>
  commit(book, id, revision, configured(revision), {
    type: "configured",
    body: Configured.make({ model, effort, ...(accepted === undefined ? {} : { accepted }) }),
  });

export const claim = Effect.fnUntraced(function* (
  book: Ledger["Service"],
  session: SessionId,
  revision: Revision,
  body: Claim,
) {
  const parent = yield* parentOf(body.turn);
  yield* commit(book, session, revision, claimed(parent), { type: "claimed", body });
  return parent;
});

export const append = (
  book: Ledger["Service"],
  session: SessionId,
  parent: EntryId,
  index: number,
  item: Update | Ended,
) => {
  if (Schema.is(Ended)(item))
    return write(book.append(stream(session), ended(parent), { type: "ended", body: item }));
  const checked = Schema.decodeUnknownResult(Schema.Json)(item);
  if (Result.isFailure(checked)) return Effect.fail(bad(checked.failure));
  const body = Changed.make({ turn: item.turn, index, item: checked.success });
  return write(book.append(stream(session), updated(parent, index), { type: "updated", body }));
};

/** The parts of an update that decide what a turn's last message is. */
const spoken = Schema.is(
  Schema.Struct({
    sessionUpdate: Schema.Literal("agent_message_chunk"),
    content: Schema.Struct({ type: Schema.Literal("text"), text: Schema.NonEmptyString }),
    /** All pieces of one message have the same id, if the harness gives ids. */
    messageId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
);
/** A file inside a message has words of its own, and they are not among the text. */
const embedded = Schema.is(
  Schema.Struct({
    sessionUpdate: Schema.Literal("agent_message_chunk"),
    content: Schema.Struct({ type: Schema.Literal("resource") }),
  }),
);
const thought = Schema.is(Schema.Struct({ sessionUpdate: Schema.Literal("agent_thought_chunk") }));
const called = Schema.is(Schema.Struct({ toolCallId: Schema.String }));
/** Collect what the agent says after its last tool call. Two messages get a paragraph break
 * between them, and the pieces of one join as they came. Ids tell messages apart. Where one is
 * missing, a thought in between does. With neither, the pieces join: nobody can tell. */
const listen = () => {
  const calls = new Set<string>();
  let text = "";
  let id: string | undefined;
  let paused = false;
  let whole = true;
  return (update: unknown) => {
    if (thought(update)) paused = true;
    else if (embedded(update)) whole = false;
    else if (spoken(update)) {
      const next = update.messageId ?? undefined;
      const apart = id !== undefined && next !== undefined ? next !== id : paused;
      text += (text && apart ? "\n\n" : "") + update.content.text;
      id = next ?? id;
      paused = false;
      // A late word about an earlier call starts nothing, so it cuts nothing.
    } else if (called(update) && !calls.has(update.toolCallId)) {
      calls.add(update.toolCallId);
      text = "";
      id = undefined;
      whole = true;
    }
    return { text, whole };
  };
};
interface Turn {
  readonly claim: Claim;
  /** What the agent said after its last tool call, from the updates the book holds. It is not
   * whole when a file was part of it. */
  last: { readonly text: string; readonly whole: boolean };
  end?: Ended;
  over?: Over["how"];
}

export const read = Effect.fnUntraced(function* (book: RemoteLedger["Service"], id: SessionId) {
  const name = stream(id);
  const rows = yield* book
    .read(name, Revision.make(0))
    .pipe(
      Stream.runCollect,
      Effect.catchTag("EmptyTypes", Effect.die),
      Effect.mapError(unavailable),
    );
  const turns = new Map<TurnId, Turn>();
  const settings = new Map<string, typeof Configured.Type>();
  let initial: typeof Opened.Type | undefined;
  let session: Session | undefined;
  let active:
    | { turn: Turn; parent: EntryId; index: number; listen: ReturnType<typeof listen> }
    | undefined;
  let revision = Revision.make(0);
  for (const row of rows) {
    const body = yield* Schema.decodeUnknownEffect(Record)(row.body, {
      onExcessProperty: "error",
    }).pipe(Effect.mapError(bad));
    if (row.stream !== name || row.revision !== revision + 1 || row.type !== body._tag)
      return yield* bad(row);
    const before = revision;
    revision = row.revision;
    if (Schema.is(Opened)(body)) {
      if (
        initial ||
        row.id !== opened ||
        body.session.id !== id ||
        body.session.last ||
        body.session.usage
      )
        return yield* bad(row);
      initial = body;
      session = body.session;
      continue;
    }
    if (!initial || !session) return yield* bad(row);
    if (Schema.is(Reopened)(body)) {
      if (active || row.id !== reopened(before)) return yield* bad(row);
      session = {
        ...session,
        model: { ...session.model, resolved: body.model },
        effort: { ...session.effort, resolved: body.effort },
      };
      continue;
    }
    if (Schema.is(Configured)(body)) {
      if (active || row.id !== configured(before)) return yield* bad(row);
      if (body.accepted !== undefined) {
        if (settings.has(body.accepted)) return yield* bad(row);
        settings.set(body.accepted, body);
      }
      session = { ...session, model: body.model, effort: body.effort };
      continue;
    }
    if (Schema.is(Claim)(body)) {
      const parent = yield* parentOf(body.turn);
      if (
        active ||
        turns.has(body.turn) ||
        body.caller !== initial.caller ||
        row.id !== claimed(parent)
      )
        return yield* bad(row);
      active = {
        parent,
        turn: { claim: body, last: { text: "", whole: true } },
        index: 0,
        listen: listen(),
      };
      turns.set(body.turn, active.turn);
      continue;
    }
    if (!active || body.turn !== active.turn.claim.turn) return yield* bad(row);
    if (Schema.is(Changed)(body)) {
      if (body.index !== active.index || row.id !== updated(active.parent, active.index++))
        return yield* bad(row);
      const item = yield* Schema.decodeUnknownEffect(forFold)(body.item).pipe(Effect.mapError(bad));
      if (item.turn !== body.turn) return yield* bad(row);
      session = applyUpdate(session, item);
      active.turn.last = active.listen(
        item._tag === "permission_request" ? item.toolCall : "update" in item && item.update,
      );
    } else if (Schema.is(Over)(body)) {
      if (row.id !== over(active.parent)) return yield* bad(row);
      active.turn.over = body.how;
      active = undefined;
    } else {
      if (row.id !== ended(active.parent)) return yield* bad(row);
      active.turn.end = body;
      active = undefined;
      session = applyUpdate(session, body);
    }
  }
  if (!initial || !session) return yield* new NoSession();
  // The opening job owns an empty session. A claim transfers this only on its confirmed end.
  const previous = session.last
    ? (turns.get(session.last.turn)?.claim.job ?? initial.job)
    : initial.job;
  return {
    caller: initial.caller,
    previous,
    session,
    turns,
    settings,
    revision,
    pending: active?.turn.claim,
  };
});
