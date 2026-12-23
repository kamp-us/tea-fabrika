/** A script's question to people, as the second kind beside whether a job ends. */
import type { Reply } from "@kalfa/fabsh";
import { type HumanId, Sender } from "@kalfa/identity";
import type { AnswerRequest } from "@kalfa/kernel";
import { child, EntryId, EntryName, Revision, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Equal, Option, Result, Schema, SchemaAST } from "effect";
import { Hex } from "effect/encoding";
import { hash } from "fast-sha256";

import { door, takesFrom, Reader, readersOf } from "./Access.ts";
import { type Kind, type State } from "./Confirmation.ts";
import { type End, endOf, endsOf, isGone, liveOf, targetsOf } from "./Connections.ts";
import { starterOf } from "./Consequences.ts";
import { type Cost, type Host, writer } from "./ControlAdmission.ts";
import { registration, roomName } from "./Pause.ts";
import { proof } from "./Read.ts";
import { scriptStart } from "./Script.ts";
import {
  heardAs,
  heldAt,
  type Inspected,
  local,
  markOf,
  type Origin,
  type Question,
  Saved,
  stepAlias,
  waitingAt,
} from "./ScriptDecision.ts";
import { Launch } from "./ScriptRunner.ts";
import { canonical, evidence, keyOf, refusals } from "./Send.ts";
import { strict } from "./TreeLedger.ts";

/** Whether these senders may answer a question. The permission starts off for agents, wherever one stands in the chain. */
const mayAnswer = (senders: readonly Sender[]) => !senders.some(Sender.guards.agent);

type Id = typeof Process.Id.Type;
type Reads = Pick<Transaction, "read" | "head" | "get">;
const { to: To, send: Send } = ProcessLedger.Addressed.fields;
type To = typeof To.Type;
type Script = NonNullable<ReturnType<typeof scriptStart>>;

const stream = "os/question-answers";
/** An answer that is one input of a script. Another kind of answer gets a type and a body of its own on this stream. */
const type = "input";
const Row = Schema.Struct({
  question: Schema.NonEmptyString,
  /** The fingerprint of the facts its person was shown. */
  seen: Schema.NonEmptyString,
  owner: To,
  input: Schema.NonEmptyString,
  /** Its send to the job that the line names, then the one to each script further down. The asking job sees the last. */
  sends: Schema.NonEmptyArray(Send),
  senders: Schema.NonEmptyArray(Reader),
  /** The commit it was about, when the event that asked named one. */
  work: Schema.optionalKey(Schema.String),
});
const encode = new TextEncoder();
// These ids are made inside a transaction, which cannot wait, and in a build that has no Node.
const short = (value: Schema.Json, size: number) =>
  Hex.encode(hash(encode.encode(canonical(value)))).slice(0, size);
const ownerTag = (owner: Id) => short(owner, 8);
/** The same after a restart, and new for each event that asks, also when it says the same words again. */
const questionId = ({ owner, trigger, line }: Question) =>
  // A line listens to one step and takes one of its branches for each event, so neither has to be in here.
  ownerTag(owner) + short([owner, trigger.revision, trigger.index, line], 24);
/** Whether a saved row says that this message was refused. That is final: a job never takes it later. */
const refusedAt = (tx: Pick<Transaction, "get">, send: typeof Send.Type) => {
  const key = keyOf(send);
  const row = Option.getOrUndefined(tx.get("os/sends", key));
  const { decision } = row ? evidence(tx, row).saved : {};
  return decision?._tag === "refused" || Option.isSome(tx.get(refusals, key));
};
/** The answer that a script's question has now, and the key of its next one. An answer that was refused on its way leaves the question open. */
function answersTo(tx: Pick<Transaction, "get">, owner: Id, question: string) {
  let key = child(EntryName.make(owner), EntryId.make(question));
  for (;;) {
    const row = Option.getOrUndefined(tx.get(stream, key));
    if (!row) return { key };
    const answer = Schema.decodeUnknownSync(Row, strict)(row.body);
    if (
      row.type !== type ||
      answer.question !== question ||
      !Equal.equals(row.metadata.writer, writer)
    )
      throw new Error("invalid answer");
    if (!answer.sends.some((send) => refusedAt(tx, send))) return { key, answer };
    key = child(EntryName.make("again"), key);
  }
}
const answerTo = (...args: Parameters<typeof answersTo>) => answersTo(...args).answer;

/** The send that a waiting question takes, once its answer is saved. */
export const arrival = (tx: Pick<Transaction, "get">, question: Question) =>
  answerTo(tx, question.owner, questionId(question))?.sends.at(-1);

const Write = Schema.Struct({
  record: Schema.Struct({
    msg: Schema.Struct({
      _tag: Schema.Literal("step_ok"),
      value: Schema.Struct({ writes: Schema.Struct({ script: Saved }) }),
    }),
  }),
});
const written = Schema.decodeUnknownOption(Write);
/** What a script saved last. It is close to the end of its journal, so this reads from there. */
function savedState(tx: Reads, journal: string) {
  for (let at = tx.head(journal).revision - 1; at >= 0; at--) {
    const [row] = tx.read(journal, Revision.make(at), { limit: 1 }).entries;
    const found = Option.getOrUndefined(written(row?.body));
    if (found) return found.record.msg.value.writes.script;
  }
  return;
}

interface Machines {
  readonly tx: Transaction;
  readonly host: Host;
  readonly root: Id;
  /** The installed program behind a start, or none while this host lacks its version. */
  readonly executable: (start: ProcessLedger.Starting) => Program.Any | undefined;
}
type Heard = Pick<Inspected["routes"][number], "source" | "event">;
type Route = Pick<Inspected["routes"][number], "line" | "otherwise"> &
  Heard & {
    readonly limit?: { readonly refill?: Heard | undefined } | undefined;
    readonly send?: { readonly slot: number; readonly input: string } | undefined;
    readonly target?: Inspected["routes"][number]["target"];
  };
/** What the walk reads of a checked script, or of a room whose connections stand as the lines of one. */
interface Lines {
  readonly contract: Pick<Inspected, "inputs"> &
    Parameters<typeof stepAlias>[0] & { readonly routes: readonly Route[] };
  /** One for each slot. A step of a room has none while this host lacks its version. */
  readonly children: readonly (
    | Pick<Script["children"][number], "declaration" | "program">
    | undefined
  )[];
}
interface Level {
  readonly job: To;
  readonly script: Lines;
  readonly state: Pick<Saved, "children" | "counts" | "held" | "questions">;
  readonly launch: Pick<typeof Launch.Type, "borrowed">;
  /** The step of the script around it that this job is, or the step of its room. */
  readonly parent: Omit<Place, "input"> | undefined;
}
type Place = { readonly level: Level; readonly slot: number; readonly input: string };
const holderOf = ({ tx }: Machines, { name }: To) =>
  Result.getOrThrow(ProcessLedger.registration(tx, name)).holder;
function levelOf(on: Machines, job: To, parent?: Level["parent"]): Level | undefined {
  const holder = holderOf(on, job);
  const program = holder && on.executable(holder);
  const script = program && scriptStart(program);
  const state = script && savedState(on.tx, "journal/" + holder.journal);
  const launch = holder && Option.getOrUndefined(Schema.decodeUnknownOption(Launch)(holder.args));
  return script && state && launch ? { job, script, state, launch, parent } : undefined;
}
const childOf = (level: Level, slot: number) => level.state.children[slot]!;
const ended = ({ tx }: Machines, { level, slot }: Omit<Place, "input">) => {
  const { name, id } = childOf(level, slot);
  return isGone(registration(tx, { name, id }), id);
};
const enter = (level: Level | undefined, name: string): Place | undefined => {
  const to = level?.script.contract.inputs.get(name);
  return level && to && { level, slot: to.slot, input: to.input };
};
const startOf = ({ script }: Level, slot: number) => {
  const child = script.children[slot];
  return child && scriptStart(child.program);
};
/** Where a step that is a script itself sends this input on. */
const inside = (on: Machines, { level, slot, input }: Place) =>
  startOf(level, slot)
    ? enter(levelOf(on, childOf(level, slot), { level, slot }), input)
    : undefined;
const aliasAt = ({ level, slot }: Omit<Place, "input">) => stepAlias(level.script.contract, slot);
/**
 * The room around a job that stands in it, read as one script: its steps are the processes that the live connections name.
 */
function roomOf(on: Machines, job: To): Level["parent"] {
  const { tx, host, executable } = on;
  const name = roomName(job.room);
  const { parent } = holderOf(on, job) ?? {};
  if (!parent?.id) return;
  const flow = { ...job, name, id: parent.id };
  const live = liveOf(tx, host, flow);
  const ends = new Map<Id, End & { readonly actor: string }>();
  for (const end of live.flatMap(({ edge }) => endsOf(edge))) {
    const found = ends.has(end.id) ? undefined : endOf(tx, { executable }, flow, end);
    if (found) ends.set(end.id, { ...found, actor: end.actor });
  }
  const ids = [...ends.keys()];
  const at = ({ id, event }: { readonly id: Id; readonly event: string }) => ({
    source: ids.indexOf(id),
    event,
  });
  const saved = savedState(tx, "journal/" + holderOf(on, flow)?.journal);
  const all = [...ends.values()];
  const level: Level = {
    job: flow,
    script: {
      contract: {
        inputs: new Map(),
        slots: all.map(({ actor }) => ({ start: { program: { text: actor } } })),
        routes: live.flatMap(({ number, edge }) =>
          targetsOf(edge).map((end, i) => {
            const refill = edge.cap?.refill;
            const route = { ...at(edge.from), line: number, otherwise: i > 0 };
            if (!("actor" in end)) return route;
            return {
              ...route,
              limit: edge.cap && { refill: refill && at(refill) },
              send: { slot: ids.indexOf(end.id), input: end.input },
            };
          }),
        ),
      },
      children: all.map(({ found }) => found),
    },
    state: {
      children: all.map(({ to }) => to),
      counts: live.flatMap(({ number: line, edge: { cap } }) => {
        const last = saved?.counts.find((count) => count.line === line);
        return cap ? [last ?? { line, remaining: Number(cap.count) }] : [];
      }),
    },
    launch: { borrowed: [] },
    parent: undefined,
  };
  return { level, slot: ids.indexOf(job.id) };
}
const lower = (text: string) => text.slice(0, 1).toLowerCase() + text.slice(1);

const left = ({ state }: Level, { line }: Route) =>
  state.counts.find((count) => count.line === line)?.remaining ?? 0;

/**
 * Every step this answer can start before a person is asked again, by the script's checked lines and by nothing else. An input where another
 * question waits only holds what comes to it, and that question can be answered first. So the walk goes on through it. A step that is gone
 * takes nothing any more, in a script and in a room, so a line to it does nothing.
 */
function reach(on: Machines, start: Place) {
  const steps: (Place & { readonly script: boolean; readonly typed: boolean })[] = [];
  const caps: (Omit<Place, "input"> & { route: Route })[] = [];
  /** Lines with no try left. They start nothing, unless this answer can lead to the word that fills them. */
  const spent = new Set<{ readonly level: Level; readonly route: Route }>();
  /** The connections it goes through, by their numbers. */
  const wires = new Set<number>();
  let top = start.level;
  while (top.parent) top = top.parent.level;
  const room = roomOf(on, top.job);
  const around = (level: Level) => level.parent ?? (level === top ? room : undefined);
  const done = new Set<string>();
  const once = (key: string) => !done.has(key) && !!done.add(key);
  const heard = ({ job }: Level, slot: number, event: string) =>
    JSON.stringify([job.id, slot, event]);
  const says = (level: Level, slot: number, event: string): void => {
    if (!once(heard(level, slot, event))) return;
    const { script } = level;
    const parent = around(level);
    const lines = script.contract.routes.filter((r) => r.source === slot && r.event === event);
    if (!lines.length && event === "ended" && parent) says(parent.level, parent.slot, event);
    for (const route of lines) {
      if (level === room?.level) wires.add(route.line);
      if (route.send && ended(on, { level, slot: route.send.slot })) continue;
      const capped = route.limit && !route.otherwise;
      if (capped) caps.push({ level, slot, route });
      if (capped && !left(level, route)) spent.add({ level, route });
      else goes(level, route);
    }
  };
  const goes = (level: Level, { send, target }: Route) => {
    const parent = around(level);
    if (send) takes({ level, ...send });
    else if (target && "event" in target && parent)
      says(parent.level, parent.slot, target.event.text);
  };
  const takes = (place: Place, typed = false): void => {
    const { level, slot, input } = place;
    if (!once(JSON.stringify(["input", level.job.id, slot, input]))) return;
    const next = inside(on, place);
    steps.push({ ...place, script: !!next, typed });
    if (next) return takes(next, typed);
    const events = level.script.contract.routes.filter((r) => r.source === slot);
    for (const event of ["ended", ...events.map((r) => r.event)]) says(level, slot, event);
  };
  takes(start, true);
  const refilled = (level: Level, { limit }: Route) =>
    !!limit?.refill && done.has(heard(level, limit.refill.source, limit.refill.event));
  // Filling one line can lead to the word that fills another, so a line that goes on starts the search again.
  for (let next; (next = [...spent].find(({ level, route }) => refilled(level, route)));) {
    spent.delete(next);
    goes(next.level, next.route);
  }
  return {
    steps,
    caps: caps.map((cap) => ({ ...cap, unknown: refilled(cap.level, cap.route) })),
    wires: [...wires].sort((a, b) => a - b),
  };
}

type NoVersion = { readonly _tag: "noVersion"; readonly step: string; readonly line: string };
/** Why nobody can give this answer yet. `hidden` says no more than that, to a program too. */
type Block =
  | NoVersion
  | { readonly _tag: "hidden" }
  /** The person may read all of it, and may not use a service that a script on the way borrows. It does not say which. */
  | { readonly _tag: "noUse" }
  | { readonly _tag: "noPayer"; readonly line: string }
  | { readonly _tag: "undescribed"; readonly step: string; readonly input: string };
/** Why a line was not taken as an answer. A program reads the tag, and a person reads what `say` makes of it. */
type Refusal =
  | NoVersion
  /** The sender may not use the job, and hears no more than that. */
  | { readonly _tag: "denied" }
  /** `who` is the job, or the step that the answer was for. */
  | { readonly _tag: "ended"; readonly who: string }
  | { readonly _tag: "restarting"; readonly job: string }
  | {
      readonly _tag: "answered";
      readonly who: string;
      readonly line: string;
      readonly work?: string;
    }
  | { readonly _tag: "notWaiting"; readonly line: string }
  | { readonly _tag: "severalOpen"; readonly line: string; readonly count: number }
  | { readonly _tag: "mayNot"; readonly who: string; readonly line: string }
  | { readonly _tag: "waits"; readonly line: string };
/** What a sender reads who may not know more. */
export const plain = "The accepting computer refused this request.";
/** A prompt that showed a question only looks at its input from then on, so another line there needs a new prompt. */
const reopen = "Open the prompt again to send to it.";
export const say = (why: Refusal | Block): string => {
  switch (why._tag) {
    case "denied":
      return plain;
    case "ended":
      return `${why.who} ended. Your notes weren't sent.`;
    case "restarting":
      return `@${why.job} is restarting. Nothing was sent.`;
    case "answered":
      return `${why.who} answered ${why.line}${why.work ? " for " + why.work : ""}. Your notes weren't sent.`;
    case "notWaiting":
      return `${why.line} is not waiting for an answer now. ` + reopen;
    case "severalOpen":
      return `${why.count} questions take ${why.line}.`;
    case "mayNot":
      return `${why.who} may not answer ${why.line}.`;
    case "waits":
      return `${why.line} waits for an answer. Nothing was sent.`;
    case "noVersion":
      return `The version of ${why.step} this job uses is not installed, so ${why.line} cannot be answered.`;
    case "hidden":
      return "You can't answer this. It can do something you may not see.";
    case "noUse":
      return "You can't answer this. It needs something you may not use.";
    case "noPayer":
      return `The payer and cost are not available yet, so ${why.line} cannot be answered.`;
    case "undescribed":
      return `${why.step} does not say what ${why.input} does. This cannot be answered yet.`;
  }
};
const money = ({ payer, amount, budget }: Cost) => {
  const known = budget ? `$${budget.from} to $${budget.to}` : `$${amount}`;
  return `${payer} pays · ${budget || amount !== null ? known : "cost not reported"}`;
};

/** The way to a step in the names of its room, as a person types them: `@t7 builder`, and `@one` for a step of the room itself. */
const wayTo = (request: AnswerRequest, { level, slot }: Omit<Place, "input">): string => {
  const alias = aliasAt({ level, slot });
  if (level.parent) return wayTo(request, level.parent) + " " + alias;
  return level.job.id === request.to.id ? `@${request.name} ${alias}` : "@" + alias;
};

type Effects = { blocked: Block | undefined; details: Shown["details"]; facts: Schema.Json };
/** Everything this answer can do, in the words its person reads, or why nobody can give it yet. */
function effects(on: Here, way: readonly Place[], question: Question): Effects {
  const { tx, host, state, line } = on;
  const { data } = on.request.input;
  const place = way.at(-1)!;
  const readers = readersOf(host.senders);
  const { steps, caps, wires } = reach(on, place);
  const idOf = ({ level, slot }: Omit<Place, "input">) => childOf(level, slot).id;
  /** What a line calls a step: its own name, or the way to it when another step here has that name too. */
  const called = (step: Omit<Place, "input">) => {
    const same = steps.filter((other) => aliasAt(other) === aliasAt(step));
    return new Set([step, ...same].map(idOf)).size > 1 ? wayTo(on.request, step) : aliasAt(step);
  };
  const rooms = new Set<string>();
  // A script takes nothing from a person who may not use what it borrows, whichever step that is for.
  const borrowed = new Set(
    [...way, ...steps].flatMap(({ level }) =>
      level.launch.borrowed.flatMap((lent) => (lent._tag === "process" ? [lent.to.room] : [])),
    ),
  );
  for (const room of borrowed) rooms.add(room);
  const texts: string[] = [];
  const costs: { readonly step: Id; readonly name: string; readonly cost: Cost }[] = [];
  const versions: (string | null)[] = [];
  let missing: Block | undefined;
  let unpaid = false;
  const at = (level: Level, slot: number) => {
    const { room } = holderOf(on, childOf(level, slot)) ?? childOf(level, slot);
    rooms.add(level.job.room).add(room ?? level.job.room);
  };
  at(place.level, asker(place.level, question));
  for (const { level, slot, input, script, typed } of steps) {
    at(level, slot);
    const step = childOf(level, slot);
    const holder = holderOf(on, step);
    versions.push(holder?.version ?? null);
    if (script) continue;
    const alias = aliasAt({ level, slot });
    const child = level.script.children[slot];
    if (!child) {
      missing ??= { _tag: "noVersion", step: alias, line };
      continue;
    }
    const { declaration, program } = child;
    const { actions } = Result.getOrThrow(Program.inspect(declaration)).inputs[input]!;
    const says = SchemaAST.resolveAt<string>("description")(declaration.inputs[input]!.ast);
    if (!holder || !on.executable(holder)) missing ??= { _tag: "noVersion", step: alias, line };
    else if (scriptStart(program) || (actions.length && !says))
      missing ??= { _tag: "undescribed", step: alias, input };
    const name = called({ level, slot });
    if (actions.length) texts.push(`${name} may ${lower(says ?? "")}`);
    if (!actions.includes("turn")) continue;
    const cost = host.authority?.cost?.(step, input, typed ? data : undefined, tx);
    if (cost?.room) rooms.add(cost.room);
    if (cost) costs.push({ step: step.id, name, cost });
    else unpaid = true;
  }
  const canSee = (room: string) =>
    Result.isSuccess(proof(state, room, host.project, host.computer, readers));
  if (![...rooms].every(canSee)) {
    const hidden: Block = { _tag: "hidden" };
    return { blocked: hidden, details: [say(hidden)], facts: "hidden" };
  }
  const [what, asked, who] = header(on, place, question, { rooms, borrowed });
  if (![...borrowed].every((room) => takesFrom(state.gate, room))) {
    const noUse: Block = { _tag: "noUse" };
    return { blocked: noUse, details: [what, asked, say(noUse)], facts: "noUse" };
  }
  if (unpaid) missing = { _tag: "noPayer", line };
  const waiting = heldAt(place.level.state, place);
  const another = waitingAt(place.level.state, place).some(
    (q) => !Equal.equals(q, question) && !answerTo(tx, place.level.job.id, questionId(q)),
  );
  const messages = waiting.length + " held message" + (waiting.length === 1 ? "" : "s");
  const held = another
    ? `${messages} ${waiting.length === 1 ? "stays" : "stay"}: another question about ${line} is still open.`
    : `Then ${called(place)} also gets ${messages}: ${waiting.map((h) => markOf(h.metadata)?.origin.words).join(", ")}.` +
      (costs.length ? " It may start another paid turn." : "");
  const rounds = caps.map(({ level, slot, route, unknown }) => {
    const more = left(level, route);
    const known = `up to ${more} more ${more === 1 ? "try" : "tries"} without asking.`;
    const tries = unknown ? "how many more tries is not known." : known;
    return `After ${called({ level, slot })} ${route.event}: ${tries}`;
  });
  // One paid step needs no name. With more, each says its own cost, also when two cost the same.
  const several = new Set(costs.map(({ step }) => step)).size > 1;
  const bills = costs.map(({ name, cost }) => money(cost) + (several ? " for " + name : ""));
  const details = missing
    ? [say(missing)]
    : [...new Set([...bills, ...texts]), ...rounds, ...(waiting.length ? [held] : [])];
  return {
    blocked: missing,
    details: [what, asked, who, ...details],
    facts: [details, versions, wires],
  };
}

const Accepted = Schema.Struct({ _tag: Schema.Literal("accepted"), entry: EntryId });
const Work = Schema.Struct({ data: Schema.JsonObject });
/** The commit a question is about, when the event that asked names one. */
const workOf = ({ trigger }: Question): { readonly work?: string } => {
  const data = Schema.is(Work)(trigger.event) ? trigger.event.data : {};
  const commit = data.commit ?? data.head;
  return typeof commit === "string" ? { work: commit } : {};
};
const asker = ({ state }: Level, { trigger }: Question) =>
  state.children.findIndex((c) => c.id === trigger.source);
const either = new Intl.ListFormat("en-GB", { type: "disjunction" });
/** What is asked, about what, and who may answer. The question's own id already stands for all of it but the last. */
function header(
  on: Here,
  { level }: Place,
  question: Question,
  { rooms, borrowed }: Record<"rooms" | "borrowed", ReadonlySet<string>>,
): [string, string, string] {
  const { tx, host, state, line } = on;
  const { to } = on.request;
  const starter = starterOf(tx, host, to);
  const { work } = workOf(question);
  const heard = heardAs(level.script.contract, asker(level, question), question.trigger.event);
  const me = host.senders[0].actsFor;
  const { humans, keys } = state.project;
  const reads = new Set([...rooms].flatMap((room) => state.view.route(room)));
  /** Whether this person could give the answer, by what this one is asked here. */
  const may = (id: HumanId) => {
    const gate = door(state.view, state.grants, [{ _tag: "human", id }], state.project);
    return (
      [to.room, ...borrowed].every((room) => takesFrom(gate, room)) &&
      [...reads].every((room) => Result.isSuccess(gate.check(room, "read")))
    );
  };
  const others = humans.flatMap(({ id }) =>
    id !== me &&
    keys.some((key) => key.human === id && key.state._tag === "in" && key.kind !== "recovery") &&
    may(id)
      ? [id]
      : [],
  );
  return [
    `Answer ${line} · ${work ? work + " · " : ""}started by ${starter?.actsFor ?? "the start file"}`,
    "Job " + to.id.slice(0, 8) + " · asked by " + heard.replace(/ (?=[^ ]*$)/u, ", "),
    others.length ? either.format(["You", ...others]) + " may answer." : "Only you may answer.",
  ];
}

type Shown = NonNullable<Extract<Reply, { _tag: "confirmationRequired" }>["question"]>;
export type Verdict =
  | {
      readonly _tag: "confirmationRequired";
      readonly question: Shown;
      /** For a program on this host. The schema of the person's reply leaves it out, and one of the lines says it. */
      readonly blocked?: Block;
    }
  | {
      readonly _tag: "refused";
      readonly reason: "question";
      readonly why: Refusal;
      readonly questions?: readonly [Shown, ...Shown[]];
    };
const refused = (why: Refusal) => ({ _tag: "refused", reason: "question", why }) as const;
interface Asked {
  readonly facts: string;
  /** What the person who answers had read. Undefined when nobody answers yet. */
  readonly seen: string | undefined;
  readonly blocked: Block | undefined;
  readonly shown: Shown;
  readonly question: Question;
  /** From the job that the line names down to the one that asked. */
  readonly way: readonly Place[];
}

export interface Asking<Placed> extends Machines {
  readonly issuer: Id;
  readonly request: AnswerRequest;
  /** Only read the question again. Nothing is sent, whatever is true now. */
  readonly look: boolean;
  /** Put the message in the job's inbox. */
  readonly place: (origin?: typeof Origin.Type) => Placed;
}

type Here = Asking<unknown> & { readonly state: State; readonly line: string };

/** A script's question to people. Undefined means that no question waits here, so the line is an ordinary send. */
export function answerKind<Placed extends Result.Result<unknown, unknown>>(
  on: Asking<Placed>,
): Kind<Asked, Verdict | Placed | undefined> {
  const { tx, host, issuer, look, place } = on;
  const { name, to, local: id, question: given } = on.request;
  const { _tag: input } = on.request.input;
  const line = "@" + name + " " + input;
  const [want, seen] = given?.split(".") ?? [];
  const now = (state: State): Asked | Verdict | undefined => {
    if (Result.isFailure(state.gate.check(to.room, "use")))
      return given || look ? refused({ _tag: "denied" }) : undefined;
    const { life } = Result.getOrThrow(ProcessLedger.registration(tx, to.name));
    if (life.holder?.id !== to.id || life.closing || life.stopping)
      return given || look ? refused({ _tag: "ended", who: "@" + name }) : undefined;
    const top = levelOf(on, to);
    // From the job that the line names down to the step that takes it.
    const places: Place[] = [];
    for (let at = enter(top, input); at; at = inside(on, at)) places.push(at);
    const won = (question: string) =>
      places.map(({ level }) => answerTo(tx, level.job.id, question)).find((a) => a);
    const depth = places.findIndex((p) => waitingAt(p.level.state, p).length);
    const at = places[depth];
    const open = at
      ? waitingAt(at.level.state, at).filter((question) => !won(questionId(question)))
      : [];
    const notWaiting = refused({ _tag: "notWaiting", line });
    if (!open.length && !given) return look ? notWaiting : undefined;
    if (!mayAnswer(host.senders)) {
      const agent = host.senders.find(Sender.guards.agent)!;
      return refused(given ? { _tag: "mayNot", who: agent.name, line } : { _tag: "waits", line });
    }
    const program = on.executable(life.holder);
    if (!program) return refused({ _tag: "noVersion", step: name, line });
    if (!scriptStart(program)) return notWaiting;
    const restarting = refused({ _tag: "restarting", job: name });
    if (!top) return restarting;
    const answer = want && won(want);
    if (answer) {
      const { senders, work } = answer;
      return refused({ _tag: "answered", who: senders[0].id, line, ...(work ? { work } : {}) });
    }
    const chosen = open.filter((question) => !want || questionId(question) === want);
    if (!at || !chosen.length) {
      // Where the way stops at a script, that one can have asked, and this host may lack its version.
      const stop = places.at(-1);
      const last = stop && startOf(stop.level, stop.slot);
      const unread = last && holderOf(on, childOf(stop.level, stop.slot));
      if (unread && !on.executable(unread))
        return refused({ _tag: "noVersion", step: aliasAt(stop), line });
      // The job goes on. A question that nobody answered closes when the step that would take its answer ends.
      const own = places.find(({ level }) => want?.startsWith(ownerTag(level.job.id)));
      return own && ended(on, own) ? refused({ _tag: "ended", who: aliasAt(own) }) : notWaiting;
    }
    if (life.fate._tag !== "live") return restarting;
    // Its end is saved, and the script has not heard of it yet.
    if (ended(on, at)) return refused({ _tag: "ended", who: aliasAt(at) });
    const way = places.slice(0, depth + 1);
    const here = { ...on, state, line };
    const shape = (question: Question): Asked => {
      const id = questionId(question);
      const { blocked, details, facts: found } = effects(here, way, question);
      const facts = short([to.id, id, found], 16);
      const shown = { id: id + "." + facts, line, details };
      return { facts, seen, blocked, shown, question, way };
    };
    const [first, ...others] = chosen.map(shape);
    return others.length
      ? {
          ...refused({ _tag: "severalOpen", line, count: chosen.length }),
          questions: [first!.shown, ...others.map(({ shown }) => shown)],
        }
      : first;
  };
  return {
    now,
    shown: ({ seen, blocked }) => (look || blocked || seen === undefined ? undefined : [seen]),
    display: ({ shown, blocked }) => ({
      _tag: "confirmationRequired",
      question: shown,
      ...(blocked ? { blocked } : {}),
    }),
    commit: ({ facts, question, way }) => {
      const placed = place({ by: "answer", words: line });
      if (Result.isFailure(placed) || !Schema.is(Accepted)(placed.success)) return placed;
      const { level } = way.at(-1)!;
      const sends: [typeof Send.Type, ...(typeof Send.Type)[]] = [{ issuer, local: id }];
      let turn = Program.DeliveryId.make(placed.success.entry);
      for (const { level, slot } of way.slice(0, -1)) {
        turn = local("input-" + slot, turn);
        sends.push({ issuer: level.job.id, local: turn });
      }
      const body: typeof Row.Type = {
        question: questionId(question),
        seen: facts,
        owner: level.job,
        input,
        sends,
        senders: readersOf(host.senders),
        ...workOf(question),
      };
      const saved = tx.append(stream, answersTo(tx, level.job.id, body.question).key, {
        type,
        body,
      });
      if (Result.isFailure(saved)) throw saved.failure;
      return placed;
    },
  };
}
