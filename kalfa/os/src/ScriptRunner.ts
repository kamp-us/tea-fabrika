import "#source-snapshot";
import { type checkGiven, type OperationUse, tooRare, type Traced } from "@kalfa/fabsh";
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
} from "effect";

import {
  AgeRefused,
  BindingExpired,
  BindingRecheck,
  BindingRefused,
  BindingWait,
  type Borrowed,
  BorrowedList,
  childName,
  chosen,
  type Declarations,
  freshEnough,
  KnownPrograms,
  ownerOf,
  type RefusedCause,
  resolve,
  type Resolved,
  type Shape,
  sliceFor,
} from "./Bindings.ts";
import { type Asked, DefaultRefused, type Pinned, readDefaults, unanswered } from "./Defaults.ts";
import {
  choose,
  Current,
  forward,
  local,
  save,
  type Inspected,
  type Occurrence,
  type Saved,
  ScriptAction,
} from "./ScriptDecision.ts";
import type { Tree } from "./Tree.ts";
import { ProgramVersion } from "./version.ts";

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
  /** The roles whose program the start line's `with` chose, also when it is the project's. Their operations were checked at the start. */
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
/** How long before its deadline a wait looks for its provider once more, beside its regular checks. */
const LAST_LOOK = Duration.toMillis("100 millis");
/**
 * Set the wait's next check, if one is left before the deadline: the regular one, a recheck from now, or the last look if that comes
 * first. The last look takes no regular check away: `regular` keeps when that one is due, and after the look its timer is set.
 */
const nextRecheck = Effect.fnUntraced(function* (now: number, deadline: number, kept?: number) {
  const regular = kept ?? now + Duration.toMillis(yield* BindingRecheck);
  const last = deadline - LAST_LOOK;
  const look = kept === undefined && now < last && last < regular;
  const at = look ? last : regular;
  if (at >= deadline) return {};
  return {
    recheck: yield* Process.startTimer(DateTime.makeUnsafe(at)),
    ...(look && regular < deadline && { regular }),
  };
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
  /** A nested script's uses, so its caller can give it only the roles it leaves outstanding. */
  readonly uses?: ReadonlyArray<Traced>;
  readonly nested?: (
    name: typeof Process.Name.Type,
    room: string,
    args: unknown,
    borrowed: readonly Borrowed[],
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
  {
    readonly ledger: Ledger["Service"];
    readonly place: typeof Process.Place.Type;
    readonly resolveChild?: (child: Child) => Child;
    /** Whether whoever is behind this may use the room, as this transaction reads it. */
    readonly permits: (tx: Transaction, input: Program.Metadata, room: string) => boolean;
    /** The same, in a transaction of its own. */
    readonly verify: (
      input: Program.Metadata,
      room: string,
    ) => Effect.Effect<boolean, Failure | Refusal>;
    /** Put on record that a job set this message aside because its sender may not use it, and read that record. */
    readonly setAside: (job: Job, id: Program.DeliveryId) => Effect.Effect<void>;
    readonly wasSetAside: (tx: Transaction, job: Job, id: Program.DeliveryId) => boolean;
    readonly dispatch: (
      issuer: typeof Process.Id.Type,
      action: typeof ScriptAction.Type,
    ) => Effect.Effect<void>;
  }
>()("@kalfa/os/ScriptHost") {}

const wake = { _tag: "@wake" } as const;
/**
 * What whoever starts a program sends it first, as the person behind the start: a script always gets it, a program only when it
 * declares the input. The send's id comes from the start's, so a start tried again sends nothing twice.
 */
export const startMessage = (script: boolean, { inputs }: Program.Declaration) =>
  script ? wake : Object.hasOwn(inputs, wake._tag) ? { ...wake, data: {} } : undefined;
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
const committed = Effect.gen(function* () {
  const state = yield* Current;
  if (!state?.actions.length) return;
  const id = yield* ProcessLedger.Recipient;
  if (!id) return yield* Effect.die(new Error("unregistered flow"));
  const host = yield* ScriptHost;
  for (const action of state.actions) yield* host.dispatch(id, action);
});

/** Who answers a role's defaults: the process that holds the role, and the program and version its script was checked with. */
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

/** Resolve every role this launch's uses leave to its caller. A replacement that serves them is ready. A nested script's caller chose its programs. */
const check = Effect.fnUntraced(function* (
  launch: typeof Launch.Type,
  uses: ReadonlyArray<Traced>,
  metadata: Program.Metadata,
  declarations: Declarations,
  nested: boolean,
) {
  const host = yield* ScriptHost;
  const service = yield* Process;
  const open = uses.filter((u) => u.choice._tag === "outstanding");
  const asking = new Map<string, Omit<Answerer, "to">>();
  const answerers = new Map<string, Answerer>();
  const served: Served[] = [];
  const resolved = yield* host.ledger.transaction((tx) =>
    open.flatMap((use): (Resolved & { readonly role: string; readonly use?: OperationUse })[] => {
      const entry = launch.borrowed.find((b) => b.role === use.role);
      // A role with no entry is only a step's operation, which its own calls refuse.
      if (!entry && "need" in use) return [];
      const asked = nested || launch.chosen?.includes(use.role) ? chosen(tx, entry, use) : use;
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
    if (!(yield* host.verify(metadata, answer.to.room)))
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
const lostAccess = (cause: unknown) =>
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
      ? yield* Effect.fromResult(child.nested(name, launch.room, args, borrowed)).pipe(Effect.orDie)
      : undefined;
    const values = nested?.args ?? (Object.keys(child.declaration.args).length ? args : undefined);
    const base = { name, program: child.program, room: launch.room, version: child.version };
    const parameters: object = values === undefined ? {} : { args: values };
    specs.push({ ...base, ...parameters, ...(nested ? { role: "flow" as const } : {}) });
  }
  const started = yield* Process.startChildren(specs);
  if (Option.isNone(started)) {
    if (!(yield* host.verify(metadata, launch.room))) return yield* new InputRefused();
    return yield* Process.finish;
  }
  const children = started.value.map((c) => ({ ...c, room: launch.room, computer: host.place }));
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

const hear = Effect.fnUntraced(function* (
  id: Id,
  process: typeof Process.Name.Type,
  state: Saved,
  contract: Inspected,
  steps: readonly Child[],
) {
  const host = yield* ScriptHost;
  const wait = (source: Id, reason: NonNullable<Saved["waiting"]>["reason"]) =>
    save({ ...state, waiting: { source, reason } }, "idle");
  const [request, ...later] = state.reviews;
  let before: Position | undefined;
  if (request) {
    const snapshot = yield* host.ledger.transaction((tx) => ({
      read: ProcessLedger.readStepPosition(tx, process, id, request.step),
    }));
    const found = yield* snapshot.read;
    if (Option.isNone(found)) return yield* wait(id, "request");
    before = found.value;
  }
  const reads = yield* host.ledger.transaction((tx) =>
    state.children.map(({ name, id: source }, i) => {
      const { version, program } = steps[i]!;
      return ProcessLedger.publications(
        tx,
        { name, id: source, owner: id, version, program },
        before,
      );
    }),
  );
  let next: Occurrence | undefined;
  for (const [i, read] of reads.entries()) {
    const source = state.children[i]!.id;
    const result = yield* read;
    if (Option.isNone(result)) return yield* wait(source, "unverified");
    const prior = state.progress.find((p) => p.source === source);
    for (const current of result.value.events) {
      if (
        prior &&
        (prior.position > current.position ||
          (prior.position === current.position && prior.index >= current.index))
      )
        continue;
      if (
        !next ||
        current.position < next.position ||
        (current.position === next.position && current.index < next.index)
      )
        next = current;
    }
  }
  if (next) {
    const slot = state.children.findIndex((c) => c.id === next.source);
    if (
      !ProcessLedger.Event.guards.ended(next.event) &&
      !(yield* host.verify(next.metadata, state.children[slot]!.room))
    )
      return yield* wait(next.source, "access");
    return yield* choose(id, state, contract, next, slot);
  }
  if (request) return yield* save({ ...state, actions: [request.action], reviews: later }, "again");
  yield* save(state, "idle");
});

const launchOf = Schema.decodeUnknownOption(Launch);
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
function rootOf(tx: Parameters<typeof ProcessLedger.registration>[0], start: Starting) {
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

const DEADLINES = "os/binding-deadlines";
const readDeadline = Schema.decodeUnknownOption(Schema.Struct({ deadline: Schema.Int }));

/** The job's one recovery deadline, kept by its outermost runner's id. The first block writes it; a step run again reads the same. */
const jobDeadline = (ledger: Ledger["Service"], job: Id, proposed: number) =>
  ledger.transaction((tx) => {
    const key = EntryId.make(job);
    const saved = Option.flatMap(tx.get(DEADLINES, key), (entry) => readDeadline(entry.body));
    if (Option.isSome(saved)) return saved.value.deadline;
    Result.getOrThrow(
      tx.append(DEADLINES, key, { type: "deadline", body: { deadline: proposed } }),
    );
    return proposed;
  });

/** Storage or the tree did not answer now. The same read can work later. */
const passing = (cause: unknown) =>
  Schema.is(Unreachable)(cause) ||
  Schema.is(StorageFailed)(cause) ||
  (Schema.is(TreeRefused)(cause) && cause.reason === "unavailable");
/** The sender may not read the tree now. Access can come back. */
const shut = (cause: unknown) =>
  Schema.is(TreeRefused)(cause) &&
  (cause.reason === "denied" || cause.reason === "unauthenticated");

export function runner(
  registration: string,
  contract: Inspected,
  steps: readonly Child[],
  validate: Validate,
  declarations: Declarations = () => undefined,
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
  return Program.make(registration, { args: Launch }).pipe(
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
        if (timer && !binding && (!own || !prior || prior.timer !== message.ref)) return;
        const paused = blocked?.waiting ? blocked : undefined;
        // The deadline ends a waiting job whatever its sender may read now and whatever storage answers. The wait's own timer reads
        // no clock: it comes only when the deadline is reached, and the installed guard admits that step, but no tool in it, for a sender
        // who lost access.
        if (paused && (message.ref === paused.ends || (yield* clock({})) >= paused.deadline))
          return yield* ProcessLedger.propagate(BindingExpired);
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
          if (turn !== undefined) yield* host.setAside({ name: args.name, id }, turn);
          if (!prior) yield* ProcessLedger.endChildren(steps.map((_, slot) => childName(id, slot)));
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
            ? (paused?.asker ?? held[0]?.metadata ?? prior!.activation)
            : step.metadata;
          if (!(yield* host.verify(metadata, args.room))) return yield* without();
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
            const aside = !!turn && host.wasSetAside(tx, { name: args.name, id }, turn);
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
          const known = yield* KnownPrograms;
          const verdict = yield* check(
            launch,
            prior ? contract.uses.filter((use) => !("once" in use)) : contract.uses,
            metadata,
            (program, at) => declarations(program, at) ?? known(program, at),
            holder.root !== undefined,
          );
          if (verdict._tag === "refused") {
            const { role, cause } = verdict;
            // Access can come back, and other senders may have it. This input is not kept, whether or not the job has started.
            if (cause === "access")
              return yield* denied(missing.find((asked) => asked.role === role)?.arg);
            yield* Effect.logWarning("Refused a borrowed service").pipe(
              Effect.annotateLogs({ role, cause }),
            );
            return yield* ProcessLedger.propagate(BindingRefused);
          }
          if (verdict._tag === "waiting") {
            const { opening } = verdict;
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
                : yield* jobDeadline(host.ledger, holder.root?.id ?? id, proposed);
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
                host.permits(tx, metadata, room),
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
            const selected = host.resolveChild ? steps.map(host.resolveChild) : steps;
            const begun = yield* activate(id, launch, validated, selected, shape, metadata);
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
            yield* forward(id, state, contract, next.input, next.data, next);
            // The script's own timer may have fired during the wait, so set it again.
            const after = yield* Current;
            if (after) yield* save(after, "again");
            return;
          }
          if (waking) return yield* hear(id, args.name, state, contract, steps);
          return yield* forward(id, state, contract, String(message._tag), message.data!);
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
        );
      },
    ),
    Program.outputs(Schema.Json, function* () {
      const answer = (yield* Current)?.answer;
      return answer && ProcessLedger.Event.guards.ending(answer) ? answer.data : {};
    }),
    Program.flow(contract.declaration, committed),
  );
}
