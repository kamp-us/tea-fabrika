import type { inspectScript } from "@kalfa/fabsh";
import { child, EntryId, EntryName, type Failure, type Refusal } from "@kalfa/ledger";
import { Process, Program, State } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Option, Result, Schema } from "effect";

import { Pinned } from "./Defaults.ts";
import { runsWith } from "./RunsWith.ts";

/**
 * Where a message to a step came from, saved beside it by the runner that sent it: a script's own line, by the event it heard,
 * or a line that somebody typed. A message from before this mark was saved counts as typed.
 */
export const Origin = Schema.Struct({
  /** An answer keeps its mark until the script that asked takes it. If it is refused before that, its question is still open. */
  by: Schema.Literals(["line", "typed", "answer", "answered"]),
  words: Schema.String,
});
type Origin = typeof Origin.Type;
/**
 * What the metadata of a message says beside its sender. It stays inside the metadata, so a build from before it still reads the job. `held` is
 * the step that the message goes to after it waited behind a question, or as an answer to one, by its name in the script.
 */
const Mark = Schema.Struct({ origin: Origin, held: Schema.optionalKey(Schema.String) });
export type Mark = typeof Mark.Type;
export const markOf = (metadata: Program.Metadata): Mark | undefined =>
  Option.getOrUndefined(Schema.decodeUnknownOption(Mark)(metadata));
export const ScriptAction = Schema.Struct({
  to: ProcessLedger.Addressed.fields.to,
  local: Program.DeliveryId,
  message: Schema.Json,
  metadata: Program.Metadata,
  /** The place of the event behind a room's send. Everyone behind the send must have kept use from there on when it goes out. */
  since: Schema.optionalKey(Schema.Natural),
});
type Action = typeof ScriptAction.Type;

export type Inspected = Result.Result.Success<ReturnType<typeof inspectScript>>;
type View = Option.Option.Value<Effect.Success<ReturnType<typeof ProcessLedger.publications>>>;
export type Occurrence = View["events"][number];
type Route = Inspected["routes"][number];
type To = typeof ProcessLedger.Addressed.fields.to.Type;
type Name = { readonly text: string };
/** The names of what a script's lines count with: its own steps, then the roles its caller fills. */
interface Names {
  readonly slots: readonly {
    readonly start: { readonly alias?: Name; readonly program: Name };
  }[];
  readonly paths?: { readonly roles: readonly { readonly alias: Name }[] };
}
/** What a choice reads of a checked script. A room's connections are checked as one too. */
interface Wiring extends Pick<Inspected, "questions" | "routes"> {
  readonly slots: readonly (Pick<Inspected["slots"][number], "declaration"> &
    Names["slots"][number])[];
  readonly paths?: Pick<Inspected["paths"], "roles">;
}
type Id = typeof Process.Id.Type;
const strict = { onExcessProperty: "error" } as const;

/** The first event, in the order the project saved them, that is past what `progress` says of its source. */
export function oldestUnhandled(
  events: Iterable<Occurrence>,
  progress: Saved["progress"],
): Occurrence | undefined {
  const after = (a: Pick<Occurrence, "position" | "index">, b: typeof a) =>
    a.position > b.position || (a.position === b.position && a.index > b.index);
  let oldest: Occurrence | undefined;
  for (const event of events) {
    const handled = progress.find((p) => p.source === event.source);
    if (handled && !after(event, handled)) continue;
    if (!oldest || after(oldest, event)) oldest = event;
  }
  return oldest;
}
const progress = Schema.Struct({
  source: Process.Id,
  revision: Schema.Natural,
  index: Schema.Natural,
  position: Schema.Natural,
});
const trigger = Schema.TaggedUnion({
  event: { ...progress.fields, turn: Program.DeliveryId, event: ProcessLedger.Event },
  input: { turn: Program.DeliveryId, input: Schema.NonEmptyString },
});
const Branch = Schema.Struct({
  line: Schema.Natural,
  branch: Schema.Literals(["take", "otherwise", "refill"]),
  reason: Schema.Literals(["matched", "remaining", "exhausted", "refill"]),
  before: Schema.optionalKey(Schema.Natural),
  after: Schema.optionalKey(Schema.Natural),
});
const Question = Schema.Struct({
  owner: Process.Id,
  trigger: trigger.cases.event,
  line: Schema.Natural,
  branch: Schema.Literals(["take", "otherwise"]),
  slot: Schema.Natural,
  input: Schema.NonEmptyString,
  recipient: Process.Id,
  publicInputs: Schema.NonEmptyArray(Schema.NonEmptyString),
});
export type Question = typeof Question.Type;
/** Why no line took an event: whoever caused it may not use the script's room, or no person is behind it. */
const Passed = Schema.Literals(["denied", "nobody"]);
type Passed = typeof Passed.Type;
export const Saved = Schema.Struct({
  /** What lines sent to an input while a question waited there, in order. The answer goes first. Saved only while something is held. */
  held: Schema.optionalKey(Schema.Array(ScriptAction)),
  /** The arguments its start left out, each with the default the job took. A job never asks for them again. */
  defaults: Schema.optionalKey(Schema.Array(Pinned)),
  questions: Schema.optionalKey(Schema.Array(Question)),
  children: Schema.Array(ProcessLedger.Addressed.fields.to),
  activation: Program.Metadata,
  /** The last event taken from each source. A room keeps one for each connection, by its number in `line`. */
  progress: Schema.Array(
    Schema.Struct({ ...progress.fields, line: Schema.optionalKey(Schema.Natural) }),
  ),
  actions: Schema.Array(ScriptAction),
  answer: Schema.optionalKey(ProcessLedger.Event),
  timer: Schema.optionalKey(Process.Ref),
  /** The step that saved this. A journal of an earlier build has none, and a timer set. */
  turn: Schema.optionalKey(Program.DeliveryId),
  waiting: Schema.optionalKey(
    Schema.Struct({
      source: Process.Id,
      reason: Schema.Literals(["unverified", "unavailable", "request", "access"]),
    }),
  ),
  counts: Schema.Array(Schema.Struct({ line: Schema.Natural, remaining: Schema.Natural })),
  reviews: Schema.Array(Schema.Struct({ step: Program.DeliveryId, action: ScriptAction })),
  choice: Schema.optionalKey(
    Schema.Struct({
      owner: Process.Id,
      trigger,
      branches: Schema.Array(Branch),
      sends: Schema.Array(ScriptAction),
      skipped: Schema.Array(Program.DeliveryId),
      /** The event was passed over, for this reason. */
      passed: Schema.optionalKey(Passed),
    }),
  ),
});
export type Saved = typeof Saved.Type;
export const Current = State.make("script", {
  schema: Schema.NullOr(Saved),
  defaultValue: () => null,
});
export const local = (prefix: string, turn: Program.DeliveryId) =>
  Program.DeliveryId.make(child(EntryName.make(prefix), EntryId.make(turn)));

/** The name a person types for a job, from the name it is registered under. */
export const aliasOf = (name: string) => {
  const [root, , alias] = name.split("/");
  return root === "steps" && alias ? Schema.decodeSync(Schema.StringFromHex)(alias) : name;
};

type Place = { readonly slot: number; readonly input: string };
export const waitingAt = (state: Pick<Saved, "questions">, { slot, input }: Place) =>
  (state.questions ?? []).filter((q) => q.slot === slot && q.input === input);
export const heldAt = (
  { held = [], children }: Pick<Saved, "held" | "children">,
  { slot, input }: Place,
) =>
  held.filter(
    ({ to, message }) =>
      to.id === children[slot]?.id &&
      Schema.is(Schema.Struct({ _tag: Schema.Literal(input) }))(message),
  );
export const stepAlias = ({ slots, paths }: Names, slot: number) => {
  const { alias, program } = slots[slot]?.start ?? {};
  return (alias ?? program ?? paths!.roles[slot - slots.length]!.alias).text;
};
type Event = typeof ProcessLedger.Event.Type;
export const heardAs = (contract: Names, slot: number, event: Event) => {
  const name = ProcessLedger.Event.guards.ended(event) ? "ended" : event.name;
  return stepAlias(contract, slot) + " " + name;
};

// The timer, choice, progress, emissions and any finish all belong to this one answer.
export const save = Effect.fnUntraced(function* (state: Saved, mode: "idle" | "again" | "keep") {
  const { timer, ...kept } = state;
  const rest = { ...kept, turn: (yield* Program.Step).id };
  if (mode === "keep") return yield* Current.set(timer ? { ...rest, timer } : rest);
  if (timer) yield* Process.cancelTimer(timer);
  if (state.answer) return yield* Current.set(rest);
  if (mode === "idle") return yield* Current.set(rest);
  yield* Effect.yieldNow;
  const ref = yield* Process.startTimer(0);
  yield* Current.set({ ...rest, timer: ref });
});

function shape(occurrence: Occurrence, route: Route) {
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

/** The program at one slot of a script's lines: its own steps come first, then the roles its caller fills. */
const declarationOf = ({ slots, paths }: Pick<Wiring, "slots" | "paths">, slot: number) =>
  (slots[slot] ?? paths!.roles[slot - slots.length]!).declaration;

function decide(
  owner: Id,
  state: Saved,
  contract: Pick<Wiring, "slots" | "paths">,
  step: Program.DeliveryId,
  cause: typeof trigger.Type,
) {
  const sends: Action[] = [];
  const actions = [...state.actions];
  const reviews = [...state.reviews];
  const branches: (typeof Branch.Type)[] = [];
  let questions = [...(state.questions ?? [])];
  let held = [...(state.held ?? [])];
  const go = (to: Place, action: Action) => {
    const declaration = declarationOf(contract, to.slot);
    const description = Result.getOrThrow(Program.inspect(declaration));
    if (description.inputs[to.input]!.actions.includes("review")) reviews.push({ step, action });
    else actions.push(action);
  };
  /** Send what one line or input says, or hold it while a question waits there. A held message keeps its send id and its sender. */
  const send = (to: Place, action: Action, answer = false) => {
    sends.push(action);
    if (!answer && waitingAt({ questions }, to).length) held.push(action);
    else go(to, action);
  };
  /** Let what waited behind a question go on, once no question waits there. */
  const release = (to: Place) => {
    if (waitingAt({ questions }, to).length) return;
    const next = heldAt({ ...state, held }, to);
    held = held.filter((action) => !next.includes(action));
    for (const action of next)
      go(to, { ...action, metadata: { ...action.metadata, held: stepAlias(contract, to.slot) } });
  };
  const close = (over: (question: Question) => boolean) => {
    const closed = questions.filter(over);
    questions = questions.filter((q) => !over(q));
    for (const q of closed) release(q);
  };
  const { held: _, ...rest } = state;
  const finish = (answer?: Event): Saved => ({
    ...rest,
    actions,
    reviews: answer ? [] : reviews,
    questions: answer ? [] : questions,
    ...(answer || !held.length ? {} : { held }),
    ...(answer ? { answer } : {}),
    choice: {
      owner,
      trigger: cause,
      branches,
      sends,
      skipped: answer ? [...reviews.map((r) => r.action), ...held].map((a) => a.local) : [],
    },
  });
  const ask = (question: Question) => questions.push(question);
  return { send, ask, close, branches, finish };
}

type Job = Pick<typeof ProcessLedger.Addressed.fields.to.Type, "name" | "id">;
/** What the host knows of a message that comes to a job. */
export interface Door {
  /** Which of these questions this message is the saved answer to. */
  readonly answers: (
    job: Job,
    id: Program.DeliveryId,
    questions: readonly Question[],
  ) => Effect.Effect<Question | undefined, Failure | Refusal>;
  /**
   * Put on record that a job set this message aside, and read that record. Its sender may not use the job, or, with a line, that
   * line waits for an answer and this message is not it.
   */
  readonly setAside: (job: Job, id: Program.DeliveryId, line?: string) => Effect.Effect<void>;
}

export const forward = Effect.fnUntraced(function* (
  door: Door,
  job: Job,
  state: Saved,
  contract: Inspected,
  input: string,
  data: Schema.Json,
  /** The delivery and sender of an input held back before this answer, when it is not this step's own. */
  origin?: { readonly turn: Program.DeliveryId; readonly metadata: Program.Metadata },
) {
  const { id: turn, metadata } = origin
    ? { id: origin.turn, metadata: origin.metadata }
    : yield* Program.Step;
  const target = contract.inputs.get(input)!;
  const mark: Origin = markOf(metadata)?.origin ?? {
    by: "typed",
    words: "@" + aliasOf(job.name) + " " + input,
  };
  const waiting = waitingAt(state, target);
  const answer = waiting.length ? yield* door.answers(job, turn, waiting) : undefined;
  if (waiting.length && !answer && mark.by === "typed") {
    yield* door.setAside(job, turn, mark.words);
    return yield* save(state, "keep");
  }
  const choice = decide(job.id, state, contract, turn, { _tag: "input", input, turn });
  choice.send(
    target,
    {
      to: state.children[target.slot]!,
      metadata: {
        ...metadata,
        origin: answer ? { ...mark, by: "answered" } : mark,
        ...(mark.by.startsWith("answer") ? { held: stepAlias(contract, target.slot) } : {}),
      },
      local: local("input-" + target.slot, turn),
      message: { _tag: target.input, data },
    },
    !!answer,
  );
  if (answer) choice.close((q) => q === answer);
  const next = choice.finish();
  yield* save(next, next.reviews.length > state.reviews.length ? "again" : "keep");
});

export function select(
  contract: Pick<Wiring, "routes">,
  state: Saved,
  slot: number,
  name: string,
  branches: (typeof Branch.Type)[],
) {
  const counts = new Map(state.counts.map((c) => [c.line, c.remaining]));
  const selected: Route[] = [];
  for (const route of contract.routes) {
    const { source, event, line, limit, otherwise } = route;
    if (limit && !otherwise && limit.refill?.source === slot && limit.refill.event === name) {
      const before = counts.get(line)!;
      counts.set(line, limit.count);
      branches.push({ line, branch: "refill", reason: "refill", before, after: limit.count });
    }
    if (source !== slot || event !== name) continue;
    if (limit) {
      // Both targets of a line see the same pre-decrement value.
      if (otherwise) continue;
      const before = counts.get(line)!;
      const after = Math.max(0, before - 1);
      counts.set(line, after);
      branches.push({
        line,
        branch: before ? "take" : "otherwise",
        reason: before ? "remaining" : "exhausted",
        before,
        after,
      });
      selected.push(before ? route : contract.routes.find((r) => r.line === line && r.otherwise)!);
    } else {
      selected.push(route);
      branches.push({ line, branch: "take", reason: "matched" });
    }
  }
  return { selected, counts: [...counts].map(([line, remaining]) => ({ line, remaining })) };
}

/** Choose what one event starts, and save nothing. `next` is the state after it, with the final answer it may give. */
export const pick = Effect.fnUntraced(function* (
  owner: Id,
  state: Saved,
  contract: Wiring & Partial<Pick<Inspected, "declaration" | "events">>,
  current: Occurrence,
  slot: number,
  /** The process at each slot the lines count with. */
  ends: readonly (To | undefined)[],
  metadataFor: (route: Route) => Program.Metadata,
  /** Which of the sends of one event this is. A room can take an event more than once, for other lines each time. */
  part: (route: Route, i: number) => number = (_, i) => i,
) {
  const { source, event, turn, position, revision, index } = current;
  const point = { source, revision, index, position };
  const progress = [...state.progress.filter((p) => p.source !== source), point];
  const name = ProcessLedger.Event.guards.ended(event) ? "ended" : event.name;
  const cause: typeof trigger.cases.event.Type = {
    _tag: "event",
    ...point,
    event,
    turn,
  };
  const choice = decide(owner, state, contract, (yield* Program.Step).id, cause);
  const { selected, counts } = select(contract, state, slot, name, choice.branches);
  let answer: typeof ProcessLedger.Event.cases.ending.Type | undefined;
  // A step that ended takes no answer. What waited for it goes on to today's saved refusal, which its sender reads.
  if (name === "ended") choice.close((q) => q.slot === slot);
  // An event can ask and send at once. The question comes first, in whatever order the lines stand.
  const asksFirst = [...selected.entries()].toSorted(
    ([, a], [, b]) => Number(!!b.answer) - Number(!!a.answer),
  );
  for (const [i, route] of asksFirst) {
    if (route.answer) {
      const { slot, input } = route.answer;
      const { publicInputs } = contract.questions.find(
        (q) => !q.path.length && q.line === route.line && q.otherwise === route.otherwise,
      )!;
      choice.ask({
        owner,
        trigger: cause,
        line: route.line,
        branch: route.otherwise ? "otherwise" : "take",
        slot,
        input,
        recipient: ends[slot]!.id,
        publicInputs,
      });
      continue;
    }
    const fields = shape(current, route);
    if (route.send) {
      const { input, schema, slot: target } = route.send;
      const data = yield* Schema.encodeUnknownEffect(
        Schema.toCodecJson(schema),
        strict,
      )(fields).pipe(
        Effect.orDie,
        // Here and below a step's own code writes or reads the value, with nothing of the script around it.
        runsWith(),
      );
      choice.send(route.send, {
        to: ends[target]!,
        local: local("edge-" + source + "-" + index + "-" + part(route, i), turn),
        message: { _tag: input, data },
        metadata: {
          ...metadataFor(route),
          origin: { by: "line", words: heardAs(contract, slot, event) },
        },
      });
    } else if ("event" in route.target && contract.declaration && contract.events) {
      const emitted = route.target.event.text;
      if (Object.hasOwn(contract.declaration.outputs, emitted)) {
        const data = yield* Schema.encodeUnknownEffect(
          Schema.toCodecJson(contract.events[emitted]!),
          strict,
        )(fields).pipe(Effect.orDie, runsWith());
        answer = { _tag: "ending", name: emitted, data };
      } else
        yield* ProcessLedger.republish(contract.declaration, emitted, fields, metadataFor(route));
    }
  }
  const next = (answer?: typeof ProcessLedger.Event.Type): Saved => ({
    ...choice.finish(answer),
    progress,
    counts,
  });
  return { next, answer, matched: selected.length > 0 };
});

export const choose = Effect.fnUntraced(function* (
  owner: Id,
  state: Saved,
  contract: Inspected,
  current: Occurrence,
  slot: number,
  ends: readonly (To | undefined)[],
  /** Who is behind what the event starts, or why it is passed over, once, and fires no line. */
  metadata: Program.Metadata | Passed,
) {
  const { event } = current;
  if (typeof metadata === "string") {
    const none = { ...contract, routes: [] };
    const passed = (yield* pick(owner, state, none, current, slot, ends, () => ({}))).next();
    return yield* save({ ...passed, choice: { ...passed.choice!, passed: metadata } }, "again");
  }
  const choice = yield* pick(owner, state, contract, current, slot, ends, () => metadata);
  if (!choice.matched && ProcessLedger.Event.guards.ended(event)) {
    yield* save(choice.next(event), "idle");
    return yield* ProcessLedger.propagate(event.reason);
  }
  const { answer } = choice;
  yield* save(choice.next(answer), "again");
  if (answer) {
    const data = yield* Schema.decodeUnknownEffect(
      Schema.toCodecJson(contract.events[answer.name]!),
    )(answer.data).pipe(Effect.orDie, runsWith());
    yield* ProcessLedger.republish(contract.declaration, answer.name, data, metadata);
  }
});
