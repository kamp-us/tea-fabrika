import { Setting, SettingGroup } from "@kalfa/config";
import { actorOf, serves, type Step, type Traced } from "@kalfa/fabsh";
import type { Ledger, Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import {
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Result,
  Schema,
  SchemaTransformation,
} from "effect";

import { ProgramVersion } from "./version.ts";

type Id = typeof Process.Id.Type;
type Name = typeof Process.Name.Type;
const To = ProcessLedger.Addressed.fields.to;
type To = typeof To.Type;
type Reads = Pick<Transaction, "read">;

export const childName = (owner: Id, slot: number) =>
  Process.Name.make("flow/" + owner + "/" + slot);

const owned = /^flow\/(.+)\/\d+$/u;
/** The script that made an entry: the owner in a step's own name, however many scripts passed the entry on. */
export const ownerOf = (entry: Borrowed | undefined): Id | undefined => {
  const owner = entry?._tag === "sibling" ? owned.exec(entry.name)?.[1] : undefined;
  return owner === undefined ? undefined : Process.Id.make(owner);
};

/** One role a launch's caller supplied: a process by its saved id, or an owned step of the enclosing script. */
export const Borrowed = Schema.TaggedUnion({
  process: {
    role: Schema.NonEmptyString,
    to: To,
    /** The entry was saved without a role: its name is the role, and it is saved again without one. */
    unnamed: Schema.optionalKey(Schema.Literal(true)),
  },
  sibling: { role: Schema.NonEmptyString, name: Process.Name, version: ProgramVersion },
});
export type Borrowed = typeof Borrowed.Type;
type Lone = typeof Borrowed.cases.process.Type;
/** What a caller may hand a script's plan: an entry, or a process alone, whose name is its role when it says none. */
export type Lent = Borrowed | (To & { readonly role?: string });
export const lentAs = (lent: Lent): Borrowed => {
  if ("_tag" in lent) return lent;
  const { role = lent.name, ...to } = lent;
  return { _tag: "process", role, to };
};

/**
 * A launch's borrowed list. A process is saved flat, with its role if it has one, as launches saved it before a step of the enclosing script could
 * be an entry, so a job started then opens again: recovery takes only args that are saved again exactly as they were.
 */
export const BorrowedList = Schema.Array(
  Schema.Union([
    Schema.Struct({ ...To.fields, role: Schema.optionalKey(Schema.NonEmptyString) }).pipe(
      Schema.decodeTo(
        Schema.toType(Borrowed.cases.process),
        SchemaTransformation.transform({
          decode: ({ role, ...to }): Lone =>
            role === undefined
              ? { _tag: "process", role: to.name, to, unnamed: true }
              : { _tag: "process", role, to },
          // A slice may give the entry another role, which must then be saved.
          encode: ({ role, to, unnamed }: Lone): To & { role?: string } =>
            unnamed && role === to.name ? to : { ...to, role },
        }),
      ),
    ),
    Borrowed.cases.sibling,
  ]),
);

/** Why a role's provider is refused: none was given, its id never held its name, or it was started as another program. */
export type RefusedCause = "missing" | "unknown" | "program";

/** What a role's provider is now. `waiting` may still change; `refused` never will. */
export type Resolved =
  | { readonly _tag: "ready"; readonly to: To }
  | { readonly _tag: "waiting"; readonly role: string }
  | { readonly _tag: "refused"; readonly role: string; readonly cause: RefusedCause };

/** The declaration of a registered program at a version, for checking a replacement's offers. */
export type Declarations = (program: string, version: string) => Program.Declaration | undefined;

/**
 * Resolve a role's provider for one use. A saved process keeps its id while it holds the name. A replacement is used only
 * when it serves the use. A script's own `use @role` asks only that the saved process was started as the program chosen for
 * the role: the operations its steps need are uses of their own, and they decide whether a replacement serves. A sibling is
 * only the owner's own step with the selected version, never a project name. `owner` is the script that made the entry, as
 * `ownerOf` reads it, not the script that passed it on.
 */
export function resolve(
  tx: Reads,
  entry: Borrowed | undefined,
  use: Traced,
  owner: Id | undefined,
  declarations: Declarations,
): Resolved {
  const role = use.role;
  if (entry === undefined) return { _tag: "refused", role, cause: "missing" };
  const name = entry._tag === "process" ? entry.to.name : entry.name;
  const read = ProcessLedger.registration(
    tx,
    name,
    entry._tag === "process" ? entry.to.id : undefined,
  );
  if (Result.isFailure(read)) return { _tag: "refused", role, cause: "unknown" };
  const { holder, life, original } = read.success;
  // A saved id that never held the name was never a choice to wait for.
  if (entry._tag === "process" && original === undefined)
    return { _tag: "refused", role, cause: "unknown" };
  if (original && !("need" in use)) {
    const { program: registration, version = "" } = original;
    if (Result.isFailure(serves(use, { registration, version })))
      return { _tag: "refused", role, cause: "program" };
  }
  if (!holder || life.closing || life.fate._tag !== "live") return { _tag: "waiting", role };
  const to = {
    name,
    id: holder.id,
    room: holder.room ?? "",
    computer: holder.place,
  };
  if (entry._tag === "sibling")
    return holder.parent?.id === owner && holder.version === entry.version
      ? { _tag: "ready", to }
      : { _tag: "waiting", role };
  if (holder.room !== entry.to.room || holder.place !== entry.to.computer)
    return { _tag: "waiting", role };
  const current = holder.id === entry.to.id ? entry.to : to;
  if (!("need" in use)) return { _tag: "ready", to: current };
  const { version, program: registration } = holder;
  // Only a program started without a version stands on its start's own check: it has none to look up.
  if (version === undefined)
    return holder.id === entry.to.id ? { _tag: "ready", to: current } : { _tag: "waiting", role };
  // What a version serves must be known, the saved process's as much as a replacement's.
  return Result.isSuccess(
    serves(use, { declaration: declarations(registration, version), registration, version }),
  )
    ? { _tag: "ready", to: current }
    : { _tag: "waiting", role };
}

/**
 * A nested script's own `use @role` in terms of its caller's choice. The caller named the program, and its checker and
 * runner compared it, so the saved process stands for that choice, whatever the nested script's own project names for the role.
 */
export function chosen(tx: Reads, entry: Borrowed | undefined, use: Traced): Traced {
  if ("need" in use || entry?._tag !== "process") return use;
  const read = ProcessLedger.registration(tx, entry.to.name, entry.to.id);
  const original = Result.isSuccess(read) ? read.success.original : undefined;
  if (!original?.version) return use;
  const { program, version } = original;
  return { ...use, requirement: actorOf(use.requirement.role, { registration: program, version }) };
}

/** A nested script's view of its enclosing script: its uses, its steps' names and versions. */
export interface Shape {
  readonly uses: ReadonlyArray<Traced>;
  readonly steps: ReadonlyArray<{ readonly alias?: string; readonly version: string }>;
}

/**
 * The roles a nested call leaves to its caller, in this launch's terms. A role bound to an earlier step becomes that
 * sibling. A role renamed to this script's own role takes this launch's entry for it. An unbound role passes through.
 */
export function sliceFor(
  child: ReadonlyArray<Traced>,
  bindings: Step["bindings"],
  shape: Shape,
  owner: Id,
  borrowed: ReadonlyArray<Borrowed>,
): ReadonlyArray<Borrowed> {
  const roles = [
    ...new Set(child.filter((u) => u.choice._tag === "outstanding").map((u) => u.role)),
  ];
  return roles.flatMap((role): Borrowed[] => {
    const bound = bindings.find((b) => b.role === role)?.actor;
    const slot = bound === undefined ? -1 : shape.steps.findIndex((s) => s.alias === bound);
    if (slot >= 0)
      return [
        {
          _tag: "sibling",
          role,
          name: childName(owner, slot),
          version: ProgramVersion.make(shape.steps[slot]!.version),
        },
      ];
    const entry = borrowed.find((b) => b.role === (bound ?? role));
    return entry ? [{ ...entry, role }] : [];
  });
}

/** Registered programs' declarations by registration and version, so a runner can check a replacement it never selected. */
export const KnownPrograms = Context.Reference<Declarations>("@kalfa/os/KnownPrograms", {
  defaultValue: () => () => undefined,
});

const wait = Setting.make("scripts.binding-wait", Setting.DurationText).pipe(
  Setting.withDefault("15 minutes"),
  Setting.withDescription(
    "How long a script job waits for a borrowed service to come back before it ends.",
  ),
);
const duration = Schema.decodeSync(Schema.DurationFromString);
const group = SettingGroup.make("kalfa", wait);

/** How long a blocked job waits for a serving replacement: the `scripts.binding-wait` setting, whose default this is. */
export const BindingWait = Context.Reference<Duration.Duration>("@kalfa/os/BindingWait", {
  defaultValue: () => duration(Option.getOrThrow(wait.default)),
});

/** The `scripts.binding-wait` setting: its group, and the layer that gives its value to `BindingWait`. */
export const BindingSettings = {
  group,
  layer: Layer.effect(
    BindingWait,
    Effect.map(group, (values) => duration(values.bindingWait)),
  ),
};

/** How often a waiting runner checks its providers again. */
export const BindingRecheck = Context.Reference<Duration.Duration>("@kalfa/os/BindingRecheck", {
  defaultValue: () => Duration.seconds(5),
});

/** How a job ends when its borrowed service was not back by its recovery deadline. */
export const BindingExpired = { _tag: "defect", class: "BindingExpired" } as const;

/** How a job ends when a role it was started with can never be served. The log says which role and why. */
export const BindingRefused = { _tag: "defect", class: "BindingRefused" } as const;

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
        const name = yield* ProcessLedger.RecipientName;
        const step = yield* Effect.serviceOption(Program.Step);
        const metadata = Option.match(step, { onNone: () => ({}), onSome: (s) => s.metadata });
        const find = Effect.gen(function* () {
          const found =
            id &&
            name &&
            (yield* host.ledger.transaction((tx) =>
              providerFor(tx, plans, host.declarations, service.key)(Process.Name.make(name), id),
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
