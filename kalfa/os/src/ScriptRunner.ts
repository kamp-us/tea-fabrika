import { type checkScript, type inspectScript, type Traced } from "@kalfa/fabsh";
import { child, EntryId, EntryName } from "@kalfa/ledger";
import { Process, Program, State, Tool } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Clock, DateTime, Duration, Effect, Option, Result, Schema } from "effect";

import {
  BindingExpired,
  BindingRecheck,
  BindingWait,
  KnownPrograms,
  Borrowed,
  childName,
  type Declarations,
  resolve,
  type Shape,
  sliceFor,
} from "./Bindings.ts";
import { ScriptAction, ScriptHost } from "./Send.ts";
import type { Tree } from "./Tree.ts";
import { ProgramVersion } from "./version.ts";

type Id = typeof Process.Id.Type;
const To = ProcessLedger.Addressed.fields.to;
type To = typeof To.Type;
type Inspected = Result.Result.Success<ReturnType<typeof inspectScript>>;
type Checked = Result.Result.Success<ReturnType<typeof checkScript>>;
type View = Option.Option.Value<Effect.Success<ReturnType<typeof ProcessLedger.publications>>>;
type Occurrence = View["events"][number];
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
  borrowed: Schema.Array(Borrowed),
});
const Saved = Schema.Struct({
  children: Schema.Array(To),
  activation: Program.Metadata,
  progress: Schema.Array(
    Schema.Struct({
      source: Process.Id,
      revision: Schema.Natural,
      index: Schema.Natural,
      position: Schema.Natural,
    }),
  ),
  actions: Schema.Array(ScriptAction),
  answer: Schema.optionalKey(ProcessLedger.Event),
});
type Saved = typeof Saved.Type;
const Current = State.make("script", { schema: Schema.NullOr(Saved), defaultValue: () => null });
/** A job's wait for a replaced provider. The deadline is the job's, written once and never moved. */
const Waiting = Schema.Struct({
  deadline: Schema.optionalKey(Schema.Int),
  waiting: Schema.Boolean,
  /** Who the wait acts for: the sender of the message that started it, checked again on every recheck. */
  asker: Schema.optionalKey(Program.Metadata),
  held: Schema.Array(ScriptAction),
});
type Waiting = typeof Waiting.Type;
const Wait = State.make("binding-wait", {
  schema: Schema.NullOr(Waiting),
  defaultValue: () => null,
});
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
const wake = { _tag: "@wake" } as const;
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
const local = (prefix: string, turn: Program.DeliveryId) =>
  Program.DeliveryId.make(child(EntryName.make(prefix), EntryId.make(turn)));

const committed = Effect.gen(function* () {
  const actions = (yield* Current)?.actions ?? [];
  if (!actions.length) return;
  const id = yield* ProcessLedger.Recipient;
  if (!id) return yield* Effect.die(new Error("unregistered flow"));
  const host = yield* ScriptHost;
  for (const action of actions) yield* host.dispatch(id, action);
});

type Verdict = "ready" | "waiting" | "refused";

/** Resolve every role this launch's uses leave to its caller. A replacement that serves them is ready. */
export const check = Effect.fnUntraced(function* (
  launch: typeof Launch.Type,
  uses: ReadonlyArray<Traced>,
  metadata: Program.Metadata,
  owner: Id | undefined,
  declarations: Declarations,
) {
  const host = yield* ScriptHost;
  const service = yield* Process;
  const open = uses.filter((u) => u.choice._tag === "outstanding");
  const resolved = yield* host.ledger
    .transaction((tx) =>
      open.flatMap((use) => {
        const entry = launch.borrowed.find((b) => b.role === use.role);
        // A role with no entry is only a step's operation, which its own calls refuse.
        if (!entry && "need" in use) return [];
        return [resolve(tx, entry, use, owner, declarations)];
      }),
    )
    .pipe(Effect.orDie);
  let verdict: Verdict = "ready";
  for (const answer of resolved) {
    if (answer._tag === "refused") return "refused" as Verdict;
    if (answer._tag === "waiting") {
      verdict = "waiting";
      continue;
    }
    if (!(yield* host.verify(metadata, answer.to.room))) return "refused" as Verdict;
    const current = yield* service.whereis(answer.to.name);
    if (!Option.exists(current, (r) => r.id === answer.to.id && r.place === answer.to.computer))
      verdict = "waiting";
  }
  return verdict;
});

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
    const { args, bindings } = checked.steps[slot]!;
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
  if (Option.isNone(started)) return yield* Process.finish;
  const children = started.value.map((c) => ({ ...c, room: launch.room, computer: host.place }));
  const delivery = yield* Program.Step;
  const actions = children.flatMap((to, index) =>
    steps[index]!.nested
      ? [{ to, metadata, message: wake, local: local("start-" + index, delivery.id) }]
      : [],
  );
  const state: Saved = { children, activation: metadata, progress: [], actions };
  yield* Current.set(state);
  return state;
});

function shape(occurrence: Occurrence, route: Inspected["routes"][number]) {
  const { event } = occurrence;
  const value = ProcessLedger.Event.guards.ended(event)
    ? { reason: event.reason }
    : Schema.decodeUnknownSync(Schema.toCodecJson(route.schema), strict)(event.data);
  const fields = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))(value);
  return Object.fromEntries(
    [...route.mapping].flatMap(([key, source]) =>
      Object.hasOwn(fields, source) ? [[key, fields[source]]] : [],
    ),
  );
}

const hear = Effect.fnUntraced(function* (
  id: Id,
  state: Saved,
  contract: Inspected,
  steps: readonly Child[],
) {
  const host = yield* ScriptHost;
  const reads = yield* host.ledger
    .transaction((tx) =>
      state.children.map(({ name, id: source }, i) => {
        const { version, program } = steps[i]!;
        return ProcessLedger.publications(tx, { name, id: source, owner: id, version, program });
      }),
    )
    .pipe(Effect.orDie);
  const events: Occurrence[] = [];
  for (const read of reads) {
    const result = yield* read;
    if (Option.isNone(result)) return;
    events.push(...result.value.events);
  }
  const actions: Saved["actions"][number][] = [];
  const progress = new Map(state.progress.map((p) => [p.source, p]));
  for (const current of events.sort((a, b) => a.position - b.position || a.index - b.index)) {
    const { source, event, turn, position, revision, index } = current;
    const prior = progress.get(source);
    if (
      prior &&
      (prior.position > position || (prior.position === position && prior.index >= index))
    )
      continue;
    const slot = state.children.findIndex((c) => c.id === source);
    // Stop at the first unverified turn. Earlier actions and their progress still commit together.
    if (
      !ProcessLedger.Event.guards.ended(event) &&
      !(yield* host.verify(current.metadata, state.children[slot]!.room))
    )
      break;
    progress.set(source, { source, revision, index, position });
    const metadata = ProcessLedger.Event.guards.ended(event) ? state.activation : current.metadata;
    const name = ProcessLedger.Event.guards.ended(event) ? "ended" : event.name;
    const matches = contract.routes.filter((r) => r.source === slot && r.event === name);
    const next = { ...state, progress: [...progress.values()], actions };
    if (!matches.length && ProcessLedger.Event.guards.ended(event)) {
      yield* Current.set({ ...next, answer: event });
      return yield* ProcessLedger.propagate(event.reason);
    }
    let answer: typeof ProcessLedger.Event.cases.ending.Type | undefined;
    for (const [i, route] of matches.entries()) {
      const fields = shape(current, route);
      if (route.send) {
        const { input, schema, slot: target } = route.send;
        const data = yield* Schema.encodeUnknownEffect(
          Schema.toCodecJson(schema),
          strict,
        )(fields).pipe(Effect.orDie);
        actions.push({
          to: state.children[target]!,
          local: local("edge-" + source + "-" + index + "-" + i, turn),
          message: { _tag: input, data },
          metadata,
        });
      } else if ("event" in route.target) {
        const name = route.target.event.text;
        if (Object.hasOwn(contract.declaration.outputs, name)) {
          const data = yield* Schema.encodeUnknownEffect(
            Schema.toCodecJson(contract.events[name]!),
            strict,
          )(fields).pipe(Effect.orDie);
          answer = { _tag: "ending", name, data };
        } else yield* ProcessLedger.republish(contract.declaration, name, fields, metadata);
      }
    }
    if (answer) {
      yield* Current.set({ ...next, answer });
      const data = yield* Schema.decodeUnknownEffect(
        Schema.toCodecJson(contract.events[answer.name]!),
      )(answer.data).pipe(Effect.orDie);
      return yield* ProcessLedger.republish(contract.declaration, answer.name, data, metadata);
    }
  }
  yield* Current.set({ ...state, actions, progress: [...progress.values()] });
});

const isLaunch = Schema.is(Launch);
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
    if (!holder || holder.id !== id || !isLaunch(holder.args)) break;
    root = { name: holder.process, id, room: holder.room ?? "", computer: holder.place };
    current = holder;
  }
  return root;
}

const isTimeout = Schema.is(Process.Timeout);

const DEADLINES = "os/binding-deadlines";
const readDeadline = Schema.decodeUnknownOption(Schema.Struct({ deadline: Schema.Int }));

/** The job's one recovery deadline, kept by its outermost runner's id. The first block writes it; a step run again reads the same. */
const jobDeadline = (ledger: ScriptHost["Service"]["ledger"], job: Id, proposed: number) =>
  ledger
    .transaction((tx) => {
      const key = EntryId.make(job);
      const saved = Option.flatMap(tx.get(DEADLINES, key), (entry) => readDeadline(entry.body));
      if (Option.isSome(saved)) return saved.value.deadline;
      Result.getOrThrow(
        tx.append(DEADLINES, key, { type: "deadline", body: { deadline: proposed } }),
      );
      return proposed;
    })
    .pipe(Effect.orDie);

export function runner(
  registration: string,
  contract: Inspected,
  steps: readonly Child[],
  validate: Validate,
  declarations: Declarations = () => undefined,
) {
  const shape = shapeOf(contract, steps);
  return Program.make(registration, { args: Launch }).pipe(
    Program.inputs(
      Schema.Union([Process.Timeout, checkedInput(contract)]),
      function* (message, { args }) {
        const id = yield* ProcessLedger.Recipient;
        const host = yield* ScriptHost;
        const { metadata: delivered, id: turn } = yield* Program.Step;
        const prior = yield* Wait;
        // A timeout is the runner's own timer. It acts for the sender whose message started the wait.
        const metadata = isTimeout(message) ? (prior?.asker ?? delivered) : delivered;
        if (!id || !(yield* host.verify(metadata, args.room))) return;
        const holder = yield* host.ledger
          .transaction((tx) => {
            const read = ProcessLedger.registration(tx, args.name, id);
            const start = Result.isSuccess(read) ? read.success.holder : undefined;
            return { read, root: start && rootOf(tx, start) };
          })
          .pipe(Effect.orDie);
        const start = Result.isSuccess(holder.read) ? holder.read.success.holder : undefined;
        if (start?.id !== id || start.room !== args.room) return yield* Process.finish;
        let state = yield* Current;
        const activating = !state;
        const validated = yield* Effect.result(validate(args, metadata));
        if (Result.isFailure(validated)) return yield* Process.finish;
        let wait: Waiting = prior ?? { waiting: false, held: [] };
        const now = () => clock({});
        const known = yield* KnownPrograms;
        const verdict = yield* check(
          args,
          contract.uses,
          metadata,
          start.parent?.id,
          (program, at) => declarations(program, at) ?? known(program, at),
        );
        if (verdict === "refused") return yield* Process.finish;
        const input = isTimeout(message) ? undefined : contract.inputs.get(String(message._tag));
        const action =
          state && input && !isTimeout(message)
            ? {
                to: state.children[input.slot]!,
                metadata,
                local: local("input-" + input.slot, turn),
                message: { _tag: input.input, data: message.data! },
              }
            : undefined;
        if (verdict === "waiting") {
          const first = !wait.waiting;
          wait = {
            ...wait,
            waiting: true,
            asker: wait.asker ?? metadata,
            held: action ? [...wait.held, action] : wait.held,
          };
          let at = wait.deadline;
          if (at === undefined) {
            // The first block anywhere in the job saves its one deadline. Every later block reads it.
            const proposed = (yield* now()) + Duration.toMillis(yield* BindingWait);
            at = yield* jobDeadline(host.ledger, holder.root?.id ?? id, proposed);
            wait = { ...wait, deadline: at };
            yield* Process.startTimer(DateTime.makeUnsafe(at));
          }
          if ((yield* now()) >= at) return yield* ProcessLedger.propagate(BindingExpired);
          if (first || isTimeout(message)) yield* Process.startTimer(yield* BindingRecheck);
          yield* Wait.set(wait);
          return;
        }
        let held: ReadonlyArray<typeof ScriptAction.Type> = [];
        if (wait.waiting) {
          if (wait.deadline === undefined || (yield* now()) >= wait.deadline)
            return yield* ProcessLedger.propagate(BindingExpired);
          held = action ? [...wait.held, action] : wait.held;
          yield* Wait.set({ ...wait, waiting: false, held: [] });
        } else if (prior || wait.deadline !== undefined) yield* Wait.set(wait);
        if (!state) {
          const selected = host.resolveChild ? steps.map(host.resolveChild) : steps;
          const initial = yield* activate(id, args, validated.success, selected, shape, metadata);
          if (!initial) return;
          state = initial;
          if (!input) {
            if (held.length) yield* Current.set({ ...state, actions: [...state.actions, ...held] });
            return;
          }
        }
        if (held.length) return yield* Current.set({ ...state, actions: held });
        if (!input || isTimeout(message)) return yield* hear(id, state, contract, steps);
        const next = action ?? {
          to: state.children[input.slot]!,
          metadata,
          local: local("input-" + input.slot, turn),
          message: { _tag: input.input, data: message.data! },
        };
        yield* Current.set({ ...state, actions: activating ? [...state.actions, next] : [next] });
      },
    ),
    Program.outputs(Schema.Json, function* () {
      const answer = (yield* Current)?.answer;
      return answer && ProcessLedger.Event.guards.ending(answer) ? answer.data : {};
    }),
    Program.flow(contract.declaration, committed),
  );
}
