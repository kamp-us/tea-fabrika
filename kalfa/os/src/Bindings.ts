import { Setting, SettingGroup } from "@kalfa/config";
import {
  actorOf,
  cannotAnswer,
  type OperationUse,
  type Provider,
  serves,
  type Step,
  type Traced,
  unserved,
} from "@kalfa/fabsh";
import type { Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import {
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Predicate,
  Result,
  Schema,
  SchemaTransformation,
} from "effect";

import { ProgramVersion } from "./version.ts";

type Id = typeof Process.Id.Type;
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
    /**
     * The last change of version the process had made when it was chosen, which says what version the choice saw. None: the
     * version it was started with, as in every launch saved before a process could change version.
     */
    change: Schema.optionalKey(Schema.NonEmptyString),
    /** The entry was saved without a role: its name is the role, and it is saved again without one. */
    unnamed: Schema.optionalKey(Schema.Literal(true)),
  },
  sibling: { role: Schema.NonEmptyString, name: Process.Name, version: ProgramVersion },
});
export type Borrowed = typeof Borrowed.Type;
const Lone = Borrowed.cases.process;
type Lone = typeof Lone.Type;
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
    Schema.Struct({
      ...To.fields,
      role: Schema.optionalKey(Schema.NonEmptyString),
      change: Lone.fields.change,
    }).pipe(
      Schema.decodeTo(
        Schema.toType(Lone),
        SchemaTransformation.transform({
          decode: ({ role, change, ...to }): Lone => ({
            _tag: "process",
            to,
            ...(role === undefined ? { role: to.name, unnamed: true } : { role }),
            ...(change !== undefined && { change }),
          }),
          // A slice may give the entry another role, which must then be saved.
          encode: ({ role, to, change, unnamed }: Lone) => ({
            ...to,
            ...(!(unnamed && role === to.name) && { role }),
            ...(change !== undefined && { change }),
          }),
        }),
      ),
    ),
    Borrowed.cases.sibling,
  ]),
);

type Registered = Result.Result.Success<ReturnType<typeof ProcessLedger.registration>>;
/**
 * Whether a process can still act under its registration. A `held` one has no live pid but holds its name: its restarts ran
 * out, or it is between two of them or still starting. It may come back, so nothing of it may be ended or thrown away. One that a person
 * stopped or killed never comes back, though its host may still be closing it.
 */
export const standingOf = ({ holder, life }: Pick<Registered, "holder" | "life">, id: Id) => {
  if (holder?.id !== id || life.closing || life.stopping) return "gone";
  return life.fate._tag === "live" && life.fate.id === id ? "live" : "held";
};
const changesOf = ({ selections }: Registered, id: Id) =>
  Array.from(selections.values(), ({ fact }) => fact).filter((fact) => fact.id === id);
/** The program and version a launch's choice of a process saw, and whether the process has changed version since. */
export const launched = (read: Registered, { to, change }: Lone) => {
  const changes = changesOf(read, to.id);
  const saved = changes.find((fact) => fact.change === change);
  if (!read.original || (change !== undefined && !saved)) return;
  const { program, version } = saved ?? read.original;
  return { program, version, moved: changes.at(-1)?.change !== change };
};

/** The version a script chose for the process behind a role. None when it was started without one. */
export const versionOf = (read: Registered, entry: Borrowed | undefined) =>
  entry?._tag === "process" ? launched(read, entry)?.version : entry?.version;

/** A process as the provider of a role, with the version it runs now. Call it in the transaction that saves the choice. */
export const lend = (tx: Reads, role: string, to: To): Lone => {
  const read = ProcessLedger.registration(tx, to.name, to.id);
  const change = Result.isSuccess(read) ? changesOf(read.success, to.id).at(-1)?.change : undefined;
  return { _tag: "process", role, to, ...(change !== undefined && { change }) };
};

/**
 * Why `@by` cannot take this role of a script, or none when it can. Any program may: it has to answer the arguments that ask the role, and
 * to serve what the steps need of it.
 */
export function cannotFill(
  script: { readonly uses: ReadonlyArray<Traced> },
  role: string,
  by: string,
  target: Provider,
): string | undefined {
  for (const use of script.uses) {
    if (use.role !== role) continue;
    if (!("need" in use)) {
      for (const asked of use.defaults ?? []) {
        const why = cannotAnswer(asked, by, target.declaration);
        if (why) return why;
      }
    } else if (use.choice._tag === "outstanding") {
      const served = serves(use, target);
      if (Result.isFailure(served)) return unserved(use, by, served.failure);
    }
  }
  return undefined;
}

/** Why a role's provider is refused: none was given, its id never held its name, or it was started as another program. */
export type RefusedCause = "missing" | "unknown" | "program";

/** What a role's provider is now. `waiting` may still change; `refused` never will. */
export type Resolved =
  | {
      readonly _tag: "ready";
      readonly to: To;
      /** For a need: how often the process that runs now checks at most, if it says. */
      readonly shortest?: Duration.Duration;
    }
  | { readonly _tag: "waiting"; readonly role: string }
  | { readonly _tag: "refused"; readonly role: string; readonly cause: RefusedCause };

/** A duration a process was started with, by the type its declaration gives that argument. None when it was given none, a failure when it cannot be read. */
const savedDuration = (
  declaration: Program.Declaration | undefined,
  argument: string,
  args: unknown,
): Result.Result<Duration.Duration | undefined, void> => {
  const type = declaration?.args[argument];
  if (type === undefined)
    return Predicate.hasProperty(args, argument) ? Result.failVoid : Result.succeed(undefined);
  const saved = Schema.decodeUnknownOption(Schema.toCodecJson(Schema.Struct({ [argument]: type })))(
    args ?? {},
  );
  if (Option.isNone(saved)) return Result.failVoid;
  const given = saved.value[argument];
  return given === undefined || Duration.isDuration(given)
    ? Result.succeed(given)
    : Result.failVoid;
};

/** How old an answer a step takes at most: fixed, or what it was started with. None when it asks for no age, a failure when its age cannot be read. */
export const savedAge = (
  { age }: Program.Operation,
  declaration: Program.Declaration | undefined,
  args: unknown,
) =>
  age?._tag === "argument"
    ? savedDuration(declaration, age.name, args)
    : Result.succeed(age?.value);

/**
 * How often a process checks at most for a need: the argument its declaration names for the operation, as it was started with. None when it names
 * no argument, was started without it, or it cannot be read. It reads only what it is given, so it also answers for a version that does not run yet.
 */
export function shortestInterval(
  { operation, version }: Program.Operation,
  declaration: Program.Declaration | undefined,
  args: unknown,
): Duration.Duration | undefined {
  const argument = declaration?.provides?.find(
    (offer) => offer.operation === operation && offer.version === version,
  )?.minimum?.argument;
  if (argument === undefined) return undefined;
  return Result.getOrUndefined(savedDuration(declaration, argument, args));
}

/** Whether a process that checks this often at most can give an answer no older than the age. One that does not say cannot promise it. */
export const freshEnough = (age: Duration.Duration, shortest: Duration.Duration | undefined) =>
  shortest !== undefined && Duration.isGreaterThanOrEqualTo(age, shortest);

/** A process that serves a need, with how often it checks at most. */
const serving = (
  to: To,
  { need }: OperationUse,
  declaration: Program.Declaration | undefined,
  args: unknown,
): Resolved => {
  const shortest = shortestInterval(need.contract, declaration, args);
  return { _tag: "ready", to, ...(shortest && { shortest }) };
};

/** The declaration of a registered program at a version, for checking a replacement's offers. */
export type Declarations = (program: string, version: string) => Program.Declaration | undefined;

/**
 * Resolve a role's provider for one use. A saved process keeps its id while it holds the name. A replacement is used only
 * when it serves the use. A script's own `use @role` asks only that the saved process was started as the program chosen for
 * the role: the operations its steps need are uses of their own, and they decide whether a replacement serves. A sibling is
 * only the owner's own step with the selected version, never a project name. `owner` is the script that made the entry, as
 * `ownerOf` reads it, not the script that passed it on. A saved process that changed version after it was
 * chosen is waited for until it runs that version again, also when the project now names the new one. A use that only asks for defaults does
 * not wait for that: the project answers for the chosen version.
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
  const { holder, life } = read.success;
  const choice = entry._tag === "process" ? launched(read.success, entry) : undefined;
  // A saved id that never held the name was never a choice to wait for.
  if (entry._tag === "process" && !choice) return { _tag: "refused", role, cause: "unknown" };
  if (choice && !("need" in use)) {
    const { program: registration, version = "", moved } = choice;
    const served = serves(use, { registration, version });
    // After a switch the project names the new version, which does not undo the launch's choice of the old one.
    if (Result.isFailure(served) && !(moved && served.failure === "version"))
      return { _tag: "refused", role, cause: "program" };
  }
  if (!holder || life.closing || life.stopping || life.fate._tag !== "live")
    return { _tag: "waiting", role };
  const to = {
    name,
    id: holder.id,
    room: holder.room ?? "",
    computer: holder.place,
  };
  if (entry._tag === "sibling") {
    if (holder.parent?.id !== owner || holder.version !== entry.version)
      return { _tag: "waiting", role };
    return "need" in use
      ? serving(to, use, declarations(holder.program, entry.version), holder.args)
      : { _tag: "ready", to };
  }
  if (holder.room !== entry.to.room || holder.place !== entry.to.computer)
    return { _tag: "waiting", role };
  const current = holder.id === entry.to.id ? entry.to : to;
  // The project answers a default for the version it accepted, whatever runs now. So a use that only asks needs no version back.
  if (!("need" in use))
    return current === entry.to && holder.version !== choice?.version && !("once" in use)
      ? { _tag: "waiting", role }
      : { _tag: "ready", to: current };
  const { version, program: registration } = holder;
  // Only a program started without a version stands on its start's own check: it has none to look up.
  if (version === undefined)
    return holder.id === entry.to.id ? { _tag: "ready", to: current } : { _tag: "waiting", role };
  // What a version serves must be known, the saved process's as much as a replacement's.
  const declaration = declarations(registration, version);
  if (Result.isFailure(serves(use, { declaration, registration, version })))
    return { _tag: "waiting", role };
  return serving(current, use, declaration, holder.args);
}

/**
 * A nested script's own `use @role` in terms of its caller's choice. The caller named the program, and its checker and
 * runner compared it, so the saved process stands for that choice, whatever the nested script's own project names for the role.
 */
export function chosen(tx: Reads, entry: Borrowed | undefined, use: Traced): Traced {
  if ("need" in use || entry?._tag !== "process") return use;
  const read = ProcessLedger.registration(tx, entry.to.name, entry.to.id);
  const choice = Result.isSuccess(read) ? launched(read.success, entry) : undefined;
  if (!choice) return use;
  // A process started without a version has none to compare: the caller's choice of it is enough.
  const { program: registration, version } = choice;
  return {
    ...use,
    requirement: actorOf(use.requirement.role, version ? { registration, version } : undefined),
  };
}

/** Whether the program a launch chose for a script's own role serves what the script needs from it. A version nobody knows may come back. */
export function suits(
  tx: Reads,
  entry: Borrowed | undefined,
  uses: ReadonlyArray<Traced>,
  declarations: Declarations,
): boolean {
  if (entry?._tag !== "process") return true;
  const read = ProcessLedger.registration(tx, entry.to.name, entry.to.id);
  const choice = Result.isSuccess(read) ? launched(read.success, entry) : undefined;
  if (choice?.version === undefined) return true;
  const { program: registration, version } = choice;
  const declaration = declarations(registration, version);
  return (
    !declaration ||
    uses.every(
      (use) =>
        use.role !== entry.role ||
        !("need" in use) ||
        Result.isSuccess(serves(use, { declaration, registration, version })),
    )
  );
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
const ask = Setting.make("scripts.ask-wait", Setting.DurationText).pipe(
  Setting.withDefault("1 minute"),
  Setting.withDescription(
    "How long a step asks a service that is not reachable again before it ends.",
  ),
);
const group = SettingGroup.make("kalfa", wait, ask);

/** How long a blocked job waits for a serving replacement: the `scripts.binding-wait` setting, whose default this is. */
export const BindingWait = Context.Reference<Duration.Duration>("@kalfa/os/BindingWait", {
  defaultValue: () => duration(Option.getOrThrow(wait.default)),
});

/** The `scripts.binding-wait` and `scripts.ask-wait` settings: their group, and the layer that gives them to `BindingWait` and `AskWait`. */
export const BindingSettings = {
  group,
  layer: Layer.effectContext(
    Effect.map(group, (values) =>
      Context.make(BindingWait, duration(values.bindingWait)).pipe(
        Context.add(Program.AskWait, duration(values.askWait)),
      ),
    ),
  ),
};

/** How often a waiting runner checks its providers again. */
export const BindingRecheck = Context.Reference<Duration.Duration>("@kalfa/os/BindingRecheck", {
  defaultValue: () => Duration.seconds(5),
});

/** Where each job's one recovery deadline is kept, by its outermost runner's id. Only the runner writes here. */
export const DEADLINES = "os/binding-deadlines";
/** Where each provider call is kept, in a stream of its own under this. Only the runner writes here. */
export const CALLS = "os/provider-calls/";

/** How a job ends when its borrowed service was not back by its recovery deadline. */
export const BindingExpired = { _tag: "defect", class: "BindingExpired" } as const;

/** How a job ends when the process a provider call was sent to has ended for good. A replacement never gets that call. */
export const BindingLost = { _tag: "defect", class: "BindingLost" } as const;

/** How a job ends when a step asks for fresher answers than the running process can give. The log says which step, and the shortest age it can ask. */
export const AgeRefused = { _tag: "defect", class: "AgeRefused" } as const;

/** How a job ends when a role it was started with can never be served. The log says which role and why. */
export const BindingRefused = { _tag: "defect", class: "BindingRefused" } as const;
