import { Sender } from "@kalfa/identity";
import { EntryId, type Ledger, Revision, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { Effect, Option, Result, Schema, Stream } from "effect";
import { SecureRandom } from "effect/crypto";

import { bad, unavailable, write } from "../ledger/history.ts";
import { NoSession, RequestId, SessionId, StopReason, TurnId } from "../values.ts";
import { Work } from "./agent.ts";
import { HandOff, Prompt } from "./turn.ts";

export const PrivateRequest = Schema.TaggedUnion({
  prompt: {
    text: Schema.String,
    /** The turn of a mention. `text` is only how it begins: the project gives the words of the post once it said yes, and no row
     * here holds them. A lost session is opened again for it. It carries no script. */
    mention: Schema.optionalKey(Schema.Literal(true)),
    script: Schema.optionalKey(
      Schema.Struct({
        name: Schema.NonEmptyString,
        issuer: Process.Id,
        senders: Schema.NonEmptyArray(Sender),
      }),
    ),
  },
  config: { model: Schema.optionalKey(Schema.String), effort: Schema.optionalKey(Schema.String) },
  answer: { turn: TurnId, request: RequestId, reply: Schema.Literals(["allow", "reject"]) },
  cancel: { turn: TurnId },
});
export type PrivateRequest = typeof PrivateRequest.Type;
export const Origin = Schema.Struct({
  start: Process.Id,
  work: Work,
  caller: Schema.NonEmptyString,
});
export type Origin = typeof Origin.Type;
/** One private request, by where it came from and what it was issued under. Null only while it is being issued. */
export type Requested = Origin & { readonly reference: string | null };
const Issued = Schema.Struct({ ...Origin.fields, request: PrivateRequest });
const Link = Schema.Struct({
  traceId: Schema.String,
  spanId: Schema.String,
  sampled: Schema.Boolean,
});
const Binding = Schema.Struct({ ...Issued.fields, ...HandOff.fields });
const Admission = Schema.Struct({ binding: Binding, link: Schema.NullOr(Link) });
export type Binding = typeof Binding.Type;
export const Reply = Schema.Struct({
  ...Origin.fields,
  reference: HandOff.fields.reference,
  turn: TurnId,
  token: Prompt.token,
  delivery: Program.DeliveryId,
  outcome: Schema.Literals(["ended", "malformed", "stuck", "set", "refused"]),
  /** Always there for an ending, except in a row saved before endings had one. */
  reason: Schema.optionalKey(StopReason),
});
export type Reply = typeof Reply.Type;
// A denied setting before first open leaves the work eligible. Only the
// private queue distinguishes this from a refusal after an open attempt.
const SavedReply = Schema.Struct({
  ...Reply.fields,
  outcome: Schema.Literals([...Reply.fields.outcome.literals, "denied"]),
});
const reply = ({ outcome, ...rest }: typeof SavedReply.Type): Reply => ({
  ...rest,
  outcome: outcome === "denied" ? "refused" : outcome,
});
/** The whole name of one session, and so of its home: every part but who asked. */
export const key = ({
  start,
  work: { starter, room, agent, role, job },
}: Pick<Origin, "start" | "work">) => JSON.stringify([start, starter, room, agent, role, job]);
const strict = { onExcessProperty: "error" } as const;
const stream = (start: Origin["start"] | "") => "agents/queue/" + start;
const requests = "agents/issued";
const same = Schema.toEquivalence(Binding);
const Session = Schema.Struct({ session: SessionId, work: Work });
export const Dispatch = Schema.Struct({
  reference: HandOff.fields.reference,
  /** The attempt that claimed a prompt. A settings change, and an older row, has none. */
  attempt: Schema.optionalKey(Schema.String.check(Schema.isUUID(4))),
});
const Bound = Schema.Struct({ delivery: Program.DeliveryId });
const decode = <S extends Schema.ConstraintDecoder<unknown>>(schema: S, value: unknown) =>
  Schema.decodeUnknownEffect(schema)(value, strict).pipe(Effect.mapError(bad));

/** Only a mention comes with an id, its own, and it always does. */
export const prepareIssue = Effect.fnUntraced(function* (
  origin: Origin,
  request: PrivateRequest,
  id?: string,
) {
  const reference = id ?? SecureRandom.uuidV4Unsafe();
  const mention = request._tag === "prompt" && request.mention === true;
  if (
    mention !== (id !== undefined) ||
    !Schema.is(HandOff.fields.reference)(reference) ||
    // Without its fixed text the post alone would be the prompt, and could begin with a command of the harness.
    (mention && (request.script !== undefined || !request.text.trim()))
  )
    return yield* new NoSession();
  const body = yield* decode(Issued, { ...origin, request });
  if (
    body.request._tag === "config" &&
    body.request.model === undefined &&
    body.request.effort === undefined
  )
    return yield* new NoSession();
  return {
    reference,
    stream: requests,
    id: EntryId.make(reference),
    entry: { type: "issued", body },
  };
}, Effect.withTracerEnabled(false));
export type PreparedIssue = Effect.Success<ReturnType<typeof prepareIssue>>;
const sameIssue = Schema.toEquivalence(Issued);
/** Saves a request, or finds the mention that was issued under this id. That one keeps the fixed text it was issued with, which a
 * newer build may have changed since. False says that the id is another request's. */
export const putIssue = (tx: Transaction, { stream, id, entry }: PreparedIssue) => {
  const saved = tx.get(stream, id);
  if (Option.isNone(saved)) return Result.map(tx.append(stream, id, entry), () => true);
  const { type, body } = saved.value;
  const before = Schema.decodeUnknownOption(Issued)(body, strict);
  const { request } = entry.body;
  return Result.succeed(
    type === entry.type &&
      Option.isSome(before) &&
      before.value.request._tag === "prompt" &&
      request._tag === "prompt" &&
      sameIssue(before.value, {
        ...entry.body,
        request: { ...request, text: before.value.request.text },
      }),
  );
};

export const store = (book: Ledger["Service"]) => {
  const issue = Effect.fnUntraced(function* (
    origin: Origin,
    request: PrivateRequest,
    mention?: string,
  ) {
    const prepared = yield* prepareIssue(origin, request, mention);
    const put = yield* write(book.transaction((tx) => putIssue(tx, prepared)));
    if (!(yield* write(Effect.fromResult(put)))) return yield* new NoSession();
    return { reference: prepared.reference };
  }, Effect.withTracerEnabled(false));

  const get = Effect.fnUntraced(function* <S extends Schema.ConstraintDecoder<unknown>>(
    name: string,
    id: EntryId,
    type: string,
    schema: S,
  ) {
    const row = yield* write(book.transaction((tx) => tx.get(name, id)));
    if (Option.isNone(row)) return;
    if (row.value.stream !== name || row.value.id !== id || row.value.type !== type)
      return yield* bad(row);
    return yield* decode(schema, row.value.body);
  });
  const issued = Effect.fnUntraced(function* (reference: string) {
    if (!Schema.is(HandOff.fields.reference)(reference)) return yield* new NoSession();
    const saved = yield* get(requests, EntryId.make(reference), "issued", Issued);
    if (!saved) return yield* new NoSession();
    return { ...saved, reference };
  });

  /** Every start that a request ever came in for. */
  const starts = Stream.runCollect(book.streams(stream(""))).pipe(
    Effect.mapError(unavailable),
    Effect.flatMap(Effect.forEach((name) => decode(Process.Id, name.slice(stream("").length)))),
  );
  const admissions = Effect.fnUntraced(function* (start: Origin["start"]) {
    const name = stream(start);
    const rows = yield* book
      .read(name, Revision.make(0))
      .pipe(
        Stream.runCollect,
        Effect.catchTag("EmptyTypes", Effect.die),
        Effect.mapError(unavailable),
      );
    const result: (typeof Admission.Type)[] = [];
    for (const row of rows) {
      const item = yield* decode(Admission, row.body);
      const { binding: b } = item;
      if (
        row.type !== "admitted" ||
        row.stream !== name ||
        row.revision !== result.length + 1 ||
        row.id.toString() !== b.reference ||
        b.start !== start ||
        b.agent !== b.work.agent ||
        b._tag !== b.request._tag
      )
        return yield* bad(row);
      result.push(item);
    }
    return result;
  });
  // The process order is durable before its step can finish. A redelivery keeps
  // the original span, even when Program retries from a different life.
  const admit = Effect.fnUntraced(function* (
    binding: Binding,
    link: (typeof Admission.Type)["link"],
  ) {
    const name = stream(binding.start);
    const id = EntryId.make(binding.reference);
    const current = yield* admissions(binding.start);
    for (const item of current) {
      const prior = item.binding;
      if (prior.reference === binding.reference) {
        if (!same(prior, binding)) return yield* new NoSession();
        return;
      }
      if (
        prior.turn === binding.turn ||
        prior.delivery === binding.delivery ||
        prior.token.id === binding.token.id
      )
        return yield* new NoSession();
    }
    yield* write(
      book.append(
        name,
        id,
        {
          type: "admitted",
          body: Schema.encodeSync(Admission)({ binding, link }),
        },
        { expectedRevision: Revision.make(current.length) },
      ),
    );
  });
  const bindControl = (reference: string, delivery: Program.DeliveryId) =>
    write(
      book.append("agents/controls", EntryId.make(reference), {
        type: "control",
        body: Bound.make({ delivery }),
      }),
    );
  const binding = Effect.fnUntraced(function* (start: Origin["start"], reference: string) {
    const saved = yield* get(stream(start), EntryId.make(reference), "admitted", Admission);
    if (!saved || saved.binding.start !== start || saved.binding.reference !== reference)
      return yield* new NoSession();
    return saved.binding;
  });
  const admitted = Effect.fnUntraced(function* (origin: Origin, reference: string) {
    const current = yield* decode(Origin, origin);
    const saved = yield* issued(reference);
    if (!Schema.toEquivalence(Origin)(current, saved)) return yield* new NoSession();
    return yield* binding(current.start, reference);
  });
  const dispatched = Effect.fnUntraced(function* (reference: string) {
    const row = yield* get("agents/dispatch", EntryId.make(reference), "dispatch", Dispatch);
    if (row && row.reference !== reference) return yield* bad(row);
    return row;
  });
  // An exact append may be a resend. Only insertion inside the transaction buys a turn.
  const claim = Effect.fnUntraced(function* ({ reference }: Binding) {
    const id = EntryId.make(reference);
    const name = "agents/dispatch";
    const result = yield* write(
      book.transaction((tx) =>
        Option.isSome(tx.get(name, id))
          ? undefined
          : tx.append(name, id, { type: "dispatch", body: Dispatch.make({ reference }) }),
      ),
    );
    if (!result) return false;
    if (Result.isFailure(result)) return yield* write(Effect.fail(result.failure));
    return true;
  });
  const attach = (b: Binding, session: SessionId) =>
    write(
      book.append("agents/sessions", EntryId.make(b.reference), {
        type: "attached",
        body: { session, work: b.work },
      }),
    );
  const session = Effect.fnUntraced(function* (b: Binding) {
    const row = yield* get("agents/sessions", EntryId.make(b.reference), "attached", Session);
    if (row && !Schema.toEquivalence(Work)(row.work, b.work)) return yield* bad(row);
    return row?.session;
  });
  const savedReply = (reference: string) =>
    get("agents/replies", EntryId.make(reference), "reply", SavedReply);
  const receipt = (reference: string) =>
    Effect.map(savedReply(reference), (saved) => saved && reply(saved));
  const finish = Effect.fnUntraced(function* (
    { start, work, caller, reference, turn, token, delivery }: Binding,
    outcome: typeof SavedReply.Type.outcome,
    reason?: StopReason,
  ) {
    const body = {
      start,
      work,
      caller,
      reference,
      turn,
      token,
      delivery,
      outcome,
      ...(reason === undefined ? {} : { reason }),
    };
    yield* write(
      book.append("agents/replies", EntryId.make(reference), {
        type: "reply",
        body: Schema.encodeSync(SavedReply)(body),
      }),
    );
    return reply(body);
  });
  return {
    issue,
    issued,
    admitted,
    starts,
    admissions,
    admit,
    bindControl,
    binding,
    claim,
    dispatched,
    session,
    attach,
    savedReply,
    receipt,
    finish,
  };
};
