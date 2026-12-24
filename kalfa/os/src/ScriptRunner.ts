import "#source-snapshot";
import {
  type checkGiven,
  type OperationUse,
  rolesNeeded,
  tooRare,
  type Traced,
} from "@kalfa/fabsh";
import * as Identity from "@kalfa/identity/ledger";
import { TreeRefused } from "@kalfa/kernel";
import {
  EntryId,
  type Ledger,
  type Failure,
  type Refusal,
  type Position,
  type Transaction,
  StorageFailed,
  Unreachable,
} from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process, Program, State, Tool } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import {
  Clock,
  Context,
  DateTime,
  Duration,
  Effect,
  Option,
  Predicate,
  Result,
  Schema,
  type Scope,
} from "effect";

import {
  AgeRefused,
  BindingExpired,
  BindingRecheck,
  BindingLost,
  BindingRefused,
  BindingWait,
  type Borrowed,
  BorrowedList,
  childName,
  chosen,
  DEADLINES,
  type Declarations,
  freshEnough,
  KnownPrograms,
  ownerOf,
  type RefusedCause,
  resolve,
  suits,
  type Resolved,
  type Shape,
  sliceFor,
} from "./Bindings.ts";
import {
  behind,
  byPerson,
  borrows,
  endsOf,
  heard,
  joined,
  listen,
  type Reading,
  rolesIn,
  scriptLines,
  slotsOf,
} from "./BorrowedLines.ts";
import { type Asked, DefaultRefused, type Pinned, readDefaults, unanswered } from "./Defaults.ts";
import {
  choose,
  type Door,
  Current,
  forward,
  local,
  oldestUnhandled,
  save,
  type Inspected,
  type Occurrence,
  type Saved,
  ScriptAction,
} from "./ScriptDecision.ts";
import type { Tree } from "./Tree.ts";
import { stream as tree } from "./TreeLedger.ts";
import { ProgramVersion } from "./version.ts";
import type { Wait as Watched } from "./Watcher.ts";

type Id = typeof Process.Id.Type;
type GuardedInput = Parameters<ReturnType<ProcessLedger.InstallationGuard["forJob"]>["input"]>[0];
const To = ProcessLedger.Addressed.fields.to;
type To = typeof To.Type;
type Job = Pick<To, "name" | "id">;
type Checked = Result.Result.Success<ReturnType<typeof checkGiven>> & {
  /** What each step was given, by its slots from this script down, called scripts included. A step that waits for a default is left out. */
  readonly values: ReadonlyMap<string, Readonly<Record<string, unknown>>>;
};
export { childName };
export const Selection = Schema.Struct({
  registration: Schema.NonEmptyString,
  version: ProgramVersion,
});
export const Owned = Schema.Struct({
  ...Selection.fields,
  path: Schema.Array(Schema.Natural),
  source: Schema.optionalKey(Schema.String),
  interpreter: Schema.optionalKey(Selection),
});
export const Choice = Schema.Struct({
  ...Selection.fields,
  source: Schema.String,
  interpreter: Selection,
  owned: Schema.Array(Owned),
});
/** A program a line names, as far as its room reads it. The rest belongs to the prompt. */
export const Selected = Schema.Struct({
  registration: Schema.String,
  room: Schema.String,
  choice: Schema.optionalKey(Choice),
});
export const Launch = Schema.Struct({
  ...Choice.fields,
  name: Process.Name,
  room: Schema.NonEmptyString,

  args: Schema.Json,
  selections: Schema.Array(
    Schema.Struct({
      registration: Schema.NonEmptyString,
      room: Schema.NonEmptyString,
      name: Schema.NonEmptyString,
      version: ProgramVersion,
      read: Schema.Json,
    }),
  ),
  borrowed: BorrowedList,
  /** The roles an explicit `with` chose. Earlier launches have it, so they still open. Every role is resolved the same way now. */
  chosen: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
});
/** A runner's wait for a provider to come back, and what is left of an earlier one. */
const Waiting = Schema.Struct({
  waiting: Schema.Boolean,
  /** The job's one deadline, written once and never moved, and this runner's timer for it. */
  deadline: Schema.Int,
  /** The provider never left: this host has not opened it again yet. The deadline is this wait's own then, not the job's. */
  opening: Schema.optionalKey(Schema.Literal(true)),
  ends: Process.Ref,
  /** The timer of the next check. None once no check is left before the deadline. */
  recheck: Schema.optionalKey(Process.Ref),
  /** When the next regular check comes, while `recheck` is the timer of the last look, which comes first. */
  regular: Schema.optionalKey(Schema.Int),
  /** Who the wait acts for: the sender of the message that started it, checked again on every recheck. */
  asker: Program.Metadata,
  /** The inputs that arrived while the job waited, in order, each with its own delivery and sender. */
  held: Schema.Array(
    Schema.Struct({
      input: Schema.NonEmptyString,
      data: Schema.Json,
      turn: Program.DeliveryId,
      metadata: Program.Metadata,
    }),
  ),
});
type Waiting = typeof Waiting.Type;
const Wait = State.make("binding-wait", {
  schema: Schema.NullOr(Waiting),
  defaultValue: () => null,
});
/** How a job of a start line begins: its own timer, saved with its start, and the project's stamp that the timer acts under. */
const Begin = State.make("begin", {
  schema: Schema.NullOr(Schema.Struct({ timer: Process.Ref, metadata: Program.Metadata })),
  defaultValue: () => null,
});
/** How long before its deadline a wait looks for its provider once more, beside its regular checks. */
const LAST_LOOK = Duration.toMillis("100 millis");
/**
 * A wait's next check, if one is left before the deadline: the regular one, a recheck from now, or the last look if that comes
 * first. The last look takes no regular check away: `regular` keeps when that one is due, for the check after the look.
 */
export const nextCheck = Effect.fnUntraced(function* (
  now: number,
  deadline: number,
  kept?: number,
) {
  const regular = kept ?? now + Duration.toMillis(yield* BindingRecheck);
  const last = deadline - LAST_LOOK;
  const look = kept === undefined && now < last && last < regular;
  const at = look ? last : regular;
  if (at >= deadline) return undefined;
  return { at, ...(look && regular < deadline && { regular }) };
});
/** Set the timer of a runner's next check, if one is left. */
const nextRecheck = Effect.fnUntraced(function* (now: number, deadline: number, kept?: number) {
  const next = yield* nextCheck(now, deadline, kept);
  if (!next) return {};
  const { at, ...regular } = next;
  return { recheck: yield* Process.startTimer(DateTime.makeUnsafe(at)), ...regular };
});
const saved = Schema.decodeUnknownOption(Waiting);
/** Whether the wait a runner has saved now is over at `now`, and this is its own deadline timer: not an earlier wait's, not a recheck. */
export const endsWait = ({ ref, states }: NonNullable<GuardedInput["due"]>, now: number) =>
  Option.exists(
    saved(states[Wait.name]),
    (wait) => wait.waiting && ref === wait.ends && now >= wait.deadline,
  );
/** The time a step decides by, kept on the journal so a step run again decides the same. */
const clock = Tool.make("binding-clock", {
  parameters: Schema.Struct({}),
  success: Schema.Int,
  execute: () => Clock.currentTimeMillis,
});
type Validate = (
  launch: typeof Launch.Type,
  metadata: Program.Metadata,
) => Effect.Effect<Checked, unknown, Tree | ScriptHost | Process>;
export interface Child {
  readonly validate?: Validate;
  readonly program: Program.Any;
  readonly version: ProgramVersion;
  readonly choice?: typeof Choice.Type;
  readonly registration: string;
  readonly declaration: Program.Declaration;
  /** What the program is given, for whoever reads what it shows. */
  readonly given?: () => Context.Context<never>;
  /** A nested script's uses, so its caller can give it only the roles it leaves outstanding. */
  readonly uses?: ReadonlyArray<Traced>;
  readonly nested?: (
    name: typeof Process.Name.Type,
    room: string,
    args: unknown,
    borrowed: readonly Borrowed[],
    chosen?: readonly string[],
    judged?: boolean,
  ) => Result.Result<{ args: typeof Launch.Type }, unknown>;
}

/** A script's uses and its steps' names and versions, as a nested call and a provider call read them. */
export const shapeOf = (contract: Inspected, steps: readonly Child[]): Shape => ({
  uses: contract.uses,
  steps: contract.slots.map((slot, i) => ({
    ...(slot.start.alias === undefined ? {} : { alias: slot.start.alias.text }),
    version: steps[i]!.version,
  })),
});
export class ScriptHost extends Context.Service<
  ScriptHost,
  Door & {
    readonly ledger: Ledger["Service"];
    readonly place: typeof Process.Place.Type;
    readonly resolveChild?: (child: Child) => Child;
    /** What this host knows of a saved process, also of one a script did not start. */
    readonly reading: Reading;
    /**
     * Whether whoever is behind this may use the room, as this transaction reads it. With only the project behind it, that is the job's own
     * right: the project's rows give its program its own room and the rooms of what it was lent.
     */
    readonly permits: (tx: Transaction, input: Program.Metadata, room: string, job: Job) => boolean;
    /** The same, in a transaction of its own. */
    readonly verify: (
      input: Program.Metadata,
      room: string,
      job: Job,
    ) => Effect.Effect<boolean, Failure | Refusal>;
    /** The project's stamp, when a line of the start file started this job. Nobody sends such a job its start message. */
    readonly line: (job: Job) => Effect.Effect<Program.Metadata | undefined, Failure | Refusal>;
    readonly wasSetAside: (tx: Transaction, job: Job, id: Program.DeliveryId) => boolean;
    /**
     * Watch the sources of a job that waits, in place of its last watch, or with no `wait` stop. The news comes as a start message, sent as the
     * person behind `metadata`.
     */
    readonly watch: (
      job: To,
      metadata: Program.Metadata,
      wait?: Omit<Watched, "tell">,
    ) => Effect.Effect<void, never, Scope.Scope>;
    /** This job has ended, and so does its watch. */
    readonly unwatch: (id: Id) => Effect.Effect<void>;
    /** `lender` is the script's own name, for a send to a process that it did not start itself. */
    readonly dispatch: (
      issuer: typeof Process.Id.Type,
      action: typeof ScriptAction.Type,
      lender?: typeof Process.Name.Type,
    ) => Effect.Effect<void>;
  }
>()("@kalfa/os/ScriptHost") {}

export const wake = { _tag: "@wake" } as const;
/** The same for a program that declares its inputs by name. */
export const namedWake = { ...wake, data: {} } as const;
/**
 * What whoever starts a program sends it first, as the person behind the start: a script always gets it, a program only when it
 * declares the input. The send's id comes from the start's, so a start tried again sends nothing twice.
 */
export const startMessage = (script: boolean, { inputs }: Program.Declaration) =>
  script ? wake : Object.hasOwn(inputs, wake._tag) ? namedWake : undefined;
/** Whether the start message is all a program takes. With nobody behind its start, it could never do anything. */
export const onlyStarts = ({ inputs }: Program.Declaration) =>
  Object.keys(inputs).join() === wake._tag;
const strict = { onExcessProperty: "error" } as const;
const checkedInput = (contract: Inspected) =>
  Schema.JsonObject.check(
    Schema.makeFilter((message) => {
      if (message._tag === wake._tag) return Object.keys(message).length === 1;
      const forward = typeof message._tag === "string" && contract.inputs.get(message._tag);
      return (
        !!forward &&
        Object.keys(message).length === 2 &&
        Result.isSuccess(
          Schema.decodeUnknownResult(Schema.toCodecJson(forward.schema), strict)(message.data),
        )
      );
    }),
  );
/** Who answers a role's defaults: the process that holds the role, and the program and version this launch chose. */
type Answerer = Pick<Asked, "to" | "program" | "version">;
interface Served {
  readonly use: OperationUse;
  readonly shortest: Duration.Duration | undefined;
}
type Verdict =
  | {
      readonly _tag: "ready";
      readonly answerers: ReadonlyMap<string, Answerer>;
      /** Each step's need that a running process serves, and how often that process checks at most. */
      readonly served: ReadonlyArray<Served>;
    }
  /** `opening`: every provider that is not there is saved as living, and this host has not opened it yet. */
  | { readonly _tag: "waiting"; readonly opening: boolean }
  | {
      readonly _tag: "refused";
      readonly role: string;
      /** Why, or `access`: the sender may not use the provider's room. */
      readonly cause: RefusedCause | "access";
    };

/**
 * Resolve every role this launch's uses leave to its caller. The right to use a process that a line names, here or in a script it calls, comes
 * first, also when that one is away or over: without it the script does the same for all of them, and tells nothing of a room its person may
 * not use. A replacement that serves them is ready. Every program is the one the launch saved.
 */
const check = Effect.fnUntraced(function* (
  launch: typeof Launch.Type,
  uses: ReadonlyArray<Traced>,
  metadata: Program.Metadata,
  declarations: Declarations,
  lined: ReadonlyMap<string, unknown>,
  { ends }: Lent,
) {
  const host = yield* ScriptHost;
  const service = yield* Process;
  const id = yield* ProcessLedger.Recipient;
  if (!id) return yield* Effect.die(new Error("unregistered flow"));
  const job = { name: launch.name, id };
  for (const one of launch.borrowed) {
    // Another step of the enclosing script runs in the script's own room.
    const lent = one._tag === "process" && lined.has(one.role) ? one.to : undefined;
    if (lent && !(yield* host.verify(metadata, lent.room, job)))
      return { _tag: "refused", role: one.role, cause: "access" } satisfies Verdict;
  }
  const over = new Set(ends.filter(isOver).map(({ role }) => role));
  // A line stays on the process it was given. When that one is over, no other can stand in for it, so there is nothing to wait for.
  const open = uses.filter(
    (u) => u.choice._tag === "outstanding" && ("need" in u || !over.has(u.role)),
  );
  const asking = new Map<string, Omit<Answerer, "to">>();
  const answerers = new Map<string, Answerer>();
  const served: Served[] = [];
  const resolved = yield* host.ledger.transaction((tx) =>
    open.flatMap((use): (Resolved & { readonly role: string; readonly use?: OperationUse })[] => {
      const entry = launch.borrowed.find((b) => b.role === use.role);
      // A role with no entry is only a step's operation. Nobody chose it, so its calls go to the host's own service.
      if (!entry && "need" in use) return [];
      // No version of another program can come back for the job, so it ends and does not wait.
      if (!("need" in use) && !suits(tx, entry, open, declarations))
        return [{ _tag: "refused", role: use.role, cause: "program" }];
      const asked = chosen(tx, entry, use);
      const { program, version } = "need" in asked ? {} : asked.requirement;
      if ("defaults" in use && program !== undefined && version !== undefined)
        asking.set(use.role, { program, version: ProgramVersion.make(version) });
      return [
        {
          ...resolve(tx, entry, asked, ownerOf(entry), declarations),
          role: use.role,
          // A step of a script says nothing before it runs, so its own calls check it.
          ...("need" in use && entry?._tag === "process" && { use }),
        },
      ];
    }),
  );
  let ready = true;
  let opening = true;
  for (const answer of resolved) {
    if (answer._tag === "refused") return answer satisfies Verdict;
    if (answer._tag === "waiting") {
      ready = false;
      opening = false;
      continue;
    }
    if (!lined.has(answer.role) && !(yield* host.verify(metadata, answer.to.room, job)))
      return { _tag: "refused", role: answer.role, cause: "access" } satisfies Verdict;
    if (answer.use) served.push({ use: answer.use, shortest: answer.shortest });
    const from = asking.get(answer.role);
    if (from) answerers.set(answer.role, { ...from, to: answer.to });
    const current = yield* service.whereis(answer.to.name);
    if (Option.exists(current, (r) => r.id === answer.to.id && r.place === answer.to.computer))
      continue;
    ready = false;
    if (Option.isSome(current)) opening = false;
  }
  return (
    ready ? { _tag: "ready", answerers, served } : { _tag: "waiting", opening }
  ) satisfies Verdict;
});

type Services = (
  launch: typeof Launch.Type,
  metadata: Program.Metadata,
  started: boolean,
  lent: Lent,
) => Effect.Effect<Verdict, Failure | Refusal, ScriptHost | Process>;

/** How old an answer a step takes at most: fixed, or what its argument was given. None when it says nothing, or waits for a default. */
const ageOf = ({ need, path }: OperationUse, values: Checked["values"]) => {
  const { age } = need.contract;
  if (age?._tag !== "argument") return age?.value;
  const given = values.get(path.map(({ slot }) => slot).join("/"))?.[age.name];
  return Duration.isDuration(given) ? given : undefined;
};
/** Why the first step that asks for fresher answers than its running process gives cannot have them, or none. `settled` has the steps whose ages were already checked. */
const refusedAge = (
  served: ReadonlyArray<Served>,
  values: Checked["values"],
  settled: Checked["values"] | undefined,
) => {
  for (const { use, shortest } of served) {
    const age = ageOf(use, values);
    if (!age || freshEnough(age, shortest) || (settled && ageOf(use, settled))) continue;
    return tooRare(use, age, shortest);
  }
  return undefined;
};

/** This step's sender may not use the job any more. The step is dropped with its input and saves nothing; the job goes on. */
class InputRefused extends Schema.TaggedError<InputRefused>()("InputRefused", {}) {}
/** That sender, as this file finds it, or as the installed guard says it when it refuses one of the step's tools. */
export const lostAccess = (cause: unknown) =>
  Schema.is(InputRefused)(cause) || Predicate.isTagged(cause, "HandoffDenied");

const activate = Effect.fnUntraced(function* (
  id: Id,
  launch: typeof Launch.Type,
  checked: Checked,
  steps: readonly Child[],
  shape: Shape,
  metadata: Program.Metadata,
) {
  const host = yield* ScriptHost;
  const specs = [];
  for (const [slot, child] of steps.entries()) {
    const name = childName(id, slot);
    const step = checked.steps[slot];
    if (!step) return yield* Effect.die(new Error("a step waits for a default"));
    const { args, bindings } = step;
    const borrowed = sliceFor(child.uses ?? [], bindings, shape, id, launch.borrowed);
    const nested = child.nested
      ? yield* Effect.fromResult(child.nested(name, launch.room, args, borrowed, [], true)).pipe(
          Effect.orDie,
        )
      : undefined;
    const values = nested?.args ?? (Object.keys(child.declaration.args).length ? args : undefined);
    const base = { name, program: child.program, room: launch.room, version: child.version };
    const parameters: object = values === undefined ? {} : { args: values };
    specs.push({ ...base, ...parameters, ...(nested ? { role: "flow" as const } : {}) });
  }
  // A child's init may wait for its provider, and a host that opens must not wait for that.
  yield* ProcessLedger.parked;
  const started = yield* Process.startChildren(specs);
  if (Option.isNone(started)) {
    if (!(yield* host.verify(metadata, launch.room, { name: launch.name, id })))
      return yield* new InputRefused();
    return yield* Process.finish;
  }
  const children = started.value.map((c) => ({ ...c, room: launch.room, computer: host.place }));
  // The sender can lose access while the steps start. Then none of them may stay.
  if (!(yield* host.verify(metadata, launch.room, { name: launch.name, id })))
    return yield* new InputRefused();
  const delivery = yield* Program.Step;
  const actions = children.flatMap((to, index) => {
    const { nested, declaration } = steps[index]!;
    const message = startMessage(!!nested, declaration);
    return message ? [{ to, metadata, message, local: local("start-" + index, delivery.id) }] : [];
  });
  const counts = checked.routes.flatMap(({ limit, line, otherwise }) =>
    limit && !otherwise ? [{ line, remaining: limit.count }] : [],
  );
  return {
    children,
    activation: metadata,
    progress: [],
    questions: [],
    actions,
    counts,
    reviews: [],
  } satisfies Saved;
});

function continuing(prior: Saved): Saved {
  const { choice: _choice, waiting: _waiting, ...kept } = prior;
  return { ...kept, actions: [] };
}

type Lent = ReturnType<typeof endsOf> & {
  /** The lines of the script, read with this job's own processes. See `scriptLines`. */
  readonly lines: ReturnType<typeof scriptLines>;
};
/** The borrowed processes a job has lines on, as they are now. A job without such a line reads nothing for it. */
const lentTo = (
  { ledger, reading }: ScriptHost["Service"],
  job: Id,
  contract: Inspected,
  { borrowed }: typeof Launch.Type,
  started: boolean,
): Effect.Effect<Lent, Failure | Refusal> =>
  // A script checks the lines of those it calls before its first step starts. After that they read their own.
  rolesIn(contract.paths).length || (!started && borrows(contract.paths))
    ? ledger.transaction((tx) => ({
        ...endsOf(tx, reading, job, contract, borrowed),
        lines: scriptLines(tx, reading, contract, borrowed),
      }))
    : Effect.succeed({ since: 0, ends: [], lines: Result.succeed(contract) });
/** Those lines when a turn can go by them. */
const readable = ({ lines }: Lent) =>
  lines && Result.isSuccess(lines) ? lines.success : undefined;
/** Whether a borrowed process ended for good. */
const isOver = ({ standing }: Lent["ends"][number]) => standing === "gone" || standing === "lost";
const roleAt = ({ slots, paths }: Inspected, slot: number) =>
  paths.roles[slot - slots.length]!.alias.text;
/** The words of a borrowed process that a line of the script hears, under any of its roles. */
const heardFrom = (contract: Inspected, children: Saved["children"], { ends }: Lent, id: Id) => {
  const slots = slotsOf(contract, children, ends);
  const slot = slots.findIndex((to) => to?.id === id);
  const { routes } = joined(contract, slots);
  const words = routes.flatMap(({ source, event }) => (source === slot ? [event] : []));
  return { role: roleAt(contract, slot), words };
};
/** What the last word of a borrowed process means to the script: under which role it was, why it is over, and whether a line hears that word. */
const lastWord = (
  contract: Inspected,
  children: Saved["children"],
  lent: Lent,
  { source, event }: Pick<Occurrence, "source" | "event">,
) => {
  const { role, words } = heardFrom(contract, children, lent, source);
  const ended = ProcessLedger.Event.guards.ended(event);
  const name = ended ? "ended" : event.name;
  return { role, reason: ended ? event.reason._tag : name, heard: words.includes(name) };
};
/** Every word that can be a program's last. */
const lastWords = (program: Program.Any | undefined) => [
  "ended",
  ...Object.entries((program && Program.binding(program).declaration?.events) ?? {}).flatMap(
    ([name, schema]) => (Schema.resolveAnnotations(schema)?.final === true ? [name] : []),
  ),
];
/**
 * A borrowed process that this turn cannot go on without: what it said last cannot be read, or it was over before the script's first turn and
 * no line hears that. A script that has started first handles what the process still said.
 */
const missed = Effect.fnUntraced(function* (
  { ledger, reading }: ScriptHost["Service"],
  contract: Inspected,
  lent: Lent,
  started: boolean,
) {
  for (const end of lent.ends) {
    if (end.standing === "lost") return { role: end.role, reason: end.standing };
    if (end.standing !== "gone" || started) continue;
    const source = end.to.id;
    const { read } = yield* ledger.transaction((tx) => ({
      read: heard(tx, reading, end, lent.since),
    }));
    const said = Option.getOrUndefined(yield* read)?.at(-1)?.event;
    if (said && !ProcessLedger.Event.guards.event(said)) {
      const last = lastWord(contract, [], lent, { source, event: said });
      if (!last.heard) return last;
      continue;
    }
    // Its last word is not known yet: a person stopped it while its host still closes it. A line for any end may be the one that hears it.
    const { role, words } = heardFrom(contract, [], lent, source);
    if (!lastWords(end.program).some((word) => words.includes(word)))
      return { role, reason: "shutdown" };
  }
  return undefined;
});
/** End a script whose lines cannot run with the processes it was given, before any step starts. */
const refuseLines = Effect.fnUntraced(function* (cause: string, explanation: string) {
  yield* Effect.logWarning("Refused a borrowed service").pipe(
    Effect.annotateLogs({ cause, explanation }),
  );
  return yield* ProcessLedger.propagate(BindingRefused);
});
/** Where the lines of one event send it: the slots, or -1 for a line that is no send. */
const targets = ({ routes }: Inspected, slot: number, name: string) =>
  routes.flatMap(({ source, event, send }) =>
    source === slot && event === name ? [send?.slot ?? -1] : [],
  );
/** Whether an event of the script's own step goes to borrowed processes and nowhere else. */
const onlyLends = (contract: Inspected, slot: number, name: string) => {
  const all = targets(contract, slot, name);
  return all.length > 0 && all.every((at) => at >= contract.slots.length);
};
const overBy = Effect.fnUntraced(function* (role: string, reason: string) {
  yield* Effect.logWarning("A borrowed process ended").pipe(Effect.annotateLogs({ role, reason }));
  return yield* ProcessLedger.propagate(BindingLost);
});

/** What a job has to act on now: the oldest event it has not handled, else its next review, or what keeps it from knowing. Only reads. */
const search = Effect.fnUntraced(function* (
  host: ScriptHost["Service"],
  { name, id, room }: Omit<To, "computer">,
  state: Saved,
  contract: Inspected,
  steps: readonly Child[],
  { since, ends }: Lent,
) {
  const job = { name, id };
  const waiting = (source: Id, reason: NonNullable<Saved["waiting"]>["reason"]) =>
    ({ _tag: "waiting", source, reason }) as const;
  const [request, ...later] = state.reviews;
  let before: Position | undefined;
  if (request) {
    const snapshot = yield* host.ledger.transaction((tx) => ({
      read: ProcessLedger.readStepPosition(tx, name, id, request.step),
    }));
    const found = yield* snapshot.read;
    if (Option.isNone(found)) return waiting(id, "request");
    before = found.value;
  }
  // Two roles can be one process, whose events are read once.
  const lent = [...new Map(ends.map((end) => [end.to.id, end])).values()];
  const reads = yield* host.ledger.transaction((tx) => [
    ...state.children.map(({ name, id: source }, i) => {
      const step = steps[i]!;
      const { version, program, given } = host.resolveChild?.(step) ?? step;
      const from = {
        name,
        id: source,
        owner: id,
        version,
        program,
        ...(given && { given: given() }),
      };
      const read = ProcessLedger.publications(tx, from, before);
      return {
        source,
        read: Effect.map(
          read,
          Option.map(({ events }) => events),
        ),
      };
    }),
    ...lent.map((end) => ({
      source: end.to.id,
      read: heard(tx, host.reading, end, since, before),
    })),
  ]);
  const events: Occurrence[] = [];
  for (const { source, read } of reads) {
    const result = yield* read;
    if (Option.isNone(result)) return waiting(source, "unverified");
    events.push(...result.value);
  }
  const event = oldestUnhandled(events, state.progress);
  if (event) {
    const slot = slotsOf(contract, state.children, ends).findIndex((to) => to?.id === event.source);
    const over = ProcessLedger.Event.guards.ended(event.event);
    if (slot < state.children.length) {
      // Nobody could ever have it sent to another's process. A line to one of the script's own steps waits.
      if (!byPerson(event.metadata) && !over && onlyLends(contract, slot, event.event.name))
        return { _tag: "event", event, slot, metadata: "nobody" } as const;
      if (!over && !(yield* host.verify(event.metadata, state.children[slot]!.room, job)))
        return waiting(event.source, "access");
      const metadata = over ? state.activation : event.metadata;
      return { _tag: "event", event, slot, metadata } as const;
    }
    const metadata = behind(event, state);
    const may = yield* host.ledger.transaction((tx) => ({
      script: host.permits(tx, state.activation, room, job),
      all: !!metadata && host.permits(tx, metadata, room, job),
    }));
    // The script's own person may get access back. Somebody else's word does not hold the script for that.
    if (!may.script) return waiting(event.source, "access");
    const behindIt = !metadata ? "nobody" : may.all ? metadata : "denied";
    return { _tag: "event", event, slot, metadata: behindIt } as const;
  }
  if (request) return { _tag: "review", action: request.action, later } as const;
  return { _tag: "nothing" } as const;
});

const hear = Effect.fnUntraced(function* (
  job: Omit<To, "computer">,
  state: Saved,
  contract: Inspected,
  steps: readonly Child[],
  lent: Lent,
) {
  const found = yield* search(yield* ScriptHost, job, state, contract, steps, lent);
  switch (found._tag) {
    case "event": {
      const { event, slot, metadata } = found;
      const slots = slotsOf(contract, state.children, lent.ends);
      const lines = joined(contract, slots);
      const { event: said } = event;
      // The last word of a borrowed process. If no line takes it, the script has nobody left to work with.
      if (slot >= state.children.length && !ProcessLedger.Event.guards.event(said)) {
        const { role, reason, heard } = lastWord(contract, state.children, lent, event);
        if (!heard || typeof metadata === "string") return yield* overBy(role, reason);
      }
      if (typeof metadata === "string" && !ProcessLedger.Event.guards.ended(said)) {
        const role = [slot, ...targets(contract, slot, said.name)].find(
          (at) => at >= contract.slots.length,
        )!;
        yield* Effect.logWarning("A word was passed over").pipe(
          Effect.annotateLogs({
            role: roleAt(contract, role),
            event: said.name,
            reason: metadata,
          }),
        );
      }
      return yield* choose(job.id, state, lines, event, slot, slots, metadata);
    }
    case "review":
      return yield* save({ ...state, actions: [found.action], reviews: found.later }, "again");
    case "waiting": {
      const { source, reason } = found;
      return yield* save({ ...state, waiting: { source, reason } }, "idle");
    }
    case "nothing":
      return yield* save(state, "idle");
  }
});

export const launchOf = Schema.decodeUnknownOption(Launch);
/** The launch with every default its job took in place. */
const filled = (launch: typeof Launch.Type, defaults: readonly Pinned[]) =>
  defaults.length === 0
    ? launch
    : {
        ...launch,
        args: {
          ...(launch.args as Schema.JsonObject),
          ...Object.fromEntries(defaults.map(({ arg, answer }) => [arg, answer])),
        },
      };
type Starting = NonNullable<
  Result.Result.Success<ReturnType<typeof ProcessLedger.registration>>["holder"]
>;

/** The job's outermost runner, by start records: a parent is a runner while its args are a launch. None means this one. */
export function rootOf(tx: Parameters<typeof ProcessLedger.registration>[0], start: Starting) {
  let root: To | undefined;
  for (let current = start; current.parent?.id !== undefined;) {
    const { process, id } = current.parent;
    const read = ProcessLedger.registration(tx, Process.Name.make(process), id);
    const holder = Result.isSuccess(read) ? read.success.holder : undefined;
    if (!holder || holder.id !== id || Option.isNone(launchOf(holder.args))) break;
    root = { name: holder.process, id, room: holder.room ?? "", computer: holder.place };
    current = holder;
  }
  return root;
}

const readDeadline = Schema.decodeUnknownOption(Schema.Struct({ deadline: Schema.Int }));

/** The job's one recovery deadline, kept by its outermost runner's id. The first block writes it; a step run again reads the same. */
export const jobDeadline = (tx: Transaction, job: Id, proposed: number) => {
  const key = EntryId.make(job);
  const saved = Option.flatMap(tx.get(DEADLINES, key), (entry) => readDeadline(entry.body));
  if (Option.isSome(saved)) return saved.value.deadline;
  Result.getOrThrow(tx.append(DEADLINES, key, { type: "deadline", body: { deadline: proposed } }));
  return proposed;
};

/** Storage or the tree did not answer now. The same read can work later. */
const passing = (cause: unknown) =>
  Schema.is(Unreachable)(cause) ||
  Schema.is(StorageFailed)(cause) ||
  (Schema.is(TreeRefused)(cause) && cause.reason === "unavailable");
/** The sender may not read the tree now. Access can come back. */
const shut = (cause: unknown) =>
  Schema.is(TreeRefused)(cause) &&
  (cause.reason === "denied" || cause.reason === "unauthenticated");

/**
 * Send what the last turn chose, then watch for what the next one waits for. This runs after each saved turn and again when a host opens the job,
 * so nothing of the watch is saved.
 */
const committed = (
  contract: Inspected,
  steps: readonly Child[],
  validate: Validate,
  services: Services,
) =>
  Effect.fnUntraced(function* (launch: typeof Launch.Type) {
    const state = yield* Current;
    if (!state) return;
    const id = yield* ProcessLedger.Recipient;
    if (!id) return yield* Effect.die(new Error("unregistered flow"));
    const host = yield* ScriptHost;
    const { name, room } = launch;
    for (const action of state.actions) {
      const own = state.children.some((child) => child.id === action.to.id);
      yield* own ? host.dispatch(id, action) : host.dispatch(id, action, name);
    }
    if (state.answer) return yield* host.unwatch(id);
    const to = { name, id, room, computer: host.place };
    const { activation, timer } = state;
    // The wait for a service has checks of its own.
    const blocked = yield* Wait;
    if (blocked?.waiting) return yield* host.watch(to, activation);
    // The guard skips a timer whose sender lost access, and it never comes again. So a job is watched beside its timer too.
    const turn = state.turn ?? Program.DeliveryId.make("timer:" + (timer ?? id));
    const lentNow = lentTo(host, id, contract, launch, true);
    const { ends } = yield* lentNow.pipe(Effect.orDie);
    const streams = [
      ...[...state.children, ...ends.map(({ to }) => to)].flatMap((c) => [
        ProcessLedger.streamOf(c.name),
        "journal/" + c.name + "#" + c.id,
      ]),
      ...launch.borrowed.map((b) =>
        ProcessLedger.streamOf(b._tag === "process" ? b.to.name : b.name),
      ),
      tree,
      Identity.STREAM,
      Permissions.STREAM,
    ];
    // The checks of a turn, in its order. Only a turn can act on what they find.
    const taken = filled(launch, state.defaults ?? []);
    const look = Effect.gen(function* () {
      if (!(yield* host.verify(activation, room, to))) return { blocked: "access " + id };
      const valid = yield* Effect.result(validate(taken, activation));
      if (Result.isFailure(valid)) {
        if (passing(valid.failure)) return { blocked: "unavailable " + id };
        // `ended` is also what a host hears that another person opened. Only the job's own next turn may end it.
        const ended = Schema.is(TreeRefused)(valid.failure) && valid.failure.reason === "ended";
        if (ended || shut(valid.failure)) return { blocked: "access " + id };
        return { id: local("news-over", turn) };
      }
      const lent = yield* lentNow;
      const verdict = yield* services(taken, activation, true, lent);
      if (verdict._tag === "refused" && verdict.cause === "access")
        return { blocked: "access " + verdict.role };
      const lines = readable(lent);
      if (lines && (yield* missed(host, lines, lent, true)))
        return { id: local("news-over", turn) };
      if (!lines || verdict._tag !== "ready") return { id: local("news-service", turn) };
      // A turn that could not read left an input held back.
      if (blocked?.held.length) return { id: local("news-held", turn) };
      const found = yield* search(host, to, continuing(state), lines, steps, lent);
      if (found._tag === "nothing") return "nothing" as const;
      if (found._tag === "waiting") return { blocked: found.reason + " " + found.source };
      if (found._tag === "review") return { id: local("news-review", turn) };
      const { source, position, index } = found.event;
      return { id: local("news-" + source + "-" + position + "-" + index, turn) };
    });
    // A look runs beside the job's turns, so it takes along what they read.
    const context = yield* Effect.context<Tree | ScriptHost | Process>();
    yield* host.watch(to, activation, {
      streams: Effect.succeed(streams),
      look: Effect.provideContext(look, context),
    });
  });

export function runner(
  registration: string,
  contract: Inspected,
  steps: readonly Child[],
  validate: Validate,
) {
  const shape = shapeOf(contract, steps);
  /** Whether an answer from the ledger is one its argument takes. */
  const takes = (arg: string) => {
    const decode = Schema.decodeUnknownResult(
      Schema.toCodecJson(Schema.make<Schema.Codec<unknown>>(contract.fields.get(arg)!.ast)),
      strict,
    );
    return (answer: Schema.Json) => Result.isSuccess(decode(answer));
  };
  /** What the services this launch borrows are now. A job that has started took its defaults, so it needs no role only they use. */
  const services: Services = Effect.fnUntraced(function* (launch, metadata, started, lent) {
    const known = yield* KnownPrograms;
    return yield* check(
      launch,
      started ? contract.uses.filter((use) => !("once" in use)) : contract.uses,
      metadata,
      known,
      rolesNeeded(contract.paths),
      lent,
    );
  });
  const send = committed(contract, steps, validate, services);
  return Program.make(registration, { args: Launch }).pipe(
    // Nobody stands behind a start line, so nobody sends its script a start message. The script sets its own first timer, and the start saves
    // both at once. An init that ran and was not saved runs again, and only the last one's timer is ever saved.
    Program.init(function* ({ args }) {
      const id = yield* ProcessLedger.Recipient;
      const metadata = id && (yield* (yield* ScriptHost).line({ name: args.name, id }));
      if (metadata) yield* Begin.set({ timer: yield* Process.startTimer(0), metadata });
    }),
    Program.inputs(
      Schema.Union([Process.Timeout, checkedInput(contract)]),
      function* (message, { args }) {
        const id = yield* ProcessLedger.Recipient;
        const host = yield* ScriptHost;
        if (!id) return;
        const step = yield* Program.Step;
        const prior = yield* Current;
        const blocked = yield* Wait;
        const timer = Schema.is(Process.Timeout)(message);
        const own =
          timer && step.id === "timer:" + message.ref && Object.keys(step.metadata).length === 0;
        // A timer of the wait for a provider, which may fire before the script has its own state.
        const binding = own && (message.ref === blocked?.ends || message.ref === blocked?.recheck);
        const begin = own && !prior ? yield* Begin : null;
        const begins = !!begin && message.ref === begin.timer;
        if (timer && !binding && !begins && (!own || prior?.timer !== message.ref)) return;
        const paused = blocked?.waiting ? blocked : undefined;
        // The deadline ends a waiting job whatever its sender may read now and whatever storage answers. The wait's own timer reads
        // no clock: it comes only when the deadline is reached, and the installed guard admits that step, but no tool in it, for a sender
        // who lost access.
        if (paused && (message.ref === paused.ends || (yield* clock({})) >= paused.deadline))
          return yield* ProcessLedger.propagate(BindingExpired);
        const job = { name: args.name, id };
        const waking = timer || message._tag === wake._tag;
        let held = blocked?.held ?? [];
        let kept = false;
        /** The message this step answers: its own, or on the script's timer after a wait the oldest one held. */
        const turn = timer ? (paused ? undefined : held[0]?.turn) : step.id;
        /**
         * Go on waiting, with the inputs held so far. Only the recheck itself sets the next one: a timer
         * keeps the authority of the step that set it, and the wait acts for its first sender.
         */
        const stay = Effect.fnUntraced(function* (wait: Waiting) {
          const { recheck, regular, ...rest } = wait;
          const next =
            timer && message.ref === recheck
              ? yield* nextRecheck(yield* clock({}), wait.deadline, regular)
              : { ...(recheck && { recheck }), ...(regular !== undefined && { regular }) };
          yield* Wait.set({ ...rest, ...next, held });
        });
        /**
         * Put the message this step sets aside on record, if it is one: a timer has none. A script that has not started keeps no step that
         * this step, or its run before a crash, had started, so the next message starts the script from nothing.
         */
        const drop = Effect.fnUntraced(function* (turn: Program.DeliveryId | undefined) {
          if (turn !== undefined) yield* host.setAside(job, turn);
          if (prior) return;
          // A step may take its shutdown time to end, and a host that opens must not wait for that.
          yield* ProcessLedger.parked;
          yield* ProcessLedger.endChildren(steps.map((_, slot) => childName(id, slot)));
        });
        /** This step's sender may not go on. A wait goes on, a job loses this one input, started or not, or waits for the access, and nothing else. */
        const without = Effect.fnUntraced(function* () {
          yield* drop(turn);
          if (paused) return yield* stay(paused);
          // Only this input's sender lost access. The ones behind it go on.
          if (timer && prior && blocked && held.length) {
            yield* Wait.set({ ...blocked, held: held.slice(1) });
            return yield* save(continuing(prior), "again");
          }
          if (timer && prior)
            return yield* save(
              { ...continuing(prior), waiting: { source: id, reason: "access" } },
              "idle",
            );
        });
        /** Check the launch. None when this step is over: its sender may not read the sources now, or the launch is wrong. */
        const valid = Effect.fnUntraced(function* (
          launch: typeof Launch.Type,
          metadata: Program.Metadata,
        ) {
          const validated = yield* Effect.result(validate(launch, metadata));
          if (Result.isSuccess(validated)) return validated.success;
          const cause = validated.failure;
          if ((paused || (prior && waking)) && passing(cause)) return yield* Effect.fail(cause);
          if (shut(cause)) {
            held = blocked?.held ?? [];
            yield* without();
          } else yield* Process.finish;
          return undefined;
        });
        const run = Effect.gen(function* () {
          // A timer acts for the sender who started the wait, else for the oldest input held back, else for the script's starter.
          const metadata = timer
            ? (paused?.asker ?? held[0]?.metadata ?? prior?.activation ?? begin!.metadata)
            : step.metadata;
          if (!(yield* host.verify(metadata, args.room, { name: args.name, id })))
            return yield* without();
          const input = waking
            ? undefined
            : { input: String(message._tag), data: message.data!, turn: step.id, metadata };
          // Inputs keep their order: a new one waits behind the ones held before it.
          if (input && (paused || held.length)) {
            held = [...held, input];
            kept = true;
          }
          const holder = yield* host.ledger.transaction((tx) => {
            const read = ProcessLedger.registration(tx, args.name, id);
            const start = Result.isSuccess(read) ? read.success.holder : undefined;
            const aside = !!turn && host.wasSetAside(tx, job, turn);
            const first = ProcessLedger.registration(tx, childName(id, 0));
            const begun = Result.isSuccess(first) && first.success.holder !== undefined;
            return { start, root: start && rootOf(tx, start), aside, begun };
          });
          // A crash came between the record and the end of this step. The record stands.
          if (holder.aside) {
            held = blocked?.held ?? [];
            return yield* without();
          }
          const { start } = holder;
          if (start?.id !== id || start.room !== args.room) return yield* Process.finish;
          let launch = filled(args, prior?.defaults ?? []);
          let validated = yield* valid(launch, metadata);
          if (!validated) return;
          // Only a job that has not started asks. A started one has all it asked for.
          const missing = prior
            ? []
            : contract.defaults.filter(({ arg }) => !Object.hasOwn(launch.args as object, arg));
          /** Someone who sent something is told once what to do. A timer has nobody to tell. */
          const denied = Effect.fnUntraced(function* (arg: string | undefined) {
            if (arg !== undefined && !timer)
              yield* Effect.logWarning(unanswered(arg, "access", ""));
            held = blocked?.held ?? [];
            return yield* without();
          });
          const lent = yield* lentTo(host, id, contract, args, !!prior);
          const verdict = yield* services(launch, metadata, !!prior, lent);
          // Access can come back, and other senders may have it. This input is not kept, whether or not the job has started.
          if (verdict._tag === "refused" && verdict.cause === "access")
            return yield* denied(missing.find((asked) => asked.role === verdict.role)?.arg);
          if (lent.lines && Result.isFailure(lent.lines)) {
            const { code: cause, explanation } = lent.lines.failure;
            return yield* refuseLines(cause, explanation);
          }
          const lines = readable(lent);
          const lost = lent.ends.find(({ standing }) => standing === "lost");
          const gone = lines
            ? yield* missed(host, lines, lent, !!prior)
            : lost && { role: lost.role, reason: "lost" };
          if (gone) return yield* overBy(gone.role, gone.reason);
          if (verdict._tag === "refused") {
            const { role, cause } = verdict;
            yield* Effect.logWarning("Refused a borrowed service").pipe(
              Effect.annotateLogs({ role, cause }),
            );
            return yield* ProcessLedger.propagate(BindingRefused);
          }
          // Without the program behind one of its lines this host cannot read the line, and no other version stands in for it.
          if (!lines || verdict._tag === "waiting") {
            const opening = verdict._tag === "waiting" && verdict.opening;
            // A provider that was opening left after all: from this check on, the wait is the job's.
            const left = timer && paused?.opening && !opening && message.ref === paused.recheck;
            if (paused && !left) return yield* stay(paused);
            const now = yield* clock({});
            const proposed = now + Duration.toMillis(yield* BindingWait);
            // The first block anywhere in the job saves its one deadline. Every later block reads it.
            const deadline = opening
              ? proposed
              : blocked && !blocked.opening
                ? blocked.deadline
                : yield* host.ledger.transaction((tx) =>
                    jobDeadline(tx, holder.root?.id ?? id, proposed),
                  );
            if (now >= deadline) return yield* ProcessLedger.propagate(BindingExpired);
            // The last turn's actions are sent. Kept here, each step of the wait would send them again, for a sender who may have lost access.
            if (prior) yield* Current.set(continuing(prior));
            if (paused) yield* Process.cancelTimer(paused.ends);
            return yield* Wait.set({
              waiting: true,
              deadline,
              ...(opening ? { opening } : {}),
              // A timer keeps the authority of the step that set it, so each wait's sender gets its own.
              ends: yield* Process.startTimer(DateTime.makeUnsafe(deadline)),
              ...(yield* nextRecheck(now, deadline)),
              asker: metadata,
              held: input && !kept ? [input] : held,
            });
          }
          // A called script's caller checked every age it could know.
          const settled = holder.root && validated.values;
          let defaults: readonly Pinned[] = [];
          if (missing.length > 0) {
            const asked = missing.map(({ arg, role, operation }) => {
              const answerer = verdict.answerers.get(role);
              return answerer && { arg, role, operation, ...answerer, takes: takes(arg) };
            });
            const from = { name: args.name, id, room: args.room, computer: host.place };
            const read = yield* host.ledger.transaction((tx) =>
              readDefaults(tx, from, metadata, asked.filter(Predicate.isNotUndefined), (room) =>
                host.permits(tx, metadata, room, from),
              ),
            );
            if (Result.isFailure(read)) {
              const { arg, cause, program } = read.failure;
              if (cause === "access") return yield* denied(arg);
              yield* Effect.logWarning(unanswered(arg, cause, program));
              return yield* ProcessLedger.propagate(DefaultRefused);
            }
            defaults = read.success;
            launch = filled(args, defaults);
            // The steps that waited for a default are checked now, the ones of called scripts too, before any of them starts.
            validated = yield* valid(launch, metadata);
            if (!validated) return;
          }
          // Steps that have started keep their work, also when this job had not saved that: their own calls check the process.
          const tooOften =
            prior || holder.begun
              ? undefined
              : refusedAge(verdict.served, validated.values, settled);
          if (tooOften) {
            yield* Effect.logWarning(tooOften);
            return yield* ProcessLedger.propagate(AgeRefused);
          }
          if (blocked) yield* Wait.set({ ...blocked, waiting: false, held });
          let state: Saved;
          if (!prior) {
            // Whoever starts a script asks `wrongLines` or `loopBeside` first, so a person hears it at once. This asks once more, with what runs
            // now: another job may have started since, and a room checks nothing for somebody who may not use the process.
            const listening = borrows(contract.paths)
              ? yield* host.ledger.transaction((tx) =>
                  listen(tx, host.reading, start, holder.root, contract, args.borrowed),
                )
              : Result.void;
            if (Result.isFailure(listening)) {
              const { code: cause, explanation } = listening.failure;
              return yield* refuseLines(cause, explanation);
            }
            const selected = host.resolveChild ? steps.map(host.resolveChild) : steps;
            const begun = yield* activate(
              id,
              launch,
              { ...validated, routes: lines.routes },
              selected,
              shape,
              metadata,
            );
            if (!begun) return;
            const initial = { ...begun, ...(defaults.length > 0 && { defaults }) };
            if (waking && !held.length) return yield* save(initial, "idle");
            state = initial;
          } else state = continuing(prior);
          // One held input per answer, oldest first. The rest follow on the script's next turn.
          const [next, ...rest] = held;
          if (blocked && next) {
            // This step checked its own sender or the wait's, not the oldest input's. The script's own timer, set at once, acts for that one.
            if (paused || !timer) return yield* save(state, "again");
            yield* Wait.set({ ...blocked, waiting: false, held: rest });
            yield* forward(host, job, state, lines, next.input, next.data, next);
            // The script's own timer may have fired during the wait, so set it again.
            const after = yield* Current;
            if (after) yield* save(after, "again");
            return;
          }
          if (waking) return yield* hear({ ...job, room: args.room }, state, lines, steps, lent);
          return yield* forward(host, job, state, lines, String(message._tag), message.data!);
        });
        return yield* run.pipe(
          // Only a step that ended the wait clears its timers. A failed read keeps them, under the first sender's authority.
          Effect.andThen(
            Effect.gen(function* () {
              if (!paused || (yield* Wait)?.waiting) return;
              if (paused.recheck) yield* Process.cancelTimer(paused.recheck);
              yield* Process.cancelTimer(paused.ends);
            }),
          ),
          Effect.catchIf(
            (cause) => passing(cause) && (paused ? waking || kept : waking && !!prior),
            Effect.fnUntraced(function* (cause) {
              yield* Effect.logWarning("Waiting for script sources", cause);
              if (paused) return yield* stay(paused);
              yield* save(
                { ...continuing(prior!), waiting: { source: id, reason: "unavailable" } },
                "idle",
              );
            }),
          ),
          Effect.catch((cause) => {
            if (!lostAccess(cause)) return Effect.die(cause);
            return Effect.andThen(drop(timer ? undefined : step.id), Effect.fail(cause));
          }),
          ProcessLedger.hostWork,
        );
      },
    ),
    Program.outputs(Schema.Json, function* () {
      const answer = (yield* Current)?.answer;
      return answer && ProcessLedger.Event.guards.ending(answer) ? answer.data : {};
    }),
    Program.flow(contract.declaration, ({ args }: { readonly args: typeof Launch.Type }) =>
      send(args),
    ),
  );
}
