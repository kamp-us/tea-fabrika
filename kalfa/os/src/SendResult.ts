import { type Entry, EntryId, type Ledger, Position, Revision } from "@kalfa/ledger";
import { type Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Equal, Option, Schema } from "effect";

import { evidence, failure, keyOf } from "./Send.ts";

export const Notice = Schema.Struct({
  id: Schema.NonEmptyString,
  actor: Schema.NonEmptyString,
  text: Schema.NonEmptyString,
});
export type Notice = typeof Notice.Type;
const risks = Schema.optionalKey(Schema.Array(Schema.NonEmptyString));
export const SendResult = Schema.TaggedUnion({
  untouched: { risks },
  interrupted: { risks },
  refused: { entry: EntryId, risks },
  answered: { position: Position, risks },
});
export type SendResult = typeof SendResult.Type;

const words = {
  untouched: "was never taken.",
  interrupted: "was interrupted. Its result is unknown.",
  refused: "was refused.",
  answered: "was answered.",
};
export const sentence = (send: { local: string }, result: SendResult["_tag"]) =>
  "Your input " + send.local + " " + words[result];

const Waits = Schema.Struct({ reason: Schema.Literal("question"), line: Schema.NonEmptyString });
/** The line that waits for an answer, when that is why this refusal was saved. */
export const waitsOn = (row: Option.Option<Entry>) =>
  Option.isSome(row) && Schema.is(Waits)(row.value.body) ? row.value.body.line : undefined;
/** The body of a saved refusal of this message, and the line that waits for an answer when that is why. */
export function refusalOf(body: Schema.Json, fact: object) {
  const line = Schema.is(Waits)(body) ? body.line : undefined;
  const why = line === undefined ? { reason: "denied" } : { reason: "question", line };
  return Equal.equals(body, { ...fact, ...why }) ? { line } : undefined;
}

/**
 * The runner saves a take or a refusal after the receipt, for the same inbox entry. With both, a script took the message and then set it
 * aside, so the refusal comes later and is what the sender hears.
 */
export function admission(
  row: Entry,
  { send, to }: Pick<ReturnType<typeof evidence>["saved"], "send" | "to">,
  entry: Entry,
  take?: Entry,
  refusal?: Entry,
) {
  const fact = { send, to, entry: entry.id, revision: entry.revision };
  if (
    (take &&
      (take.type !== "taken" ||
        take.position <= row.position ||
        !Equal.equals(take.body, fact) ||
        !Equal.equals(take.metadata.writer, { _tag: "runner" }))) ||
    (refusal &&
      (refusal.position <= (take ?? row).position ||
        refusal.type !== "refused" ||
        !refusalOf(refusal.body, fact) ||
        !Equal.equals(refusal.metadata.writer, { _tag: "runner" })))
  )
    throw new Error("invalid take or refusal");
}

/** The take or refusal, unless the job was already over. The end settled the send by then. */
export const inTime = (row: Entry | undefined, ending: number | undefined) =>
  row && (!ending || row.position < ending) ? row : undefined;

/** A saved result wins over the job's end. With neither, the send is not settled. */
export function settle(
  {
    answered,
    refused,
    ending,
    taken,
  }: Option.Option.Value<Effect.Success<ReturnType<typeof ProcessLedger.deliveryResult>>>,
  admitted: boolean,
) {
  if (answered) return { _tag: "answered", position: answered } as const;
  if (refused) return { _tag: "refused", position: refused } as const;
  if (ending)
    return { _tag: admitted || taken ? "interrupted" : "untouched", position: ending } as const;
}

export const outcomeOf = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  send: Parameters<typeof keyOf>[0],
  job: { name: typeof Process.Name.Type; id: typeof Process.Id.Type },
  decision: { entry: EntryId; revision: Revision; stream: string },
  message: Schema.Json,
): Effect.fn.Return<SendResult | undefined, import("./Send.ts").SendFailed> {
  const key = keyOf(send);
  const { read, take, refusal } = yield* ledger
    .transaction((tx) => {
      const row = Option.getOrThrow(tx.get("os/sends", key));
      const { saved } = evidence(tx, row);
      if (!Equal.equals(saved.decision, decision)) throw new Error("changed acceptance");
      const entry = Option.getOrThrow(tx.get(decision.stream, decision.entry));
      const take = Option.getOrUndefined(tx.get("os/takes", key));
      const refusal = Option.getOrUndefined(tx.get("os/refusals", key));
      admission(row, saved, entry, take, refusal);
      return {
        read: ProcessLedger.deliveryResult(tx, job.name, job.id, entry, message),
        take,
        refusal,
      };
    })
    .pipe(Effect.mapError((cause) => failure("unavailable", cause)));
  const result = Option.getOrUndefined(yield* read);
  const refused = inTime(refusal, result?.ending);
  if (refused) return { _tag: "refused", entry: refused.id };
  const settled = result && settle(result, !!inTime(take, result.ending));
  if (!settled) return;
  const { _tag } = settled;
  if (_tag === "answered") return settled;
  return _tag === "refused" ? { _tag, entry: decision.entry } : { _tag };
});
