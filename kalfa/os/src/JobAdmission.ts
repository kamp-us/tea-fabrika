import {
  type Ledger,
  type LedgerAdmission,
  type Transaction,
  type EntryId,
  type NewEntry,
} from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Equal, Layer, Option, Result, Schema } from "effect";

import { descendants, member } from "./Job.ts";
import { rows } from "./TreeLedger.ts";

type Reads = Pick<Transaction, "get" | "read" | "head">;
type Check = (tx: Reads) => boolean;

// Admission runs synchronously inside append. No proof is serialized into a signal
// or inherited by another fiber. Re-entering the verifier cannot reuse it.
type Permit = (entry: LedgerAdmission.Incoming, tx: Reads) => boolean;
type CheckAppend = (
  check: Permit,
  append: () => ReturnType<Transaction["append"]>,
) => ReturnType<Transaction["append"]>;
// A stamped wrapper preserves the provider's read function. The association
// contains no current proof, only the private installer for that provider.
const installations = new WeakMap<Ledger["Service"]["read"], CheckAppend>();
export function jobRules(prior: ProcessLedger.MayStop) {
  let active: ((entry: LedgerAdmission.Incoming, tx: Reads) => boolean) | undefined;
  const verifiedExit: ProcessLedger.MayStop = (entry, target, tx) =>
    entry.metadata.jobEnding === undefined
      ? prior(entry, target, tx)
      : active?.(entry, tx)
        ? Result.void
        : Result.fail("denied");

  const jobAdmission = Layer.succeed(
    JobAdmission,
    JobAdmission.of({
      admit: (entry, tx) => {
        if (
          entry.stream.startsWith("processes/") &&
          (entry.type === "started" || entry.type === "owed" || entry.type === "released")
        ) {
          // The writer handles ordinary facts. A stop or release also fences off the old registration.
          const history = rows(tx, entry.stream);
          if (Result.isFailure(history)) return Result.fail("denied");
          if (!history.success.some((e) => e.type === "stopping" || e.type === "released"))
            return Result.void;
          const name = Process.Name.make(entry.stream.slice("processes/".length));
          const read = ProcessLedger.registration(tx, name);
          if (Result.isFailure(read)) return Result.fail("denied");
          const { life, holder, claimed } = read.success;
          if (!holder) return Result.fail("denied");
          if (entry.type === "released") {
            if (life.stopping && descendants(tx, member(holder, claimed)).owned.length)
              return Result.fail("denied");
          } else if (life.stopping) return Result.fail("denied");
          else if (entry.type === "started") {
            const start = Schema.decodeUnknownOption(ProcessLedger.Started)(entry.body);
            if (!Option.exists(start, (s) => s.id === holder.id && s.process === name))
              return Result.fail("denied");
          } else {
            const owed = Schema.decodeUnknownOption(ProcessLedger.Owed)(entry.body);
            if (!Option.exists(owed, (o) => o.pid === life.started?.pid))
              return Result.fail("denied");
          }
        }
        if (
          entry.stream === "os/endings" ||
          (entry.stream.startsWith("processes/") && entry.type === "stopping")
        )
          return active?.(entry, tx) ? Result.void : Result.fail("denied");
        return Result.void;
      },
    }),
  );

  const install = (ledger: Ledger["Service"]) => {
    installations.set(ledger.read, (check, append) => {
      if (active) throw new Error("nested control verification");
      active = (item, draft) => {
        active = undefined;
        return check(item, draft);
      };
      const result = Result.try(append);
      active = undefined;
      return Result.getOrThrow(result);
    });
  };
  return { verifiedExit, jobAdmission, install };
}
export class JobAdmission extends Context.Service<JobAdmission, LedgerAdmission.LedgerAdmission>()(
  "@kalfa/os/JobAdmission",
) {}
export function appendChecked(
  ledger: Ledger["Service"],
  tx: Transaction,
  stream: string,
  id: EntryId,
  entry: NewEntry,
  identity: unknown,
  verify: Check,
) {
  const append = installations.get(ledger.read);
  if (!append) throw new Error("missing control installation");
  return Result.getOrThrow(
    append(
      (item, draft) => {
        return (
          item.id === id &&
          item.stream === stream &&
          item.type === entry.type &&
          Equal.equals(item.body, entry.body) &&
          Equal.equals(item.metadata.identity, identity) &&
          Equal.equals(item.metadata.writer, { _tag: "runner" }) &&
          Equal.equals(item.metadata, {
            ...entry.metadata,
            identity,
            writer: { _tag: "runner" },
            ...(item.metadata.build ? { build: item.metadata.build } : {}),
          }) &&
          verify(draft)
        );
      },
      () => tx.append(stream, id, entry),
    ),
  );
}
