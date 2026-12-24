import type { AgentId } from "@kalfa/identity";
import { EntryId, Ledger, type Transaction } from "@kalfa/ledger";
import { Effect, Option, Result, Schema } from "effect";

import { bad, write } from "../ledger/history.ts";
import { Args, nameOf, Receipt, SummonRefused } from "./agent.ts";

const requests = "agents/requests";
const summons = "agents/summons";
const sameRequest = Schema.toEquivalence(Args);
const sameReceipt = Schema.toEquivalence(Receipt);

const read = <A extends typeof Args.Type | typeof Receipt.Type>(
  tx: Transaction,
  stream: string,
  id: EntryId,
  type: string,
  schema: Schema.Codec<A, unknown>,
) => {
  const found = tx.get(stream, id);
  if (Option.isNone(found)) return undefined;
  const row = found.value;
  if (row.stream !== stream || row.type !== type || row.id !== id) return bad(row);
  const body = Schema.decodeUnknownResult(schema)(row.body, { onExcessProperty: "error" });
  if (Result.isFailure(body)) return bad(body.failure);
  if (body.success.agent !== id.toString()) return bad(row);
  return body.success;
};

// Check both immutable facts in one snapshot. Only the transaction inserting
// the receipt wins a start. No answer here conveys current liveness.
const save = Effect.fnUntraced(function* (
  agent: AgentId,
  args?: typeof Args.Type,
  receipt?: typeof Receipt.Type,
) {
  const book = yield* Ledger;
  const id = EntryId.make(agent);
  const result = yield* write(
    book.transaction((tx) => {
      const request = read(tx, requests, id, "requested", Args);
      if (request && "_tag" in request) return Result.fail(request);
      const started = read(tx, summons, id, "summoned", Receipt);
      if (started && "_tag" in started) return Result.fail(started);
      if (
        started &&
        (!request || !Option.contains(nameOf(request.human, request.name), started.name))
      )
        return Result.fail(bad(started));
      if (request && args && !sameRequest(request, args))
        return Result.fail(new SummonRefused({ reason: "conflict" }));
      if (started && receipt && !sameReceipt(started, receipt)) return Result.fail(bad(started));
      if (!request && args && !receipt) {
        const written = tx.append(requests, id, { type: "requested", body: args });
        if (Result.isFailure(written)) return Result.fail(written.failure);
      }
      if (!started && receipt) {
        if (!request) return Result.fail(bad(receipt));
        const written = tx.append(summons, id, { type: "summoned", body: receipt });
        if (Result.isFailure(written)) return Result.fail(written.failure);
      }
      return Result.succeed({ request, started });
    }),
  );
  if (result._tag === "Failure") {
    const error = result.failure;
    if (error._tag === "SummonRefused" || error._tag === "AgentsUnavailable") return yield* error;
    return yield* write(Effect.fail(error));
  }
  return result.success;
});

/** What a summon asked for, once that is saved. It stays after the agent has left, and says nothing about a process. */
export const settingsOf = (agent: AgentId) =>
  save(agent).pipe(Effect.map((saved) => saved.request));

export const pin = (args: typeof Args.Type) =>
  save(args.agent, args).pipe(Effect.map((saved) => saved.started));
export const record = (args: typeof Args.Type, receipt: typeof Receipt.Type) =>
  save(args.agent, args, receipt);
export const original = Effect.fnUntraced(function* (agent: AgentId) {
  const { request, started } = yield* save(agent);
  if (!request || !started) return yield* new SummonRefused({ reason: "unconfirmed" });
  return { request, started };
});
