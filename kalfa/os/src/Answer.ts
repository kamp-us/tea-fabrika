/** A script's question to people, as the second kind beside whether a job ends. */
import { linesWritten, type Looked, type Reply } from "@kalfa/fabsh";
import { type HumanId, Sender } from "@kalfa/identity";
import type { AnswerRequest } from "@kalfa/kernel";
import { child, EntryId, EntryName, Revision, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Equal, Option, Result, Schema, SchemaAST } from "effect";
import { Hex } from "effect/encoding";
import { hash } from "fast-sha256";

import { door, takesFrom, Reader, readersOf } from "./Access.ts";
import {
  endsOf as lentTo,
  joined,
  listeners,
  type Reading,
  type Reads,
  rolesIn,
  slotsOf,
} from "./BorrowedLines.ts";
import { type Kind, type State } from "./Confirmation.ts";
import { type End, endOf, endsOf, isGone, liveOf, targetsOf } from "./Connections.ts";
import { starterOf } from "./Consequences.ts";
import { type Cost, type Host, writer } from "./ControlAdmission.ts";
import { registration, roomName } from "./Pause.ts";
import { proof } from "./Read.ts";
import { scriptStart } from "./Script.ts";
import {
  aliasOf,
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
import { launchOf, rootOf } from "./ScriptRunner.ts";
import type { Launch } from "./ScriptRunner.ts";
import { canonical, evidence, keyOf, refusals } from "./Send.ts";
import { strict } from "./TreeLedger.ts";

/** Whether these senders may answer a question. The permission starts off for agents, wherever one stands in the chain. */
export const mayAnswer = (senders: readonly { readonly _tag: string }[]) =>
  !senders.some(({ _tag }) => _tag === "agent");

type Id = typeof Process.Id.Type;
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
  readonly tx: Reads;
  readonly host: Host;
  readonly root: Id;
  /** What this host knows of a saved process. It finds no program behind a start while it lacks that version. */
  readonly reading: Reading;
}
type Heard = Pick<Inspected["routes"][number], "source" | "event">;
type Route = Pick<Inspected["routes"][number], "line" | "otherwise"> &
  Heard & {
    readonly limit?: { readonly count: number; readonly refill?: Heard | undefined } | undefined;
    readonly send?: { readonly slot: number; readonly input: string } | undefined;
    readonly target?: Inspected["routes"][number]["target"];
  };
/** What the walk reads of a checked script, or of a room whose connections stand as the lines of one. */
interface Lines {
  readonly contract: Pick<Inspected, "inputs"> &
    Parameters<typeof stepAlias>[0] & { readonly routes: readonly Route[] };
  /** One for each slot. A step of a room or a borrowed process has none while this host lacks its version. */
  readonly children: readonly (
    | Pick<Script["children"][number], "declaration" | "program">
    | undefined
  )[];
}
interface Level {
  readonly job: To;
  readonly script: Lines;
  readonly state: Pick<Saved, "children" | "counts" | "held" | "questions">;
  /** The process at each slot its lines count with: its own steps, then the processes it borrowed. */
  readonly slots: readonly (To | undefined)[];
  readonly launch: Pick<typeof Launch.Type, "borrowed">;
  /** The step of the script around it that this job is. */
  readonly parent: Step | undefined;
}
type Step = { readonly level: Level; readonly slot: number };
type Place = Step & { readonly input: string };
const holderOf = ({ tx }: Machines, { name }: To) =>
  Result.getOrThrow(ProcessLedger.registration(tx, name)).holder;
/** Reads a job as a script, each one once. None while this host lacks its version, and before it saved anything. */
function levels(on: Machines) {
  const { tx, reading } = on;
  const known = new Map<Id, Level | undefined>();
  const read = (job: To): Level | undefined => {
    const holder = holderOf(on, job);
    const program = holder && reading.executable(holder);
    const script = program && scriptStart(program);
    const state = script && savedState(tx, "journal/" + holder.journal);
    const launch = holder && Option.getOrUndefined(launchOf(holder.args));
    if (!script || !state || !launch) return;
    const loaded = script.contract;
    // These are the lines as the file writes them, so a job still has its question while a program it was given is away. No program was
    // behind a role when the file was loaded. An answer reads from them only what the file says: who, which word, to whom, how often and
    // the names. What a program says, as the fields of a word, whether it is a last word or what an input does, comes from the process that
    // runs, below.
    const { roles, routes } = linesWritten(loaded.paths);
    const contract = { ...loaded, routes, paths: { ...loaded.paths, roles } };
    const { ends } = rolesIn(loaded.paths).length
      ? lentTo(tx, reading, job.id, loaded, launch.borrowed)
      : { ends: [] };
    const slots = slotsOf(contract, state.children, ends);
    const lent = roles.map(({ alias }) => {
      const program = ends.find(({ role }) => role === alias.text)?.program;
      const declaration = program && Program.binding(program).declaration;
      return declaration && { declaration, program };
    });
    const { process, id } = holder.parent ?? {};
    const around =
      process !== undefined && id !== undefined
        ? levelAt({ ...job, name: Process.Name.make(process), id })
        : undefined;
    return {
      job,
      script: {
        contract: joined(contract, slots),
        children: [...script.children, ...lent],
      },
      state,
      slots,
      launch,
      parent: around && {
        level: around,
        slot: around.state.children.findIndex((child) => child.id === job.id),
      },
    };
  };
  const levelAt = (job: To) => {
    if (!known.has(job.id)) known.set(job.id, read(job));
    return known.get(job.id);
  };
  return levelAt;
}
type Levels = ReturnType<typeof levels>;
const childOf = ({ slots }: Level, slot: number) => slots[slot]!;
/** Whether the step at a slot is over for good, or was never there. */
const ended = ({ tx }: Machines, { level, slot }: Step) => {
  const step = level.slots[slot];
  return !step || isGone(registration(tx, step), step.id);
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
const inside = (levelAt: Levels, { level, slot, input }: Place) =>
  startOf(level, slot) ? enter(levelAt(childOf(level, slot)), input) : undefined;
const aliasAt = ({ level, slot }: Step) => stepAlias(level.script.contract, slot);
/** The room of this flow, read as one script: its steps are the processes that the live connections name. */
function roomOf(on: Machines, flow: To): Level {
  const { tx, host, reading } = on;
  const live = liveOf(tx, host, flow);
  const ends = new Map<Id, End & { readonly actor: string }>();
  for (const end of live.flatMap(({ edge }) => endsOf(edge))) {
    const found = ends.has(end.id) ? undefined : endOf(tx, reading, flow, end);
    if (found) ends.set(end.id, { ...found, actor: end.actor });
  }
  const ids = [...ends.keys()];
  const at = ({ id, event }: { readonly id: Id; readonly event: string }) => ({
    source: ids.indexOf(id),
    event,
  });
  const saved = savedState(tx, "journal/" + holderOf(on, flow)?.journal);
  const all = [...ends.values()];
  const steps = all.map(({ to }) => to);
  return {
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
              limit: edge.cap && {
                count: Number(edge.cap.count),
                refill: refill && at(refill),
              },
              send: { slot: ids.indexOf(end.id), input: end.input },
            };
          }),
        ),
      },
      children: all.map(({ found }) => found),
    },
    state: {
      children: steps,
      counts: live.flatMap(({ number: line, edge: { cap } }) => {
        const last = saved?.counts.find((count) => count.line === line);
        return cap ? [last ?? { line, remaining: Number(cap.count) }] : [];
      }),
    },
    slots: steps,
    launch: { borrowed: [] },
    parent: undefined,
  };
}
const isRoom = ({ name, room }: To) => name === roomName(room);
const lower = (text: string) => text.slice(0, 1).toLowerCase() + text.slice(1);

const left = ({ state }: Level, { line }: Route) =>
  state.counts.find((count) => count.line === line)?.remaining ?? 0;

/**
 * Every step this answer can start before a person is asked again, by checked lines and by nothing else: of the script, of the rooms where a
 * step stands, and of every other script that borrowed it. An input where another question waits only holds what comes to it, and that
 * question can be answered first. So the walk goes on through it. A step that is gone takes nothing any more, so a line to it does nothing.
 */
function reach(on: Here, levelAt: Levels, way: readonly Place[]) {
  const { tx, reading, state } = on;
  const steps: (Place & { readonly script: boolean; readonly typed: boolean })[] = [];
  const caps: (Step & { readonly route: Route; readonly refill: (Step & Heard) | undefined })[] =
    [];
  /** The scripts that a message comes into. Each of them asks whether its sender may use what it borrowed. */
  const entered = way.map(({ level }) => level);
  const own = new Set(entered.map(({ job }) => job.id));
  /** The lines of rooms and of others' scripts that it goes through. */
  const wires = new Set<string>();
  const rooms = new Set<string>();
  /** Scripts that hear a word and cannot be read here now. */
  const unread: { readonly job: To; readonly event: string }[] = [];
  const done = new Set<string>();
  const once = (...key: readonly string[]) => {
    const text = JSON.stringify(key);
    return !done.has(text) && !!done.add(text);
  };
  const flows = new Map<string, Level>();
  const listening = listeners(tx, reading);
  /** Whose lines hear this process: the script or the room it is a step of, and every script that borrowed it. */
  const hearers = (to: To) => {
    const { process, id } = holderOf(on, to)?.parent ?? {};
    const around: (Level | undefined)[] = [];
    if (process !== undefined && id !== undefined) {
      const name = Process.Name.make(process);
      const flow = { ...to, name, id };
      if (isRoom(flow)) {
        if (!flows.has(id)) flows.set(id, roomOf(on, flow));
        around.push(flows.get(id));
      } else around.push(levelAt(flow));
    }
    const lost: To[] = [];
    // The project passes a word over where its sender may not use the room of the script that hears it.
    for (const job of listening(to.id)) {
      if (!takesFrom(state.gate, job.room)) continue;
      const level = levelAt(job);
      if (level) around.push(level);
      else lost.push(job);
    }
    const all = [...new Set(around)].flatMap((level) => {
      const slot = level?.slots.findIndex((step) => step?.id === to.id) ?? -1;
      return level && slot >= 0 ? [{ level, slot }] : [];
    });
    return { all, lost };
  };
  const says = (to: To, event: string): void => {
    if (!once("word", to.id, event)) return;
    const { all, lost } = hearers(to);
    unread.push(...lost.map((job) => ({ job, event })));
    for (const { level, slot } of all) {
      const { job, script } = level;
      const lines = script.contract.routes.filter((r) => r.source === slot && r.event === event);
      // A script that no line of its own keeps going ends with its step.
      if (!lines.length && event === "ended") says(job, event);
      for (const route of lines) {
        rooms.add(job.room);
        if (!own.has(job.id)) wires.add(job.id + ":" + route.line);
        const { limit, send, target } = route;
        const to = send && level.slots[send.slot];
        if (send && (ended(on, { level, slot: send.slot }) || !takesFrom(state.gate, to!.room)))
          continue;
        if (limit && !route.otherwise) {
          const { refill: word } = limit;
          const from = word && { level, slot: word.source, ...word };
          // A word of a step that is over never comes again.
          const refill = from && !ended(on, from) ? from : undefined;
          caps.push({ level, slot, route, refill });
          // With no try left, a line starts nothing for good only when no word fills it. Such a word can come from anybody, at any time.
          if (!refill && !left(level, route)) continue;
        }
        if (send) takes({ level, ...send });
        else if (target && "event" in target) says(job, target.event.text);
      }
    }
  };
  const takes = (place: Place, typed = false): void => {
    const { level, slot, input } = place;
    const to = childOf(level, slot);
    if (!once("input", to.id, input)) return;
    const next = inside(levelAt, place);
    steps.push({ ...place, script: !!next, typed });
    if (next) {
      entered.push(next.level);
      return takes(next, typed);
    }
    const events = hearers(to).all.flatMap(({ level, slot }) =>
      level.script.contract.routes.flatMap((r) => (r.source === slot ? [r.event] : [])),
    );
    for (const event of ["ended", ...events]) says(to, event);
  };
  takes(way.at(-1)!, true);
  return { steps, caps, entered, rooms, unread, wires: [...wires].sort() };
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
      return `${why.line} is not waiting for an answer now.`;
    case "severalOpen":
      return `${why.count} questions take ${why.line}. Press Tab to choose one.`;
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
const wayTo = (request: AnswerRequest, { level, slot }: Step): string => {
  const alias = aliasAt({ level, slot });
  if (level.parent) return wayTo(request, level.parent) + " " + alias;
  if (level.job.id === request.to.id) return `@${request.name} ${alias}`;
  return isRoom(level.job) ? "@" + alias : `@${aliasOf(level.job.name)} ${alias}`;
};

type Effects = { blocked: Block | undefined; details: Shown["details"]; facts: Schema.Json };
/** Everything this answer can do, in the words its person reads, or why nobody can give it yet. */
function effects(on: Here, levelAt: Levels, way: readonly Place[], question: Question): Effects {
  const { tx, host, reading, state, line } = on;
  const { data } = on.request.input;
  const place = way.at(-1)!;
  const readers = readersOf(host.senders);
  const { steps, caps, entered, unread, wires, rooms } = reach(on, levelAt, way);
  const idOf = ({ level, slot }: Step) => childOf(level, slot).id;
  const named = [...steps, ...caps, ...caps.flatMap(({ refill }) => refill ?? [])];
  /** What a line calls a step: its own name, or the way to it when another step here has that name too. */
  const called = (step: Step) => {
    const same = named.filter((other) => aliasAt(other) === aliasAt(step));
    return new Set([step, ...same].map(idOf)).size > 1 ? wayTo(on.request, step) : aliasAt(step);
  };
  // A script takes nothing from a person who may not use what it borrows, whichever step that is for.
  const borrowed = new Set(
    entered.flatMap(({ launch }) =>
      launch.borrowed.flatMap((lent) => (lent._tag === "process" ? [lent.to.room] : [])),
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
  for (const { refill } of caps) if (refill) at(refill.level, refill.slot);
  for (const { job, event } of unread) {
    rooms.add(job.room);
    const holder = holderOf(on, job);
    const step = aliasOf((holder && rootOf(tx, holder))?.name ?? job.name);
    missing ??=
      holder && reading.executable(holder)
        ? { _tag: "undescribed", step, input: event }
        : { _tag: "noVersion", step, line };
  }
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
    if (!holder || !reading.executable(holder))
      missing ??= { _tag: "noVersion", step: alias, line };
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
  const rounds = caps.map(({ level, slot, route, refill }) => {
    const more = left(level, route);
    const word = refill && called(refill).replace(/^@?/u, "@") + ": " + refill.event;
    const again = word ? `, and ${route.limit!.count} again after each ${word}` : "";
    return `After ${called({ level, slot })} ${route.event}: up to ${more} more ${more === 1 ? "try" : "tries"} without asking${again}.`;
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
const asker = ({ slots }: Level, { trigger }: Question) =>
  slots.findIndex((step) => step?.id === trigger.source);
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

/** What a look has: enough to read a question, and nothing to send or save with. */
export interface Looking extends Machines {
  readonly request: AnswerRequest;
}
export interface Asking<Placed> extends Looking {
  readonly tx: Transaction;
  readonly issuer: Id;
  /** Put the message in the job's inbox. */
  readonly place: (origin?: typeof Origin.Type) => Placed;
}

type Here = Looking & { readonly state: State; readonly line: string };

const lineOf = ({ name, input }: AnswerRequest) => "@" + name + " " + input._tag;
/** The question that waits at a line now. A look hears why there is none. For an ordinary line that is undefined, and the line is a send. */
function waitsAt(on: Looking, look: boolean) {
  const { tx, host } = on;
  const { name, to, question: given } = on.request;
  const { _tag: input } = on.request.input;
  const line = lineOf(on.request);
  const [want, seen] = given?.split(".") ?? [];
  return (state: State): Asked | Verdict | undefined => {
    if (Result.isFailure(state.gate.check(to.room, "use")))
      return given || look ? refused({ _tag: "denied" }) : undefined;
    const { life } = Result.getOrThrow(ProcessLedger.registration(tx, to.name));
    if (life.holder?.id !== to.id || life.closing || life.stopping)
      return given || look ? refused({ _tag: "ended", who: "@" + name }) : undefined;
    const levelAt = levels(on);
    const top = levelAt(to);
    // From the job that the line names down to the step that takes it.
    const places: Place[] = [];
    for (let at = enter(top, input); at; at = inside(levelAt, at)) places.push(at);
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
    const program = on.reading.executable(life.holder);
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
      if (unread && !on.reading.executable(unread))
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
      const { blocked, details, facts: found } = effects(here, levelAt, way, question);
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
}
const display = ({ shown, blocked }: Asked): Verdict => ({
  _tag: "confirmationRequired",
  question: shown,
  ...(blocked ? { blocked } : {}),
});

/** Only read the question. It has nothing to send with, so whatever is true now, it shows. */
export const lookKind = (on: Looking): Kind<Asked, Verdict | undefined> => ({
  now: waitsAt(on, true),
  shown: () => undefined,
  display,
  commit: display,
});
/** What a prompt reads of a look. A question that nobody can answer at this moment still waits. */
export const looked = (verdict: Verdict | undefined): Looked => {
  if (!verdict) return { _tag: "away", why: plain };
  if (verdict._tag !== "refused") return { _tag: "open", question: verdict.question };
  const why = say(verdict.why);
  if (verdict.questions) return { _tag: "choose", why, questions: verdict.questions };
  return { _tag: ["restarting", "noVersion"].includes(verdict.why._tag) ? "away" : "over", why };
};

/** A script's question to people. Undefined means that no question waits here, so the line is an ordinary send. */
export function answerKind<Placed extends Result.Result<unknown, unknown>>(
  on: Asking<Placed>,
): Kind<Asked, Verdict | Placed | undefined> {
  const { tx, host, issuer, place } = on;
  const { local: id, input } = on.request;
  const line = lineOf(on.request);
  return {
    now: waitsAt(on, false),
    shown: ({ seen, blocked }) => (blocked || seen === undefined ? undefined : [seen]),
    display,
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
        input: input._tag,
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
