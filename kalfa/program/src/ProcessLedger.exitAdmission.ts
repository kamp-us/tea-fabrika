import type { LedgerAdmission } from "@kalfa/ledger";
import { Context, Layer, Option, Result, Schema } from "effect";

import { registration } from "./internal/ledgerRegistrationFacts.ts";
import { Name, type Place } from "./internal/schemas.ts";
import { Exit, Sender } from "./internal/signalEntry.ts";
import { SIGNALS } from "./internal/streams.ts";

type Tx = Parameters<LedgerAdmission.Admit>[1];

/** The app checks the actual signal and the target found on this draft. */
export type MayStop = (
  entry: LedgerAdmission.Incoming,
  target: typeof Exit.Type & { readonly place: Place; readonly room?: string },
  tx: Pick<Tx, "get" | "read" | "head">,
) => Result.Result<void, string>;

export class ExitAdmission extends Context.Service<
  ExitAdmission,
  LedgerAdmission.LedgerAdmission
>()("@kalfa/program/ledger/ProcessLedger.ExitAdmission") {}

const strict = { onExcessProperty: "error" } as const;
const decode = Schema.decodeUnknownOption(Exit, strict);
const source = Schema.decodeUnknownOption(Sender, strict);
const named = Schema.is(Name);

export const exitAdmission = (mayStop: MayStop) =>
  Layer.succeed(
    ExitAdmission,
    ExitAdmission.of({
      admit(entry, tx) {
        if (entry.stream !== SIGNALS || entry.type !== "exit") return Result.void;
        const body = Option.getOrUndefined(decode(entry.body));
        const sender = Option.getOrUndefined(source(entry.metadata.signal));
        if (!body || !sender || (sender._tag === "process" && !named(sender.name)))
          return Result.fail("invalid exit signal");
        const state = registration(tx, body.process);
        if (Result.isFailure(state)) return Result.fail(state.failure);
        const { fate, holder, closing } = state.success.life;
        if (
          closing ||
          fate._tag !== "live" ||
          fate.pid !== body.pid ||
          fate.id !== body.id ||
          holder?.id !== body.id
        )
          return Result.fail("no process");
        const { get, read, head } = tx;
        return mayStop(
          entry,
          {
            ...body,
            place: fate.place,
            ...(holder?.room === undefined ? {} : { room: holder.room }),
          },
          { get, read, head },
        );
      },
    }),
  );
