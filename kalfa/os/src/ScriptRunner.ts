import { type checkScript, type inspectScript } from "@kalfa/fabsh";
import { child, EntryId, EntryName } from "@kalfa/ledger";
import { Process, Program, State } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Option, Result, Schema } from "effect";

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
export const childName = (owner: Id, slot: number) =>
  Process.Name.make("flow/" + owner + "/" + slot);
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
  borrowed: Schema.Array(
    Schema.Struct({ ...To.fields, role: Schema.optionalKey(Schema.NonEmptyString) }),
  ),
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
  readonly nested?: (
    name: typeof Process.Name.Type,
    room: string,
    args: unknown,
    borrowed: readonly To[],
  ) => Result.Result<{ args: typeof Launch.Type }, unknown>;
}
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
  const state = yield* Current;
  if (!state?.actions.length) return;
  const id = yield* ProcessLedger.Recipient;
  if (!id) return yield* Effect.die(new Error("unregistered flow"));
  const host = yield* ScriptHost;
  for (const action of state.actions) yield* host.dispatch(id, action);
});

/** Check the whole selected tree before acquisition, and the local bindings again at activation. */
export const borrowedMatch = Effect.fnUntraced(function* (
  launch: typeof Launch.Type,
  checked: Checked,
  metadata: Program.Metadata,
) {
  const host = yield* ScriptHost;
  const service = yield* Process;
  for (const [name, actor] of checked.actors) {
    const target = launch.borrowed.find(
      (to) => (to.role ?? to.name) === name && to.room === actor.room,
    );
    if (!target) return false;
    const selected = yield* host.ledger
      .transaction((tx) => ProcessLedger.registration(tx, target.name, target.id))
      .pipe(Effect.orDie);
    if (
      Result.isFailure(selected) ||
      selected.success.original?.program !== actor.registration ||
      selected.success.original.version !== actor.version ||
      selected.success.original.room !== target.room ||
      selected.success.original.place !== target.computer ||
      selected.success.holder?.id !== target.id ||
      selected.success.life.closing
    )
      return false;
  }
  for (const to of launch.borrowed) {
    if (!(yield* host.verify(metadata, to.room))) return false;
    const current = yield* service.whereis(to.name);
    if (!Option.exists(current, (r) => r.id === to.id && r.place === to.computer)) return false;
  }
  return true;
});

const activate = Effect.fnUntraced(function* (
  id: Id,
  launch: typeof Launch.Type,
  checked: Checked,
  steps: readonly Child[],
  metadata: Program.Metadata,
) {
  const host = yield* ScriptHost;
  if (!(yield* borrowedMatch(launch, checked, metadata))) return yield* Process.finish;
  const specs = [];
  for (const [slot, child] of steps.entries()) {
    const name = childName(id, slot);
    const args = checked.steps[slot]!.args;
    const nested = child.nested
      ? yield* Effect.fromResult(child.nested(name, launch.room, args, launch.borrowed)).pipe(
          Effect.orDie,
        )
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

export function runner(
  registration: string,
  contract: Inspected,
  steps: readonly Child[],
  validate: Validate,
) {
  return Program.make(registration, { args: Launch }).pipe(
    Program.inputs(checkedInput(contract), function* (message, { args }) {
      const id = yield* ProcessLedger.Recipient;
      const host = yield* ScriptHost;
      const { metadata, id: turn } = yield* Program.Step;
      if (!id || !(yield* host.verify(metadata, args.room))) return;
      const holder = yield* host.ledger
        .transaction((tx) => ProcessLedger.registration(tx, args.name, id))
        .pipe(Effect.orDie);
      if (
        Result.isFailure(holder) ||
        holder.success.holder?.id !== id ||
        holder.success.holder.room !== args.room
      )
        return yield* Process.finish;
      let state = yield* Current;
      const activating = !state;
      const validated = yield* Effect.result(validate(args, metadata));
      if (Result.isFailure(validated)) return yield* Process.finish;
      if (!state) {
        const selected = host.resolveChild ? steps.map(host.resolveChild) : steps;
        const initial = yield* activate(id, args, validated.success, selected, metadata);
        if (!initial || message._tag === wake._tag) return;
        state = initial;
      }
      if (message._tag === wake._tag) return yield* hear(id, state, contract, steps);
      const input = contract.inputs.get(String(message._tag))!;
      const action = {
        to: state.children[input.slot]!,
        metadata,
        local: local("input-" + input.slot, turn),
        message: { _tag: input.input, data: message.data! },
      };
      yield* Current.set({ ...state, actions: activating ? [...state.actions, action] : [action] });
    }),
    Program.outputs(Schema.Json, function* () {
      const answer = (yield* Current)?.answer;
      return answer && ProcessLedger.Event.guards.ending(answer) ? answer.data : {};
    }),
    Program.flow(contract.declaration, committed),
  );
}
