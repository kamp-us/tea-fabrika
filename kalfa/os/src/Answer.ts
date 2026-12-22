/** A script's question to people, as the second kind beside whether a job ends. */
import { Sender } from "@kalfa/identity";
import type { AnswerRequest } from "@kalfa/kernel";
import { child, EntryId, EntryName, Revision, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Equal, Option, Result, Schema, SchemaAST } from "effect";
import { Hex } from "effect/encoding";
import { hash } from "fast-sha256";

import { allows, Reader, readersOf } from "./Access.ts";
import { type Kind, type State } from "./Confirmation.ts";
import { starterOf } from "./Consequences.ts";
import { type Cost, type Host, writer } from "./ControlAdmission.ts";
import { proof } from "./Read.ts";
import { scriptStart } from "./Script.ts";
import {
  heardAs,
  heldAt,
  type Inspected,
  local,
  type Origin,
  type Question,
  Saved,
  stepAlias,
  waitingAt,
} from "./ScriptDecision.ts";
import { Launch } from "./ScriptRunner.ts";
import { canonical } from "./Send.ts";
import { strict } from "./TreeLedger.ts";

/** Whether these senders may answer a question. The permission starts off for agents, wherever one stands in the chain. */
export const mayAnswer = (senders: readonly Sender[]) => !senders.some(Sender.guards.agent);

type Id = typeof Process.Id.Type;
type Reads = Pick<Transaction, "read" | "head" | "get">;
const { to: To, send: Send } = ProcessLedger.Addressed.fields;
type To = typeof To.Type;
type Send = typeof Send.Type;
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
  send: Send,
  senders: Schema.NonEmptyArray(Reader),
  /** The send that the asking job will see. A script around it sends the answer on under an id of its own. */
  arrives: Send,
  /** The commit it was about, when the event that asked named one. */
  work: Schema.optionalKey(Schema.String),
});
const encode = new TextEncoder();
// These ids are made inside a transaction, which cannot wait, and in a build that has no Node.
const short = (value: Schema.Json, size: number) =>
  Hex.encode(hash(encode.encode(canonical(value)))).slice(0, size);
const ownerTag = (owner: Id) => short(owner, 8);
/** The same after a restart, and new for each event that asks, also when it says the same words again. */
const questionId = ({ owner, trigger, line, branch }: Question) =>
  ownerTag(owner) +
  short([owner, trigger.source, trigger.revision, trigger.index, line, branch], 24);
const keyOf = (owner: Id, question: string) => child(EntryName.make(owner), EntryId.make(question));
/** The saved answer to a script's question. */
function answerTo(tx: Pick<Transaction, "get">, owner: Id, question: string) {
  const row = Option.getOrUndefined(tx.get(stream, keyOf(owner, question)));
  if (!row) return;
  const answer = Schema.decodeUnknownSync(Row, strict)(row.body);
  if (
    row.type !== type ||
    answer.owner.id !== owner ||
    answer.question !== question ||
    !Equal.equals(row.metadata.writer, writer)
  )
    throw new Error("invalid answer");
  return answer;
}

/** The send that a waiting question takes, once its answer is saved. */
export const arrival = (tx: Pick<Transaction, "get">, question: Question) =>
  answerTo(tx, question.owner, questionId(question))?.arrives;

const Write = Schema.Struct({
  record: Schema.Struct({
    msg: Schema.Struct({
      _tag: Schema.Literal("step_ok"),
      value: Schema.Struct({ writes: Schema.Struct({ script: Saved }) }),
    }),
  }),
});
const written = Schema.decodeUnknownOption(Write);
/** What a script saved last. It is close to the end of its journal, so a long history is not read. */
export function savedState(tx: Reads, journal: string) {
  const { revision: head } = tx.head(journal);
  for (let back = 32; ; back *= 4) {
    let after = Revision.make(Math.max(0, head - back));
    const from = after;
    let found: Saved | undefined;
    for (;;) {
      const page = tx.read(journal, after);
      for (const { body } of page.entries)
        found = Option.getOrUndefined(written(body))?.record.msg.value.writes.script ?? found;
      if (Option.isNone(page.next)) break;
      after = page.next.value;
    }
    if (found || from === 0) return found;
  }
}

export interface Machines {
  readonly tx: Reads;
  readonly host: Host;
  readonly root: Id;
  /** The installed program behind a start, or none while this host lacks its version. */
  readonly executable: (start: ProcessLedger.Starting) => object | undefined;
}
interface Level {
  readonly job: To;
  readonly script: Script;
  readonly state: Saved;
  readonly launch: typeof Launch.Type;
  readonly parent?: { readonly level: Level; readonly slot: number };
}
type Place = { readonly level: Level; readonly slot: number; readonly input: string };
const holderOf = ({ tx }: Machines, { name, id }: To) => {
  const { holder } = Result.getOrThrow(ProcessLedger.registration(tx, name));
  return holder?.id === id ? holder : undefined;
};
function levelOf(on: Machines, job: To, parent?: Level["parent"]): Level | undefined {
  const holder = holderOf(on, job);
  const program = holder && on.executable(holder);
  const script = program && scriptStart(program);
  const state = script && savedState(on.tx, "journal/" + holder.journal);
  const launch = holder && Option.getOrUndefined(Schema.decodeUnknownOption(Launch)(holder.args));
  return script && state && launch
    ? { job, script, state, launch, ...(parent ? { parent } : {}) }
    : undefined;
}
const childOf = (level: Level, slot: number) => level.state.children[slot]!;
/** The job inside a step, when the step is a script. */
const inside = (on: Machines, { level, slot }: Place) =>
  scriptStart(level.script.children[slot]!.program)
    ? levelOf(on, childOf(level, slot), { level, slot })
    : undefined;
/** Where a typed input goes, from the job it names down to the step that takes it. */
function route(on: Machines, top: Level, input: string) {
  const places: Place[] = [];
  let at: Level | undefined = top;
  let name = input;
  while (at) {
    const next: { slot: number; input: string } | undefined = at.script.contract.inputs.get(name);
    if (!next) break;
    const place: Place = { level: at, slot: next.slot, input: next.input };
    places.push(place);
    name = next.input;
    at = inside(on, place);
  }
  return places;
}
const aliasAt = ({ level, slot }: Pick<Place, "level" | "slot">) =>
  stepAlias(level.script.contract, slot);
const lower = (text: string) => text.slice(0, 1).toLowerCase() + text.slice(1);
const plural = (n: number, word: string) => n + " " + word + (n === 1 ? "" : "s");

/** Every step this answer can start before a person is asked again, by the script's checked lines and by nothing else. */
function reach(on: Machines, start: Place, asked: string) {
  const steps: (Place & { readonly script: boolean; readonly typed: boolean })[] = [];
  const caps: (Pick<Place, "level" | "slot"> & { route: Inspected["routes"][number] })[] = [];
  const done = new Set<string>();
  const once = (key: string) => !done.has(key) && !!done.add(key);
  const heard = ({ job }: Level, slot: number, event: string) =>
    JSON.stringify([job.id, slot, event]);
  const says = (level: Level, slot: number, event: string): void => {
    if (!once(heard(level, slot, event))) return;
    const { parent, script } = level;
    const lines = script.contract.routes.filter((r) => r.source === slot && r.event === event);
    if (!lines.length && event === "ended" && parent) says(parent.level, parent.slot, event);
    for (const route of lines) {
      if (route.limit && !route.otherwise) caps.push({ level, slot, route });
      if (route.answer) continue;
      if (route.send) takes({ level, ...route.send });
      else if ("event" in route.target && parent)
        says(parent.level, parent.slot, route.target.event.text);
    }
  };
  const takes = (place: Place, typed = false): void => {
    const { level, slot, input } = place;
    if (!once(JSON.stringify(["input", level.job.id, slot, input]))) return;
    // What a line sends to a waiting input is held there, so nothing starts beyond it.
    if (place !== start && waitingAt(level.state, place).some((q) => questionId(q) !== asked))
      return;
    const inner = inside(on, place);
    const next = inner?.script.contract.inputs.get(input);
    steps.push({ level, slot, input, script: !!next, typed });
    if (inner && next) return takes({ level: inner, slot: next.slot, input: next.input }, typed);
    const events = level.script.contract.routes.filter((r) => r.source === slot);
    for (const event of ["ended", ...events.map((r) => r.event)]) says(level, slot, event);
  };
  takes(start, true);
  const refilled = (level: Level, { limit }: Inspected["routes"][number]) =>
    !!limit?.refill && done.has(heard(level, limit.refill.source, limit.refill.event));
  return { steps, caps: caps.map((cap) => ({ ...cap, unknown: refilled(cap.level, cap.route) })) };
}

const money = ({ payer, amount, budget }: Cost) =>
  payer +
  " pays · " +
  (budget
    ? "$" + budget.from + " to $" + budget.to
    : amount === null
      ? "cost not reported"
      : "$" + amount);
const hidden = "This answer can do something you may not see, so you cannot give it.";

/** Everything this answer can do, in the words its person reads, or why nobody can give it yet. */
function effects(
  on: Machines,
  state: State,
  {
    place,
    places,
    question,
    data,
    line,
  }: {
    readonly place: Place;
    readonly places: readonly Place[];
    readonly question: Question;
    readonly data: Schema.Json;
    readonly line: string;
  },
) {
  const { tx, host } = on;
  const readers = readersOf(host.senders);
  const { steps, caps } = reach(on, place, questionId(question));
  const rooms = new Set<string>();
  const texts: string[] = [];
  const costs: Cost[] = [];
  const versions: Schema.Json[] = [];
  let missing: string | undefined;
  let unpaid = false;
  const at = (level: Level, slot: number) => {
    const { room } = holderOf(on, childOf(level, slot)) ?? childOf(level, slot);
    rooms.add(level.job.room).add(room ?? level.job.room);
  };
  at(place.level, asker(place.level, question));
  for (const { level, slot } of places) at(level, slot);
  for (const { level, slot } of caps) at(level, slot);
  for (const { level, slot, input, script, typed } of steps) {
    at(level, slot);
    const step = childOf(level, slot);
    const { declaration, program } = level.script.children[slot]!;
    for (const { role, path, choice } of level.script.contract.uses) {
      const lent = level.launch.borrowed.find((b) => b.role === role);
      if (path[0]?.slot === slot && choice._tag === "outstanding" && lent?._tag === "process")
        rooms.add(lent.to.room);
    }
    const holder = holderOf(on, step);
    versions.push([step.id, holder?.version ?? null, input]);
    if (script) continue;
    const { actions } = Result.getOrThrow(Program.inspect(declaration)).inputs[input]!;
    const says = SchemaAST.resolveAt<string>("description")(declaration.inputs[input]!.ast);
    const alias = aliasAt({ level, slot });
    if (!holder || !on.executable(holder) || scriptStart(program) || (actions.length && !says))
      missing ??= `${alias} does not say what ${input} does. This cannot be answered yet.`;
    if (actions.length) texts.push(`${alias} may ${lower(says ?? "")}`);
    if (!actions.includes("turn")) continue;
    const cost = host.authority?.cost?.(step, input, typed ? data : undefined, tx);
    if (cost?.room) rooms.add(cost.room);
    if (cost) costs.push(cost);
    else unpaid = true;
  }
  const canSee = (room: string) =>
    Result.isSuccess(state.gate.check(room, "read")) &&
    Result.isSuccess(proof(state, room, host.project, host.computer, readers));
  if (![...rooms].every(canSee))
    return { blocked: true, hidden: true, details: [hidden], facts: "hidden" };
  if (unpaid) missing = `The payer and cost are not available yet, so ${line} cannot be answered.`;
  const waiting = heldAt(place.level.state, place);
  const another = waitingAt(place.level.state, place).some(
    (q) => !Equal.equals(q, question) && !answerTo(tx, place.level.job.id, questionId(q)),
  );
  const alias = aliasAt(place);
  const held = !waiting.length
    ? []
    : another
      ? [
          `${plural(waiting.length, "held message")} ${waiting.length === 1 ? "stays" : "stay"}: another question about ${line} is still open.`,
        ]
      : [
          `Then ${alias} also gets ${plural(waiting.length, "held message")}: ${waiting.map((h) => h.origin?.words).join(", ")}.` +
            (costs.length ? " It may start another paid turn." : ""),
        ];
  const rounds = caps.map(({ level, slot, route, unknown }) => {
    const left = level.state.counts.find((c) => c.line === route.line)?.remaining ?? 0;
    return (
      `After ${aliasAt({ level, slot })} ${route.event}: ` +
      (unknown
        ? "how many more tries is not known."
        : `up to ${left} more ${left === 1 ? "try" : "tries"} without asking.`)
    );
  });
  const details = missing
    ? [missing]
    : [...new Set([...costs.map(money), ...texts]), ...rounds, ...held];
  return {
    blocked: !!missing,
    hidden: false,
    details,
    facts: [details, versions, another ? [] : waiting.map((h) => h.local)],
  };
}

const Accepted = Schema.Struct({ _tag: Schema.Literal("accepted"), entry: EntryId });
const Work = Schema.Struct({ data: Schema.JsonObject });
/** The commit a question is about, when the event that asked names one. */
const workOf = ({ trigger }: Question) => {
  const data = Schema.is(Work)(trigger.event) ? trigger.event.data : {};
  const commit = data.commit ?? data.head;
  return typeof commit === "string" ? commit : undefined;
};
const asker = ({ state }: Level, { trigger }: Question) =>
  state.children.findIndex((c) => c.id === trigger.source);
/** What is asked, about what, and who may answer. The question's own id already stands for all of it but the last. */
function header(
  on: Machines,
  state: State,
  to: To,
  { level }: Place,
  question: Question,
  line: string,
): Shown["details"] {
  const starter = starterOf(on.tx, on.host, to);
  const work = workOf(question);
  const { script } = level;
  const heard = heardAs(script.contract, asker(level, question), question.trigger.event);
  const me = on.host.senders[0].actsFor;
  const { humans, keys } = state.project;
  const others = humans.flatMap(({ id }) =>
    id !== me &&
    keys.some((key) => key.human === id && key.state._tag === "in" && key.kind !== "recovery") &&
    allows(state.view, state.grants, `human:${id}`, to.room, "use")
      ? [id]
      : [],
  );
  const people = ["You", ...others];
  const last = people.pop()!;
  return [
    [
      "Answer " + line,
      ...(work ? [work] : []),
      "started by " + (starter?.actsFor ?? "the start file"),
    ].join(" · "),
    "Job " + to.id.slice(0, 8) + " · asked by " + heard.replace(/ (?=[^ ]*$)/u, ", "),
    others.length ? people.join(", ") + " or " + last + " may answer." : "Only you may answer.",
  ];
}

type Shown = {
  readonly id: string;
  readonly line: string;
  readonly details: [string, ...string[]];
};
export type Verdict =
  | { readonly _tag: "confirmationRequired"; readonly question: Shown }
  | {
      readonly _tag: "answerRefused";
      readonly why?: string;
      readonly questions?: readonly [Shown, ...Shown[]];
    };
const refused = (why?: string, questions?: readonly [Shown, ...Shown[]]): Verdict => ({
  _tag: "answerRefused",
  ...(why === undefined ? {} : { why }),
  ...(questions ? { questions } : {}),
});
interface Asked {
  readonly facts: string;
  /** What the person who answers had read. Undefined when nobody answers yet. */
  readonly seen: string | undefined;
  readonly blocked: boolean;
  readonly shown: Shown;
  readonly question: Question;
  readonly places: readonly Place[];
}

/**
 * A script's question to people. `place` puts the message in the job's inbox. Undefined means that no question waits here, so the line is
 * an ordinary send.
 */
export function answerKind<Placed extends Result.Result<unknown, unknown>>(
  on: Machines & { readonly tx: Transaction },
  issuer: Id,
  { name, to, local: id, input, data, question: given }: AnswerRequest,
  /** Only read the question again. Nothing is sent, whatever is true now. */
  look: boolean,
  place: (origin?: typeof Origin.Type) => Placed,
): Kind<Asked, Verdict | Placed | undefined> {
  const { tx, host } = on;
  const line = "@" + name + " " + input;
  const [want, seen] = given?.split(".") ?? [];
  const now = (state: State): Asked | Verdict | undefined => {
    if (Result.isFailure(state.gate.check(to.room, "use"))) return given ? refused() : undefined;
    const { life } = Result.getOrThrow(ProcessLedger.registration(tx, to.name));
    const ended = refused(`@${name} ended. Your notes weren't sent.`);
    if (life.holder?.id !== to.id || life.closing || life.stopping)
      return given ? ended : undefined;
    const top = levelOf(on, to);
    const places = top ? route(on, top, input) : [];
    const won = (question: string) =>
      places.map(({ level }) => answerTo(tx, level.job.id, question)).find((a) => a);
    const depth = places.findIndex((p) => waitingAt(p.level.state, p).length);
    const at = places[depth];
    const open = at
      ? waitingAt(at.level.state, at).filter((question) => !won(questionId(question)))
      : [];
    if (!open.length && !given) return;
    if (!mayAnswer(host.senders)) {
      const agent = host.senders.find(Sender.guards.agent)!;
      return refused(
        given
          ? `${agent.name} may not answer ${line}.`
          : `${line} waits for an answer. Nothing was sent.`,
      );
    }
    if (life.fate._tag !== "live" || !top)
      return refused(`@${name} is restarting. Nothing was sent.`);
    const answer = want && won(want);
    if (answer) {
      const work = answer.work === undefined ? "" : " for " + answer.work;
      return refused(`${answer.senders[0].id} answered ${line}${work}. Your notes weren't sent.`);
    }
    const chosen = open.filter((question) => !want || questionId(question) === want);
    if (!at || !chosen.length) {
      // The job goes on, so the step that asked for this answer is what ended.
      const own = places.find(({ level }) => want?.startsWith(ownerTag(level.job.id)));
      return own ? refused(`${aliasAt(own)} ended. Your notes weren't sent.`) : ended;
    }
    const shape = (question: Question): Asked => {
      const id = questionId(question);
      const { blocked, ...found } = effects(on, state, {
        place: at,
        places,
        question,
        data,
        line,
      });
      const facts = short([to.id, id, found.facts], 16);
      const details: Shown["details"] = found.hidden
        ? [hidden]
        : [...header(on, state, to, at, question, line), ...found.details];
      const shown = { id: id + "." + facts, line, details };
      return { facts, seen, blocked, shown, question, places: places.slice(0, depth + 1) };
    };
    const [first, ...others] = chosen.map(shape);
    return others.length
      ? refused(`${chosen.length} questions take ${line}. Press Tab to choose one.`, [
          first!.shown,
          ...others.map(({ shown }) => shown),
        ])
      : first;
  };
  return {
    now,
    shown: ({ seen, blocked }) => (look || blocked || seen === undefined ? undefined : [seen]),
    display: ({ shown }) => ({ _tag: "confirmationRequired", question: shown }),
    commit: ({ facts, question, places }) => {
      // A question that opens on the way, in a script around the one that asked, holds this message like one of its own lines.
      const placed = place({ by: "line", words: line });
      if (Result.isFailure(placed) || !Schema.is(Accepted)(placed.success)) return placed;
      const { level } = places.at(-1)!;
      const send = { issuer, local: id };
      let arrives = send;
      let turn = Program.DeliveryId.make(placed.success.entry);
      for (const { level, slot } of places.slice(0, -1)) {
        turn = local("input-" + slot, turn);
        arrives = { issuer: level.job.id, local: turn };
      }
      const work = workOf(question);
      const body: typeof Row.Type = {
        question: questionId(question),
        seen: facts,
        owner: level.job,
        input,
        send,
        senders: readersOf(host.senders),
        arrives,
        ...(work === undefined ? {} : { work }),
      };
      const saved = tx.append(stream, keyOf(level.job.id, body.question), { type, body });
      if (Result.isFailure(saved)) throw saved.failure;
      return placed;
    },
  };
}
