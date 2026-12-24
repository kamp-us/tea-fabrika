import { expect } from "@effect/vitest";
import { type Reply, Step } from "@kalfa/fabsh";
import { AgentId, AgentName, Change, type HumanId, ProjectId, Sender } from "@kalfa/identity";
import { RoomId } from "@kalfa/kernel";
import { EntryId, Ledger, RemoteLedger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { type Array, Context, Effect, Layer, Schedule, Schema } from "effect";

import { agentRooms } from "./AgentRoom.ts";
import { connect, type Link } from "./Connection.ts";
import { controls } from "./Control.ts";
import type { Fabsh } from "./Fabsh.ts";
import { projectHost } from "./Gateway.ts";
import { none } from "./Given.test-support.ts";
import { Script, SendDoor, Tree } from "./index.ts";
import { appendChecked } from "./JobAdmission.ts";
import { mentionInstaller, type MentionTarget } from "./MentionAccess.ts";
import { recovery } from "./Mentions.ts";
import { delivery, started } from "./node.test-support.ts";
import { install, native, root as pack, script } from "./Pack.test-support.ts";
import { roomName } from "./Pause.ts";
import { memoryContent } from "./PostContent.ts";
import { projectPosts } from "./Posts.ts";
import { laptop } from "./Project.test-support.ts";
import { all } from "./Removal.test-support.ts";
import { facts, mailOf } from "./RoomFlow.test-support.ts";
import { roomHost, shared } from "./RoomFlow.ts";
import { place as laptopPlace, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import { PostAttempt } from "./RoutingLedger.ts";
import { id, read } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { fixture } from "./Tree.test-support.ts";
import { installation } from "./Versions.ts";
import { stamped } from "./Writers.ts";

const { to: Destination, send } = ProcessLedger.Addressed.fields;
export type To = typeof Destination.Type;
const watch = {
  role: "changes",
  path: ["watch"],
  operation: "watch",
  version: "1",
  input: Schema.Int,
  answer: Schema.Int,
  events: {},
} as const;
class Watch extends Context.Service<Watch, Program.Provider<typeof watch>>()("names-test/watch") {}

const Start = Schema.Struct({ _tag: Schema.Literal("start") });
const go = Schema.Struct({}).annotate({ actions: [] });
/** One program for a step, an agent and an installer's process, so only the order tells them apart. Every way to name fits it. */
export const bot = Program.make("bot", {
  args: {
    agent: Schema.optionalKey(Schema.String),
    by: Schema.optionalKey(Program.ActorName),
    also: Schema.optionalKey(Program.ActorName),
    helper: Schema.optionalKey(Step),
  },
  inputs: {
    note: go,
    quit: go,
    ask: Schema.Struct({ who: Program.ActorName, helper: Schema.optionalKey(Step) }).annotate({
      actions: [],
    }),
    // The project saves a connection under this tag too, so the name alone must not make this input one.
    edge: Schema.Struct({ who: Program.ActorName }).annotate({ actions: [] }),
    mention: Schema.Struct({
      project: ProjectId,
      room: RoomId,
      post: send,
      content: Schema.String,
    }).annotate({ actions: [] }),
  },
  outputs: {},
  events: { told: Schema.Struct({}), left: Schema.Struct({}).annotate({ final: true }) },
  startup: { actions: [] },
  needs: [],
  provides: [watch],
});
const taker = Program.make("taker", {
  args: {},
  inputs: { go },
  outputs: {},
  events: {},
  startup: { actions: [] },
  needs: [{ service: Watch, contract: watch }] as const,
});
export const implementation = Program.implement(bot, {
  inputs: {
    note: () => Effect.void,
    quit: () => Program.emit(bot, "left", {}),
    ask: () => Effect.void,
    edge: () => Effect.void,
    mention: () => Effect.void,
  },
});
const scripts = {
  /** Takes a process for a role. */
  given: "from . use taker\nuse @own\ninputs go p.go\ntaker with { changes: @own } as p",
  /** Leaves a role to its caller, or to the project's process of that name, which none can have. */
  loose: "from . use taker\nuse @Own\ninputs go p.go\ntaker with { changes: @Own } as p",
  /** Hands an argument on to its step. */
  relay:
    "from . use bot\nargs --planner bot.by\ninputs note p.note\noutputs over {}\nbot --by $planner as p\n@p: told -> over!\n@p: left -> over!",
};
const imports = "from /packs/sample use bot, given, relay, loose";

/**
 * How a person's agent can stand. `live`, `down` and `replaced` can be reached: one that is down keeps its name and may come back. One that
 * only joined, that `ended`, that is `stopping` while it still has its name, or that was started before agents were
 * registered is here and cannot be reached.
 */
export const states = [
  "none",
  "live",
  "down",
  "joined",
  "stopping",
  "unregistered",
  "ended",
  "left",
  "replaced",
] as const;
export type State = (typeof states)[number];

/** A project with two people, a room they share and one program that can be a step, an agent or an installer's process. */
export const lab = Effect.fnUntraced(function* (draw: Parameters<typeof fixture>[0]) {
  const built = yield* install(draw, [
    native("bot", { declaration: bot, implementation }),
    native("taker", {
      declaration: taker,
      implementation: Program.implement(taker, { inputs: { go: () => Effect.void } }),
    }),
    ...Object.entries(scripts).map(([name, text]) => script(name, text)),
  ]);
  const plans = new Map<string, Effect.Success<ReturnType<typeof Script.prepare>>>();
  for (const name of Object.keys(scripts))
    plans.set(
      name,
      yield* Script.prepare(built.pack, pack, name).pipe(Effect.provideService(Tree, built.tree)),
    );
  const programs: readonly Program.Any[] = [
    ...new Set([...plans.values()].flatMap((plan) => plan.programs)),
  ];
  const versions = new Map([...plans.values()].flatMap((plan) => [...plan.versions]));
  const known = installation(
    [...programs, shared.program],
    new Map(versions).set(shared.program, shared.version),
  );
  const f = yield* fixture(draw, [...programs, shared.program], undefined, known.resolve);
  for (const change of built.pack.changes) yield* f.change(change);
  yield* f.add("public", f.room, f.name);
  const program = programs.find((one) => Program.binding(one).name === pack + "/bot")!;
  const version = versions.get(program)!;
  const computer = { _tag: "project", project: f.project, place: f.computer } as const;
  const root = id();
  const raw = Context.make(Ledger, f.ledger);
  const { runner } = yield* stamped(raw, [f.host]);
  const targets: MentionTarget[] = [];
  const mentions = mentionInstaller(targets);
  const rooms = roomHost(
    { build: undefined, computer, programs, versions, mentions },
    runner,
    root,
    raw,
  );
  const content = memoryContent();
  const tops = new Map<string, NonNullable<ReturnType<NonNullable<Fabsh["top"]>>>>();
  const options: Fabsh = {
    packs: new Map([["sample", built.pack]]),
    script: ({ name }) => Effect.succeed(plans.get(name)!.declaration),
    top: (name) => tops.get(name),
  };
  const origin = { _tag: "project", project: f.project, root } as const;
  /** A prompt and the posts of these senders, on the project itself. */
  const connected = Effect.fnUntraced(function* (
    senders: Array.NonEmptyReadonlyArray<Sender>,
    path = f.path,
  ) {
    const own = (yield* stamped(raw, senders)).runner;
    const { client } = projectPosts(own, f.computer, origin, senders, content, options, rooms);
    const p = commands(
      own,
      computer,
      senders,
      rooms.programs,
      root,
      raw,
      rooms,
      rooms.executable,
      () => client,
      yield* controls(computer, senders),
    );
    const { sendDoor } = yield* f.bind(senders);
    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.provideService(SendDoor, sendDoor));
    const { line } = yield* run(p.fabsh(options).prompt(path));
    yield* line(imports);
    /** Post the words, and say whom each name meant and what came of it. */
    const post = Effect.fnUntraced(function* (words: string) {
      const opened = yield* run(client.open(path));
      yield* run(client.submit(opened, delivery(crypto.randomUUID()), words));
      const { request } = Schema.decodeUnknownSync(Schema.Struct({ request: PostAttempt }))(
        (yield* read(f.ledger, "os/post-decisions")).at(-1)!.body,
      );
      const { recover } = recovery(f.ledger, computer, root, content, rooms, [f.host]);
      return yield* Effect.forEach(request.mentions, ({ send, target }) =>
        Effect.map(recover(request.send, send), (result) => ({
          to: target._tag === "found" ? target.to : undefined,
          result,
        })),
      );
    });
    return {
      p,
      run,
      line,
      post,
      host: run(Effect.flatMap(client.open(f.path), (pin) => p.prepare(options, f.path, pin))),
    };
  });
  const host = yield* connected([f.host]);
  const supplies = {
    ...none,
    // A script reads its file as one person, and here the scripts are started by this one.
    installer: Context.make(Tree, yield* f.browser([f.guest])).pipe(
      Context.add(Watch, { contract: watch, call: Effect.succeed }),
    ),
  };
  const registry = yield* rooms
    .recover(host.p.sendFrom, host.p.scripts, supplies)
    .pipe(
      Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
      Effect.provideService(RemoteLedger, runner),
    );
  const caller = { name: "root", pid: Process.Pid.make("root") };
  const place = Effect.fnUntraced(function* (name: string, room: string) {
    const child = { name: Process.Name.make(name), program, version, room, args: {} };
    const answer = yield* registry.start(child as never, { root, caller, id: id() });
    const { id: process, pid } = started(answer);
    const to: To = { name: child.name, id: process, computer: f.computer, room };
    return { to, pid };
  });
  /** A process that the installer started and gave a name. */
  const offer = Effect.fnUntraced(function* (name: string, room = "public") {
    const { to } = yield* place("top/" + name, room);
    tops.set(name, { to, registration: pack + "/bot", version, declaration: bot });
    return to;
  });
  const people = {
    ada: { human: f.owner, key: f.device, command: f.host },
    noor: { human: f.member, key: f.other, command: f.guest },
  };
  type Person = { readonly human: HumanId; readonly key: typeof f.device };
  const end = (to: To) =>
    registry.terminateChild({ name: to.name, id: to.id! }, { root, caller, id: "end-" + to.id });
  const join = Effect.fnUntraced(function* (person: Person, name: string) {
    const item = { id: AgentId.make("agent-" + id()), name: AgentName.make(name) };
    yield* f.submit(Change.Joined.make({ project: f.project, agent: item }), person.key);
    return Sender.cases.agent.make({ ...item, actsFor: person.human });
  });
  const live = Effect.fnUntraced(function* (
    agent: typeof Sender.cases.agent.Type,
    registered = true,
  ) {
    const room = yield* agentRooms(f.ledger, { project: f.project, sender: f.host })(agent.id);
    const process = Process.Name.make(agent.actsFor + "/" + agent.name);
    if (registered) {
      const scope = { _tag: "agent", agent, room, requires: [] } as const;
      targets.splice(0, targets.length, { name: process, room, program, scope });
    }
    return yield* place(process, room);
  });
  const leave = (person: Person, agent: AgentId) =>
    f.submit(Change.Left.make({ project: f.project, agent }), person.key);
  /** Put a person's agent in the project the way this state says. Answers the process that a name reaches. */
  const agent = Effect.fnUntraced(function* (person: Person, name: string, state: State) {
    if (state === "none") return;
    const first = yield* join(person, name);
    if (state === "joined") return;
    const { to, pid } = yield* live(first, state !== "unregistered");
    if (state === "unregistered") return;
    if (state === "live") return to;
    if (state === "down") {
      const body = { _tag: "exited", pid, down: true, reason: { _tag: "defect", class: "Stop" } };
      yield* runner.append(ProcessLedger.streamOf(to.name), EntryId.make(id()), {
        type: "exited",
        body,
      });
      return to;
    }
    if (state === "stopping") {
      // The row that a person's stop writes first. Its host has not ended the process yet.
      const entry = {
        type: "stopping",
        body: { _tag: "stopping", process: to.name, id: to.id, operation: "stop" },
      };
      const key = EntryId.make("stopping:" + to.id);
      const identity = { _tag: "stamped", senders: [f.host] };
      yield* runner.transaction((tx) =>
        appendChecked(
          runner,
          tx,
          ProcessLedger.streamOf(to.name),
          key,
          entry,
          identity,
          () => true,
        ),
      );
      return;
    }
    yield* end(to);
    if (state === "ended") return;
    yield* leave(person, first.id);
    if (state === "left") return;
    return (yield* live(yield* join(person, name))).to;
  });
  /** What each job was started with, oldest first. */
  const jobs = Effect.map(facts(f.ledger), (rows) =>
    rows.map((row) => row.body).filter(Schema.is(ProcessLedger.Starting)),
  );
  /** The same, once every accepted line has its answer and every script has started its step. */
  const settled = Effect.repeat(
    Effect.gen(function* () {
      const [mail, answers, found] = yield* Effect.all([
        read(f.ledger, "inbox/" + roomName(f.room)),
        read(f.ledger, "os/steps"),
        jobs,
      ]);
      const asked = mail.map(mailOf).filter(({ message }) => Schema.is(Start)(message));
      const scripts = found.filter(({ program }) => /\/(?:relay|given)$/u.test(program));
      const steps = found.filter(({ process }) => process.startsWith("flow/"));
      const up = (yield* facts(f.ledger)).filter(({ type }) => type === "started");
      return {
        found,
        done:
          asked.length === answers.length &&
          scripts.length === steps.length &&
          up.length === found.length,
      };
    }),
    { until: ({ done }) => done },
  ).pipe(Effect.map(({ found }) => found));
  /** A started step of the room. */
  const step = Effect.fnUntraced(function* (name: string) {
    expect(yield* host.line("bot as " + name)).toMatchObject({ _tag: "accepted" });
    // Only this one: a script that was given a process that is down waits for it, so not everything settles.
    const own = "/" + Buffer.from(name).toString("hex");
    yield* Effect.repeat(facts(f.ledger), {
      until: (rows) =>
        rows.some(
          ({ type, stream }) =>
            type === "started" && stream.startsWith("processes/steps/") && stream.endsWith(own),
        ),
      schedule: Schedule.spaced("5 millis"),
    });
    const found = yield* rooms.local(f.room, name);
    return found!.to;
  });
  /** End a step of the room by its own word, and wait until its name is free. */
  const quit = Effect.fnUntraced(function* (name: string) {
    expect(yield* host.line("@" + name + " quit")).toMatchObject({ _tag: "accepted" });
    yield* Effect.repeat(rooms.last(f.room, name), {
      until: (gone) => gone !== undefined,
      schedule: Schedule.spaced("5 millis"),
    });
  });
  /** The prompt of a laptop of this person that joined the project over a wire in memory. */
  const joined = Effect.fnUntraced(function* (
    person: Person,
    /** What the laptop and the project say to each other, changed on the way. */
    between: (exchange: Link["exchange"]) => Link["exchange"] = (exchange) => exchange,
    path = f.path,
  ) {
    const project = yield* projectHost(f.ledger, computer, root, rooms.programs, {
      rooms,
      options,
    });
    const { home, ledger } = yield* laptop(person.human);
    const prepared = yield* home.prepare(f.project, person.human, person.key);
    const binding = yield* project.register(prepared);
    const link = yield* connect(yield* wire(project), prepared, yield* home.signer(prepared));
    const senders = [binding.sender] as const;
    const at = { project: f.project, place: laptopPlace };
    const calls = routing({
      ledger,
      computer: at,
      root: binding.issuer,
      binding,
      programs: [],
      senders,
    });
    const over = { ...link, exchange: between(link.exchange) };
    const p = commands(ledger, at, senders, [], binding.issuer);
    const run = Effect.provideService(SendDoor, calls.door);
    const opened = yield* p
      .fabsh({ remote: calls.remote(over) })
      .prompt(path)
      .pipe(run);
    const line: typeof opened.line = (...typed) => opened.line(...typed).pipe(run);
    yield* line(imports);
    return { line, sync: calls.sync(over).pipe(run) };
  });
  // `first` speaks and `base` hears, so no line of `ways` closes a loop with another.
  yield* step("first");
  return {
    ...f,
    root,
    rooms,
    people,
    connected,
    offer,
    /** Another name for a process of the installer. */
    alias: (name: string, to: To) =>
      Effect.sync(() => tops.set(name, { ...tops.get(to.name.slice("top/".length))!, to })),
    /** A job of the shared room that the project started under this name, as a start file does. */
    job: (name: string) => Effect.map(place(name, f.room), ({ to }) => to),
    agent,
    join,
    live: (agent: typeof Sender.cases.agent.Type) => Effect.map(live(agent), ({ to }) => to),
    leave,
    step,
    quit,
    end,
    joined,
    /** Every row the project has, but for what a running job saves by itself: its journal, and that it took a message. */
    rows: Effect.map(all(f.ledger), (rows) =>
      rows.filter(({ stream }) => !stream.startsWith("journal/") && stream !== "os/takes"),
    ),
    jobs,
    settled,
    /** The agent that runs as this process. */
    agentOf: (to: To) => {
      const target = targets.find(({ name }) => name === to.name);
      return target?.scope._tag === "agent"
        ? Effect.succeed(target.scope.agent)
        : Effect.die(new Error("no agent " + to.name));
    },
  };
});
export type Lab = Effect.Success<ReturnType<typeof lab>>;

export const words = {
  named: (name: string) => `No @${name} here. Check the name and try again.`,
  job: "No such job in this room. Check the name and try again.",
};
const Mail = Schema.Struct({ message: Schema.Json, to: Destination });
type At = readonly (string | number)[];
interface Way {
  readonly line: (name: string) => string;
  /** Where the accepted line keeps the id of the process it meant. */
  readonly at: At;
  readonly no: (name: string) => string;
}
const { named } = words;
const job = () => words.job;
const args = ["message", "start", "args"];
/** Every way a line can name a process. `@base` is another step of the room. */
export const ways: Readonly<Record<string, Way>> = {
  input: { line: (n) => `@${n} note`, at: ["to", "id"], no: job },
  from: { line: (n) => `@${n}: told -> @base.note`, at: ["message", "from", "id"], no: job },
  to: { line: (n) => `@first: told -> @${n}.note`, at: ["message", "to", "id"], no: job },
  refill: {
    line: (n) => `@first: told -> @base.note max 2 per @${n}: told then -> @base.note`,
    at: ["message", "cap", "refill", "id"],
    no: job,
  },
  with: {
    line: (n) => `given with { own: @${n} }`,
    at: ["message", "start", "bindings", 0, "to", "id"],
    no: named,
  },
  argument: { line: (n) => `bot --by @${n}`, at: [...args, "by", "to", "id"], no: named },
  "script argument": {
    line: (n) => `relay --planner @${n}`,
    at: [...args, "planner", "to", "id"],
    no: named,
  },
  "argument inside": {
    line: (n) => `bot --helper (bot --by @${n})`,
    at: [...args, "helper", "args", "by", "to", "id"],
    no: named,
  },
  "input argument": {
    line: (n) => `@base ask --who @${n}`,
    at: ["message", "data", "who", "to", "id"],
    no: named,
  },
  "input argument of an input named edge": {
    line: (n) => `@base edge --who @${n}`,
    at: ["message", "data", "who", "to", "id"],
    no: named,
  },
  "input argument inside": {
    line: (n) => `@base ask --who @base --helper (bot --by @${n})`,
    at: ["message", "data", "helper", "args", "by", "to", "id"],
    no: named,
  },
};
/** What the person reads, or the id of the process that the accepted line keeps. */
export const meant = Effect.fnUntraced(function* (f: Lab, reply: Reply, at: At) {
  if (reply._tag === "refused") return reply.fault.explanation;
  if (reply._tag !== "accepted") return reply._tag;
  const row = (yield* read(f.ledger, reply.stream)).find((entry) => entry.id === reply.entry);
  const mail: unknown = Schema.decodeUnknownSync(Mail)(row!.body);
  return at.reduce<unknown>((value, key) => (value as Record<string, unknown>)?.[key], mail);
});
