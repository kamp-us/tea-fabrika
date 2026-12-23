import { EntryId } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Equal, Option, Schema } from "effect";

import { readersOf } from "./Access.ts";
import { frozen, type Source, type Boundary } from "./FollowLedger.ts";
import { scriptStart } from "./Script.ts";
import { local, Saved } from "./ScriptDecision.ts";
import { childName, launchOf } from "./ScriptRunner.ts";
import { digest, evidence, failure, keyOf, stamp, verify } from "./Send.ts";

type Picture = typeof Program.FollowReply.cases.updated.Type;
type Change = Picture["changes"][number];
type View = Option.Option.Value<Effect.Success<ReturnType<typeof ProcessLedger.observation>>>;
type Id = typeof Process.Id.Type;
type Action = Saved["actions"][number];
type Route = Extract<Change, { _tag: "route" }>;
type Proposed = Omit<Route, "stage" | "occurrence">;
type Trace = { position: number; change: Change };
type Details = {
  source: Source;
  view: View;
  taken: Map<string, View["inputs"][number]>;
};
const unavailable = () => failure("unavailable");
const Writer = Schema.Struct({ registration: Schema.String, version: Schema.String });
export const eventKey = (source: Id, turn: Program.DeliveryId, index: number) =>
  digest(["event", source, turn, index]);
const StepState = Schema.Struct({ children: Saved.fields.children, choice: Saved.fields.choice });
const see = Effect.fnUntraced(function* (source: Source, mode: true | "history") {
  const { start, program, given, journal, facts } = source;
  const ready = facts.some(
    (r) => Schema.is(ProcessLedger.Started)(r.body) && r.body.id === start.id,
  );
  if (!ready) return;
  const checked = yield* ProcessLedger.observation(
    frozen(facts, journal),
    {
      id: start.id,
      name: start.process,
      program,
      given: given(program),
      version: start.version!,
      ...(start.parent?.id ? { owner: start.parent.id } : {}),
    },
    undefined,
    mode,
  );
  if (Option.isNone(checked)) return yield* unavailable();
  return {
    source,
    view: checked.value,
    taken: new Map<string, View["inputs"][number]>(),
  } satisfies Details;
});

/** Join each decision, exact inbox entry and original sender. This needs no program. */
export const deliveries = Effect.fnUntraced(function* (
  { start, inbox }: Pick<Source, "start" | "inbox">,
  boundary: Pick<Boundary, "project" | "place">,
) {
  const to = { name: start.process, id: start.id, computer: start.place, room: start.room };
  for (const [key, { row, mail, decision }] of inbox) {
    const record = evidence(
      {
        get: (stream, id) =>
          Option.fromUndefinedOr(stream === row.stream && id === row.id ? row : undefined),
      },
      decision,
    );
    const saved = yield* verify(record);
    const chain = Option.getOrUndefined(stamp(row.metadata.identity))?.senders;
    if (
      !chain ||
      saved.decision._tag !== "accepted" ||
      keyOf(saved.send) !== key ||
      !Equal.equals(saved.to, to) ||
      saved.project !== boundary.project ||
      saved.home !== boundary.place ||
      !Equal.equals(saved.senders, readersOf(chain)) ||
      !Equal.equals(record.message, mail.message)
    )
      return yield* unavailable();
  }
});

// Consider a delivery taken only after its records agree. A colliding local id
// can land under a different entry id.
const receipts = Effect.fnUntraced(function* (
  details: Details,
  boundary: Pick<Boundary, "project" | "place">,
) {
  const { source, view, taken } = details;
  const { start, program, inbox } = source;
  const declaration = Program.binding(program).declaration;
  const changes = source.facts.flatMap(({ body, position }) =>
    Schema.is(ProcessLedger.Selected)(body) && body.id === start.id
      ? [{ fact: body, position }]
      : [],
  );
  yield* deliveries(source, boundary);
  for (const [key, { row, mail }] of inbox) {
    const input = view.inputs.find((i) => EntryId.make(i.input.id) === row.id);
    if (!input) continue;
    if (
      (input.input.inbox !== undefined && input.input.inbox !== row.revision) ||
      input.position <= row.position ||
      !Equal.equals(input.input.message, mail.message) ||
      !Equal.equals(row.metadata, input.input.metadata)
    )
      return yield* unavailable();
    // The inbox was checked on send and decoded again before the journal
    // recorded this input. A later selection closes that writer's prefix.
    // The new executable cannot validate a message the old one already took.
    const next = changes.find((change) => change.position > input.position);
    if (next) {
      const { fact } = next;
      const entry = source.journal[input.revision - 1];
      const build = entry?.metadata.build;
      if (
        input.input.inbox !== row.revision ||
        row.revision > fact.inboxRevision ||
        input.revision > fact.journalRevision ||
        entry?.position !== input.position ||
        !Schema.is(Writer)(build) ||
        build.registration !== start.program ||
        build.version !== fact.from
      )
        return yield* unavailable();
      taken.set(key, input);
      continue;
    }
    const body = mail.message;
    if (
      declaration &&
      Schema.is(Schema.JsonObject)(body) &&
      typeof body._tag === "string" &&
      Object.hasOwn(declaration.inputs, body._tag) &&
      ProcessLedger.acceptsInput([program], start.program, body)
    )
      taken.set(key, input);
  }
});

export const observations = Effect.fnUntraced(function* (
  source: Source,
  boundary: Pick<Boundary, "project" | "place">,
  mode: true | "history",
) {
  const details = yield* see(source, mode);
  if (details) yield* receipts(details, boundary);
  return details;
});

function matched(action: Action, destination: Details, owner: Id) {
  const key = keyOf({ issuer: owner, local: action.local });
  const delivery = destination.source.inbox.get(key);
  if (!delivery) return;
  const { mail, row: entry, decision: receipt } = delivery;
  if (
    !Equal.equals(mail.to, action.to) ||
    !Equal.equals(mail.message, action.message) ||
    !Equal.equals(action.metadata.identity, entry.metadata.identity)
  )
    throw unavailable();
  return { entry, receipt, taken: destination.taken.get(key) };
}

const routes = Effect.fnUntraced(function* (
  owner: Details,
  all: Map<Id, Details>,
  trace: Trace[],
  previous?: Boundary,
) {
  const { source, view } = owner;
  const { start, program, lines } = source;
  const script = scriptStart(program);
  if (!script || !lines) return;
  const gave = Option.getOrThrow(launchOf(start.args)).borrowed;
  const planned = new Map<Program.DeliveryId, Proposed>();
  const passed = new Set<Program.DeliveryId>();
  const stage = Effect.fnUntraced(function* (
    route: Proposed,
    stage: Route["stage"],
    position: number,
  ) {
    const occurrence = yield* digest([route.route, stage]);
    trace.push({ position, change: { ...route, stage, occurrence } });
  });
  for (const { answer, revision, position } of view.turns) {
    const write = answer.value.writes.script;
    if (!write) continue;
    const { children, choice } = Schema.decodeUnknownSync(StepState)(write);
    if (children.length !== script.children.length) return yield* unavailable();
    for (const [slot, child] of children.entries()) {
      if (
        child.name !== childName(start.id, slot) ||
        child.room !== start.room ||
        child.computer !== start.place
      )
        return yield* unavailable();
      const observed = Array.from(all.values()).find((d) => d.source.point.name === child.name);
      if (
        observed &&
        (observed.source.point.id !== child.id || observed.source.point.owner !== start.id)
      )
        return yield* unavailable();
    }
    if (!choice) continue;
    if (choice.owner !== start.id) return yield* unavailable();
    const fresh = source.previous && revision > source.previous.journal;
    if (fresh)
      for (const local of choice.skipped) {
        const route = planned.get(local);
        if (route) yield* stage(route, "skipped", position);
      }
    const { trigger } = choice;
    const origin = trigger._tag === "event" ? all.get(trigger.source) : owner;
    if (!origin) continue;
    if (trigger._tag === "event") {
      const { id, name, owner: starter } = origin.source.point;
      const lent = starter !== start.id;
      if (
        (lent && !gave.some((b) => (b._tag === "process" ? b.to.id === id : b.name === name))) ||
        !origin.view.events.some(
          (e) =>
            e.turn === trigger.turn &&
            e.position === trigger.position &&
            e.index === trigger.index &&
            e.revision === trigger.revision &&
            Equal.equals(e.event, trigger.event),
        )
      )
        return yield* unavailable();
      // A step the script's caller lent it is the caller's. As with any other borrowed process, what it leads to is no part of this picture.
      if (lent) continue;
    } else {
      // An input held behind a wait is sent on by a later turn, and names the turn that took it. So does the message it sent.
      const input =
        trigger.turn === answer.cmd.id
          ? answer.cmd
          : view.inputs.find((i) => i.input.id === trigger.turn)?.input;
      const slot = script.contract.inputs.get(trigger.input)?.slot;
      if (
        !Schema.is(Schema.JsonObject)(input?.message) ||
        input.message._tag !== trigger.input ||
        (input !== answer.cmd && choice.sends[0]?.local !== local("input-" + slot, trigger.turn)) ||
        passed.has(trigger.turn)
      )
        return yield* unavailable();
      passed.add(trigger.turn);
    }
    const cause = yield* trigger._tag === "event"
      ? eventKey(trigger.source, trigger.turn, trigger.index)
      : digest(["input", start.id, trigger.turn]);
    let sent = 0;
    const branches =
      trigger._tag === "input" ? [{ branch: "input", reason: "input" } as const] : choice.branches;
    for (const [i, branch] of branches.entries()) {
      const target =
        "line" in branch
          ? lines.routes.find(
              (r) => r.line === branch.line && !!r.otherwise === (branch.branch === "otherwise"),
            )?.send
          : script.contract.inputs.get(trigger._tag === "input" ? trigger.input : "");
      const action = target && branch.branch !== "refill" ? choice.sends[sent++] : undefined;
      if (target && branch.branch !== "refill" && !action) return yield* unavailable();
      // A process the script's caller gave it is no part of this picture. It may be in a room this reader may not see.
      if (action && target && target.slot >= children.length) {
        const role = lines.paths.roles[target.slot - children.length];
        if (!role || children.some((child) => child.id === action.to.id))
          return yield* unavailable();
        continue;
      }
      const destination = action && all.get(action.to.id);
      if (action && target && !Equal.equals(action.to, children[target.slot]))
        return yield* unavailable();
      if (action && (!destination || !destination.source.previous)) continue;
      if (!origin.source.previous || !source.previous) continue;
      const route = yield* digest(["route", start.id, answer.cmd.id, i]);
      const value: Proposed = {
        _tag: "route",
        route,
        cause,
        source: origin.source.point.id,
        branch: branch.branch,
        reason: branch.reason,
        ...(action ? { destination: action.to.id } : {}),
      };
      if (fresh) yield* stage(value, "chosen", position);
      if (!action || !destination) continue;
      planned.set(action.local, value);
      if (fresh && choice.skipped.includes(action.local)) yield* stage(value, "skipped", position);
      const delivery = matched(action, destination, start.id);
      if (!delivery || !previous) continue;
      if (delivery.entry.revision > destination.source.previous!.inbox)
        yield* stage(value, "accepted", delivery.receipt.position);
      if (delivery.taken && delivery.taken.revision > destination.source.previous!.journal)
        yield* stage(value, "taken", delivery.taken.position);
    }
    if (sent !== choice.sends.length) return yield* unavailable();
  }
});

export const project = Effect.fnUntraced(function* (
  sources: readonly Source[],
  boundary: Pick<Boundary, "project" | "place">,
  previous?: Boundary,
  mode: true | "history" = true,
) {
  const trace: Trace[] = [];
  const steps: Picture["steps"][number][] = [];
  const all = new Map<Id, Details>();
  let finished = true;
  for (const source of sources) {
    const { start, point, previous: from } = source;
    const { id, program } = start;
    const base = {
      id,
      program,
      name: source.label,
      version: start.version!,
      ...(point.owner ? { owner: point.owner } : {}),
    };
    const details = yield* observations(source, boundary, mode);
    if (!details) {
      steps.push({ ...base, worked: false, activity: "starting", outputs: {} });
      finished = false;
      continue;
    }
    all.set(id, details);
    const { view } = details;
    const first = Array.from(details.taken.values()).sort((a, b) => a.position - b.position)[0];
    if (first && from && first.revision > from.journal)
      trace.push({
        position: first.position,
        change: {
          _tag: "work",
          source: id,
          occurrence: yield* digest(["work", id, first.input.id]),
        },
      });
    const latest = view.events.findLast((e) => !ProcessLedger.Event.guards.ended(e.event))?.event;
    const ending = view.events.find((e) => !ProcessLedger.Event.guards.event(e.event))?.event;
    const busy =
      view.handoff ||
      Array.from(details.taken.values()).some(({ input }) => view.busy.has(input.id));
    const activity = ending ? "ended" : busy || view.exited ? "working" : "idle";
    steps.push({
      ...base,
      outputs: view.outputs,
      worked: !!first,
      activity,
      ...(latest ? { latest } : {}),
      ...(ending ? { ending } : {}),
    });
    if (!view.exited || !ending) finished = false;
    if (!from) continue;
    for (const { position, revision, turn, index, event } of view.events) {
      const exit =
        ProcessLedger.Event.guards.ended(event) &&
        source.facts.some((row) => row.position === position);
      if (revision <= (exit ? from.facts : from.journal)) continue;
      const occurrence = yield* eventKey(id, turn, index);
      trace.push({ position, change: { _tag: "event", occurrence, source: id, event } });
    }
  }
  for (const one of all.values()) yield* routes(one, all, trace, previous);
  const changes = trace.sort((a, b) => a.position - b.position).map((t) => t.change);
  return { steps, changes, finished, all };
});
