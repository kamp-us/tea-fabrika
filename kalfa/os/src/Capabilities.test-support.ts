import type { Ledger, Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Option, Result, Schema } from "effect";

import {
  type Borrowed,
  BorrowedList,
  childName,
  type Declarations,
  ownerOf,
  resolve,
  type Resolved,
  type Shape,
} from "./Bindings.ts";
import { ProgramVersion } from "./version.ts";

// A fixture: how a step of a script reaches the service chosen for it. No real host makes this call yet (ticket 4043).

type Id = typeof Process.Id.Type;
type Name = typeof Process.Name.Type;
type To = typeof ProcessLedger.Addressed.fields.to.Type;
type Reads = Pick<Transaction, "read">;

/** What `capabilities` reads and calls. */
export interface CapabilityHost {
  readonly ledger: Pick<Ledger["Service"], "transaction">;
  readonly verify: (metadata: Program.Metadata, room: string) => Effect.Effect<boolean>;
  readonly supply: (
    provider: To,
    contract: Program.Operation,
  ) => Program.Provider<Program.Operation> | undefined;
  readonly declarations: Declarations;
}

/** Each script's uses and steps by its registration, and how to read its launch's borrowed list. */
export type Plans = ReadonlyMap<string, Shape>;

const Launched = Schema.Struct({
  registration: Schema.String,
  borrowed: BorrowedList,
});
const launched = Schema.decodeUnknownOption(Launched);
const slotOf = (name: string, owner: Id) => {
  const prefix = "flow/" + owner + "/";
  const rest = name.startsWith(prefix) ? name.slice(prefix.length) : "";
  return /^\d+$/u.test(rest) ? Number(rest) : undefined;
};

/** The provider a step of a script reaches for one of its needs, read on every call. */
const providerFor = (tx: Reads, plans: Plans, declarations: Declarations, key: string) => {
  return (name: Name, id: Id): { resolved: Resolved; contract: Program.Operation } | undefined => {
    const me = ProcessLedger.registration(tx, name, id);
    const parent = Result.isSuccess(me) ? me.success.holder?.parent : undefined;
    if (!Result.isSuccess(me) || me.success.holder?.id !== id || !parent?.id) return;
    const runner = ProcessLedger.registration(tx, Process.Name.make(parent.process), parent.id);
    const launch = Result.isSuccess(runner)
      ? Option.getOrUndefined(launched(runner.success.holder?.args))
      : undefined;
    const shape = launch && plans.get(launch.registration);
    const slot = slotOf(name, parent.id);
    if (!launch || !shape || slot === undefined) return;
    const use = shape.uses.find(
      (u) =>
        u.path.length === 1 &&
        u.path[0]!.slot === slot &&
        "need" in u &&
        u.need.service.key === key,
    );
    if (!use || !("need" in use)) return;
    const choice = use.choice;
    const step =
      choice._tag === "step" ? shape.steps.findIndex((s) => s.alias === choice.step) : -1;
    const entry: Borrowed | undefined =
      choice._tag === "step"
        ? step < 0
          ? undefined
          : {
              _tag: "sibling",
              role: use.role,
              name: childName(parent.id, step),
              version: ProgramVersion.make(shape.steps[step]!.version),
            }
        : launch.borrowed.find((b) => b.role === use.role);
    return {
      resolved: resolve(tx, entry, use, ownerOf(entry), declarations),
      contract: use.need.contract,
    };
  };
};

/**
 * The services the steps of scripts need. Each call reads its caller's start, its script's launch and the binding for that
 * path, resolves the provider, and checks the caller's current permission on the provider's room. The binding grants nothing.
 * While no provider is there, or the caller may not reach it, the call waits and looks again with `Program.retryWhile`, so a paused
 * job looks for none, and a sender who lost access ends the step.
 */
export function capabilities(host: CapabilityHost, plans: Plans) {
  let context = Context.empty();
  const keys = new Set<string>();
  for (const shape of plans.values())
    for (const use of shape.uses) {
      if (!("need" in use) || keys.has(use.need.service.key)) continue;
      const { service, contract } = use.need;
      keys.add(service.key);
      const call = Effect.fnUntraced(function* (input: unknown) {
        const id = yield* ProcessLedger.Recipient;
        const name = (yield* ProcessLedger.currentDelivery)?.name;
        const step = yield* Effect.serviceOption(Program.Step);
        const metadata = Option.match(step, { onNone: () => ({}), onSome: (s) => s.metadata });
        const find = Effect.gen(function* () {
          const found =
            id &&
            name &&
            (yield* host.ledger.transaction((tx) =>
              providerFor(tx, plans, host.declarations, service.key)(name, id),
            ));
          // Only a step of a script has a choice for its role, and its start never changes, so waiting would never find one.
          if (!found) return yield* Effect.die(new Error("no binding for role " + contract.role));
          if (found.resolved._tag !== "ready") return;
          const { to } = found.resolved;
          if (!(yield* host.verify(metadata, to.room))) return;
          const provider = host.supply(to, found.contract);
          return provider?.contract === found.contract ? provider : undefined;
        }).pipe(Effect.orDie);
        const provider = yield* Program.retryWhile(
          () => find,
          (none): none is undefined => none === undefined,
        );
        return yield* provider.call(input);
      });
      context = Context.add(context, service, { contract, call });
    }
  return context;
}
