import {
  type Entry,
  EntryId,
  type Ledger,
  Position,
  Revision,
  type Transaction,
} from "@kalfa/ledger";
import { type Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Equal, Option, Schema } from "effect";

import { mayAnswer } from "./Answer.ts";
import { Origin } from "./ScriptDecision.ts";
import { evidence, failure, keyOf } from "./Send.ts";

export const Notice = Schema.Struct({
  id: Schema.NonEmptyString,
  actor: Schema.NonEmptyString,
  text: Schema.NonEmptyString,
});
export type Notice = typeof Notice.Type;
const risks = Schema.optionalKey(Schema.Array(Schema.NonEmptyString));
/** Why a step that answers once was refused. Only its sender may read it: the room sees that the step ended, and nothing of this. */
const Refusal = Schema.Struct({
  program: Schema.NonEmptyString,
  reason: Schema.Literals(["denied", "invalid", "unavailable"]),
  waited: Schema.optionalKey(Schema.Finite),
});
export const SendResult = Schema.TaggedUnion({
  untouched: { risks },
  interrupted: { risks },
  refused: { entry: EntryId, refusal: Schema.optionalKey(Refusal), risks },
  answered: { position: Position, risks },
});
export type SendResult = typeof SendResult.Type;

const words = {
  untouched: "was never taken.",
  interrupted: "was interrupted. Its result is unknown.",
  refused: "was refused.",
  answered: "was answered.",
};
export const sentence = (
  send: { local: string },
  result: { _tag: SendResult["_tag"]; refusal?: typeof Refusal.Type },
) =>
  result.refusal
    ? refusedWords(result.refusal)
    : "Your input " + send.local + " " + words[result._tag];

/** `1 minute`, `90 seconds`: the largest of the two that is whole. */
const spell = (waited: number) => {
  const seconds = Math.max(1, Math.round(waited / 1000));
  const [count, unit] = seconds % 60 ? [seconds, "second"] : [seconds / 60, "minute"];
  return count + " " + unit + (count === 1 ? "" : "s");
};
const refusedWords = ({ program, reason, waited }: typeof Refusal.Type) => {
  const name = program.slice(program.lastIndexOf("/") + 1);
  if (reason === "denied") return name + " was refused: you may not do this here.";
  if (reason === "invalid")
    return name + " was refused: the project could not use the values it was given.";
  const time = waited ? " for " + spell(waited) : "";
  return (
    name + " gave up: the project's record could not be reached" + time + ". Start it again later."
  );
};

const Waits = Schema.Struct({ reason: Schema.Literal("question"), line: Schema.NonEmptyString });
/** Why a message went nowhere, in words for its sender. */
export interface Unsent {
  readonly text: string;
  /** The words on a joined computer, when they differ. A prompt there cannot answer a script's question yet. */
  readonly joined?: string;
}
/** What the sender of a message to a script reads when a question, or the end of a step, is why it went nowhere. */
export function unsent(
  tx: Pick<Transaction, "get">,
  {
    send,
    decision,
    held,
    senders,
    outcome,
  }: Pick<ReturnType<typeof evidence>["saved"], "send" | "decision" | "held" | "senders"> & {
    readonly outcome?: SendResult;
  },
): Unsent | undefined {
  const answers = held?.by.startsWith("answer");
  // Its step was gone when it came, or ended before it took it.
  const late = outcome?._tag === "untouched";
  if (held && (late || (decision._tag === "refused" && decision.reason === "NoProcess")))
    return {
      text: `${held.step} ended. ${answers ? "Your notes weren't sent" : "Not sent: " + held.words}.`,
    };
  if (outcome ? !late && outcome._tag !== "refused" : decision._tag === "accepted") return;
  const row = Option.getOrUndefined(tx.get("os/refusals", keyOf(send)));
  const mail =
    decision._tag === "accepted" ? tx.get(decision.stream, decision.entry) : Option.none();
  const { origin } = Option.getOrUndefined(mail)?.metadata ?? {};
  const mark = held ?? (Schema.is(Origin)(origin) ? origin : undefined);
  // The job was over before it took the answer. The words are the line, which starts with the job's name.
  const answer = mark?.by === "answer" ? mark.words : undefined;
  if (late)
    return answer ? { text: answer.split(" ")[0] + " ended. Your notes weren't sent." } : undefined;
  // An answer that was refused before its script took it leaves its question open.
  const line = Schema.is(Waits)(row?.body) ? row.body.line : answer;
  if (!line) return;
  const waits = (how: string) => line + " waits for an answer." + how + " Nothing was sent.";
  // It names no key: the line is gone from the prompt by now, and Tab shows a question only for a typed line.
  return {
    text: waits(""),
    ...(mayAnswer(senders) ? { joined: waits(" This computer cannot answer it yet.") } : {}),
  };
}
/** Whether this is the saved refusal of this message, for either of the two reasons. */
export const refuses = (body: Schema.Json, fact: object) =>
  Equal.equals(
    body,
    Schema.is(Waits)(body)
      ? { ...fact, reason: "question", line: body.line }
      : { ...fact, reason: "denied" },
  );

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
        !refuses(refusal.body, fact) ||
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
    refusal,
    ending,
    taken,
  }: Option.Option.Value<Effect.Success<ReturnType<typeof ProcessLedger.deliveryResult>>>,
  admitted: boolean,
) {
  if (answered) return { _tag: "answered", position: answered } as const;
  if (refused)
    return {
      _tag: "refused",
      position: refused,
      ...(refusal ? { refusal } : {}),
    } as const;
  if (ending)
    return { _tag: admitted || taken ? "interrupted" : "untouched", position: ending } as const;
}

/** What the sender hears, from what became of the delivery and what the runner saved for the same inbox entry. */
export function told(
  entry: EntryId,
  result: Parameters<typeof settle>[0] | undefined,
  take: Entry | undefined,
  refusal: Entry | undefined,
): SendResult | undefined {
  const refused = inTime(refusal, result?.ending);
  if (refused) return { _tag: "refused", entry: refused.id };
  const settled = result && settle(result, !!inTime(take, result.ending));
  if (!settled) return;
  if (settled._tag === "answered") return settled;
  if (settled._tag !== "refused") return { _tag: settled._tag };
  const { position: _, ...rest } = settled;
  return { ...rest, entry };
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
  return told(decision.entry, Option.getOrUndefined(yield* read), take, refusal);
});
