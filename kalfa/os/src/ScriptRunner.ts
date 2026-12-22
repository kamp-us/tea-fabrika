import "#source-snapshot";
import { type checkScript } from "@kalfa/fabsh";
import { TreeRefused } from "@kalfa/kernel";
import {
  type Ledger,
  type Failure,
  type Refusal,
  type Position,
  StorageFailed,
  Unreachable,
} from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Option, Result, Schema } from "effect";

import {
  choose,
  Current,
  forward,
  local,
  save,
  type Inspected,
  type Occurrence,
  type Saved,
  type ScriptAction,
} from "./ScriptDecision.ts";
import type { Tree } from "./Tree.ts";
import { ProgramVersion } from "./version.ts";

type Id = typeof Process.Id.Type;
const To = ProcessLedger.Addressed.fields.to;
type To = typeof To.Type;
type Checked = Result.Result.Success<ReturnType<typeof checkScript>>;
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
export class ScriptHost extends Context.Service<
  ScriptHost,
  {
    readonly ledger: Ledger["Service"];
    readonly place: typeof Process.Place.Type;
    readonly resolveChild?: (child: Child) => Child;
    readonly verify: (
      input: Program.Metadata,
      room: string,
    ) => Effect.Effect<boolean, Failure | Refusal>;
    readonly dispatch: (
      issuer: typeof Process.Id.Type,
      action: typeof ScriptAction.Type,
    ) => Effect.Effect<void>;
  }
>()("@kalfa/os/ScriptHost") {}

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
    const selected = yield* host.ledger.transaction((tx) =>
      ProcessLedger.registration(tx, target.name, target.id),
    );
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

export function runner(
  registration: string,
  contract: Inspected,
  steps: readonly Child[],
  validate: Validate,
) {
  return Program.make(registration, { args: Launch }).pipe(
    Program.inputs(
      Schema.Union([Process.Timeout, checkedInput(contract)]),
      function* (message, { args }) {
        const id = yield* ProcessLedger.Recipient;
        const host = yield* ScriptHost;
        if (!id) return;
        const step = yield* Program.Step;
        const prior = yield* Current;
        const timer = Schema.is(Process.Timeout)(message);
        if (
          timer &&
          (!prior ||
            prior.timer !== message.ref ||
            step.id !== "timer:" + message.ref ||
            Object.keys(step.metadata).length !== 0)
        )
          return;
        const waking = timer || message._tag === wake._tag;
        const run = Effect.gen(function* () {
          const metadata = timer ? prior!.activation : step.metadata;
          if (!(yield* host.verify(metadata, args.room))) {
            if (timer && prior)
              return yield* save(
                { ...continuing(prior), waiting: { source: id, reason: "access" } },
                "idle",
              );
            return;
          }
          const holder = yield* host.ledger.transaction((tx) =>
            ProcessLedger.registration(tx, args.name, id),
          );
          if (
            Result.isFailure(holder) ||
            holder.success.holder?.id !== id ||
            holder.success.holder.room !== args.room
          )
            return yield* Process.finish;
          const validated = yield* Effect.result(validate(args, metadata));
          if (Result.isFailure(validated)) {
            const cause = validated.failure;
            if (
              prior &&
              waking &&
              (Schema.is(Unreachable)(cause) ||
                Schema.is(StorageFailed)(cause) ||
                (Schema.is(TreeRefused)(cause) && cause.reason === "unavailable"))
            )
              return yield* Effect.fail(cause);
            return yield* Process.finish;
          }
          let state: Saved;
          if (!prior) {
            const selected = host.resolveChild ? steps.map(host.resolveChild) : steps;
            const initial = yield* activate(id, args, validated.success, selected, metadata);
            if (!initial) return;
            if (message._tag === wake._tag) return yield* save(initial, "idle");
            state = initial;
          } else state = continuing(prior);
          if (waking) return yield* hear(id, args.name, state, contract, steps);
          return yield* forward(id, state, contract, String(message._tag), message.data!);
        });
        if (!prior || !waking) return yield* run.pipe(Effect.orDie);
        return yield* run.pipe(
          Effect.catchTag(["Unreachable", "StorageFailed", "TreeRefused"], (cause) =>
            Effect.andThen(
              Effect.logWarning("Waiting for script sources", cause),
              save(
                { ...continuing(prior), waiting: { source: id, reason: "unavailable" } },
                "idle",
              ),
            ),
          ),
          Effect.orDie,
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
