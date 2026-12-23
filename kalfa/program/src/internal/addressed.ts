import { Schema, Option, Result } from "effect";

import type { Any } from "../Program.ts";
import { DeliveryId } from "../Step.ts";
import { definitionsOf, replyOf } from "./deferred.ts";
import { type Parts, runnableOf } from "./parts.ts";
import { runsPlain } from "./plain.ts";
import { Id, Name, Place, Down, Exit } from "./schemas.ts";
import { Timeout } from "./timers.ts";
import { inputCodec } from "./view.ts";

export const Addressed = Schema.Struct({
  to: Schema.Struct({ name: Name, id: Id, computer: Place, room: Schema.NonEmptyString }),
  send: Schema.Struct({ issuer: Id, local: DeliveryId }),
  senders: Schema.NonEmptyArray(Schema.Json),
  message: Schema.Json,
});
export const addressed = Schema.decodeUnknownSync(Addressed, { onExcessProperty: "error" });

/** An unregistered reader can only take legacy mail. */
export function forReader(entry: { readonly type: string; readonly body: Schema.Json }, id?: Id) {
  return entry.type !== "addressed" || (id !== undefined && addressed(entry.body).to.id === id);
}

export const control = Schema.is(
  Schema.Union([Down, Exit, Timeout, Schema.toEncoded(Schema.toCodecJson(Timeout))]),
);
export const decode = (parts: Parts, body: Schema.Json) =>
  runsPlain(() => {
    const codec = inputCodec<unknown>(parts);
    return codec === undefined
      ? Option.none()
      : Result.getSuccess(Schema.decodeUnknownResult(codec)(body));
  });

/** Run the same input check before a checked send decides between admission and a durable refusal. */
export const acceptsInput = (
  programs: readonly Any[],
  name: string,
  body: Schema.Json,
  answer = false,
) => {
  const parts = programs.map((p) => runnableOf(p).parts).find((p) => p.name === name);
  return (
    !!parts &&
    (parts.inputFields !== undefined && replyOf(definitionsOf(parts), body) !== undefined) ===
      answer &&
    !control(body) &&
    Option.exists(decode(parts, body), (message) => !control(message))
  );
};
