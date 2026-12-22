import { EntryId, type RemoteLedger } from "@kalfa/ledger";
import { type Duration, Effect, Result } from "effect";
import { SecureRandom } from "effect/crypto";

import type { ProgramUnavailable } from "../JournalLedger.ts";
import type { Metadata } from "../Step.ts";
import { Guard } from "./guard.ts";
import { readFacts, unavailable } from "./ledgerFacts.ts";
import { scopedId } from "./ledgerInbox.ts";
import {
  bound,
  decodeSignal,
  type Operation,
  ownerOf,
  readSignals,
  type Sender,
} from "./ledgerSignalHistory.ts";
import { receiveSignals } from "./ledgerSignalReader.ts";
import type { CallOptions, Signals } from "./registry.ts";
import { type Id, type Name, type Pid, Ref } from "./schemas.ts";
import { SIGNALS } from "./streams.ts";

type Ledger = RemoteLedger["Service"];
type ProcessSender = Extract<Sender, { _tag: "process" }>;
const fresh = () => EntryId.make(SecureRandom.uuidV4Unsafe());

const first = Effect.fnUntraced(function* (ledger: Ledger, id: EntryId) {
  const entry = (yield* readSignals(ledger)).find((e) => e.id === id);
  if (!entry) return;
  const row = decodeSignal(entry);
  if (!row) return yield* Effect.die(new Error("invalid saved operation at " + entry.revision));
  return row.body;
});

const requestKind = (op: Operation) => (op._tag === "noproc" ? "exit" : op._tag);

/** A concurrent proposal may have won with another ref. Recover the original even if the reply was lost. */
const save = Effect.fnUntraced(function* (
  ledger: Ledger,
  id: EntryId,
  body: Operation,
  signal: Sender,
  source?: Metadata,
) {
  // Only a guard asks whom a step acts for, so only under one does the row say who asked for this operation.
  const initiator = (yield* Guard) && source;
  const metadata = { signal, ...(initiator ? { initiator } : {}) };
  const result = yield* Effect.result(
    ledger.append(SIGNALS, id, { type: body._tag, body, metadata }),
  );
  if (Result.isSuccess(result)) return { body, position: result.success.position };
  const entry = (yield* readSignals(ledger)).find((e) => e.id === id);
  const kept = entry && decodeSignal(entry);
  if (kept && requestKind(kept.body) === requestKind(body))
    return { body: kept.body, position: kept.entry.position };
  return yield* unavailable(Effect.fail(result.failure));
});

type Registered = { readonly process: Name; readonly pid: Pid; readonly id?: Id };

export const signalsOn = (
  ledger: Ledger,
  recheck: Duration.Duration,
  registry: Effect.Effect<readonly Registered[], ProgramUnavailable>,
): Signals => ({
  receive: (self) => receiveSignals(ledger, recheck, self),
  controls: ({ lookup, requestOf, watcherOf, linkerOf, foreignRef }) => {
    const from = (caller: NonNullable<CallOptions["caller"]>, id: Id): ProcessSender => ({
      _tag: "process",
      name: caller.name,
      pid: caller.pid,
      id,
    });
    const key = (kind: string, options: CallOptions) =>
      scopedId(kind, requestOf(options), EntryId.make("request"));
    return {
      monitor: (target, options) =>
        Effect.gen(function* () {
          const sender = from(options.caller, yield* watcherOf(options.caller, target));
          const id = key("monitor", options);
          const kept = yield* first(ledger, id);
          const body =
            kept ??
            (yield* save(
              ledger,
              id,
              { _tag: "monitor", target, ref: Ref.make(SecureRandom.uuidV4Unsafe()) },
              sender,
              options.caller.source,
            )).body;
          if (body._tag !== "monitor")
            return yield* Effect.die(new Error("invalid monitor receipt"));
          return body.ref;
        }).pipe(Effect.orDie),
      demonitor: (ref, { caller }) =>
        Effect.gen(function* () {
          const owner = yield* ownerOf(ledger, ref);
          if (owner === undefined) return;
          if (lookup(caller)?.id !== owner) return yield* foreignRef(caller, ref);
          const sender = from(caller, owner);
          yield* save(ledger, fresh(), { _tag: "demonitor", ref }, sender);
        }).pipe(Effect.orDie),
      link: (process, caller) =>
        Effect.gen(function* () {
          const sender = from(caller, yield* linkerOf("program.link", caller));
          const operation = { _tag: "link", process } as const;
          const { position } = yield* save(ledger, fresh(), operation, sender, caller.source);
          const pid = bound((yield* readFacts(ledger, process)).entries, process, position);
          return pid === undefined
            ? ({ _tag: "noproc" } as const)
            : ({ _tag: "linked", pid } as const);
        }).pipe(Effect.orDie),
      unlink: (pid, caller) =>
        Effect.gen(function* () {
          const sender = from(caller, yield* linkerOf("program.unlink", caller));
          yield* save(ledger, fresh(), { _tag: "unlink", pid }, sender);
        }).pipe(Effect.orDie),
      exit: (pid, signal, options) =>
        Effect.gen(function* () {
          const id = key("exit", options);
          const { caller } = options;
          const own = caller === undefined ? undefined : lookup(caller);
          const sender: Sender =
            caller === undefined
              ? { _tag: "app" }
              : {
                  _tag: "process",
                  name: caller.name,
                  pid: caller.pid,
                  ...(own === undefined ? {} : { id: own.id }),
                };
          if ((yield* first(ledger, id)) !== undefined) return;
          const target = (yield* registry).find((life) => life.pid === pid);
          if (!target) {
            // A no-op and a concurrent real exit must compete for the same receipt.
            yield* save(ledger, id, { _tag: "noproc", pid }, sender, caller?.source);
            return;
          }
          yield* save(
            ledger,
            id,
            {
              _tag: "exit",
              process: target.process,
              pid,
              signal,
              ...(target.id === undefined ? {} : { id: target.id }),
            },
            sender,
            caller?.source,
          );
        }).pipe(Effect.orDie),
    };
  },
});
