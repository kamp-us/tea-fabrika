import { EntryId, type Ledger, Position, Revision } from "@kalfa/ledger";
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

export const outcomeOf = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  send: Parameters<typeof keyOf>[0],
  job: { name: typeof Process.Name.Type; id: typeof Process.Id.Type },
  decision: { entry: EntryId; revision: Revision; stream: string },
  message: Schema.Json,
): Effect.fn.Return<SendResult | undefined, import("./Send.ts").SendFailed> {
  const key = keyOf(send);
  const { read, taken, refused } = yield* ledger
    .transaction((tx) => {
      const row = Option.getOrThrow(tx.get("os/sends", key));
      const { saved } = evidence(tx, row);
      if (!Equal.equals(saved.decision, decision)) throw new Error("changed acceptance");
      const entry = Option.getOrThrow(tx.get(decision.stream, decision.entry));
      const take = Option.getOrUndefined(tx.get("os/takes", key));
      const refusal = Option.getOrUndefined(tx.get("os/refusals", key));
      const fact = { send, to: saved.to, entry: entry.id, revision: entry.revision };
      if (
        (take &&
          (take.type !== "taken" ||
            take.position <= row.position ||
            !Equal.equals(take.body, fact) ||
            !Equal.equals(take.metadata.writer, { _tag: "runner" }))) ||
        (refusal &&
          (take ||
            refusal.type !== "refused" ||
            !Equal.equals(refusal.body, { ...fact, reason: "denied" }) ||
            !Equal.equals(refusal.metadata.writer, { _tag: "runner" })))
      )
        throw new Error("invalid take or refusal");
      return {
        read: ProcessLedger.deliveryResult(tx, job.name, job.id, entry, message),
        taken: !!take,
        refused: refusal?.id,
      };
    })
    .pipe(Effect.mapError((cause) => failure("unavailable", cause)));
  if (refused) return { _tag: "refused", entry: refused };
  const result = Option.getOrUndefined(yield* read);
  if (!result) return;
  if (result.answered) return { _tag: "answered", position: result.answered };
  if (result.refused) return { _tag: "refused", entry: decision.entry };
  if (result.exited) return taken || result.taken ? { _tag: "interrupted" } : { _tag: "untouched" };
});
