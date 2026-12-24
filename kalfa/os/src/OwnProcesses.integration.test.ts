// Ticket 4432 on an opened project: real SQLite, `setUp` and then `openWith`, as `kalfa project serve` joins them. Every
// member may use the project's own processes in `/etc` and `/packs`. Using one gives no control of it and starts no job there.
// The expected answers are the tables below, written from the owner's decision. The permission model is never asked.
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Change, HumanId, ProjectId, Sender } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { Door, type PauseRequest, TreeRefused } from "@kalfa/kernel";
import { EntryId, Ledger, LedgerMiddleware, Revision } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process, Program, Tool } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { ConnectWait } from "@kalfa/transport";
import {
  Arbitrary,
  type Array as Arrays,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Predicate,
  Result,
  Schedule,
  Schema,
  Scope,
  Stream,
} from "effect";

import { actions, approve } from "./AccessFile.test-support.ts";
import { approvals } from "./Control.test-support.ts";
import { controls as controlsOf } from "./Control.ts";
import { guardFor } from "./Execution.ts";
import { status } from "./Fabsh.test-support.ts";
import { settings } from "./HostSettings.ts";
import { Script, SendDoor, Tree } from "./index.ts";
import { copy, delivery, fileOf, loopback, scratch, seed, waitFor } from "./node.test-support.ts";
import { Computer, openWith, prepare as personal, setUp } from "./node.ts";
import { build, limits, native, script, version } from "./Pack.test-support.ts";
import { roomName } from "./Pause.ts";
import { decide, Input } from "./programs/Flow.ts";
import { prepare, withoutActions } from "./Project.ts";
import { lab as binding, line as withLine } from "./PromptBinding.test-support.ts";
import { decisions, programFor } from "./RoomFlow.test-support.ts";
import { shared } from "./RoomFlow.ts";
import { childName } from "./ScriptRunner.ts";
import { id, read } from "./Send.test-support.ts";
import { refusals, type ScriptHost } from "./Send.ts";
import { prepareStartup } from "./StartFile.ts";
import { depth, draws, fixture } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

/** Every member in a room of the project's own: they see it and use what runs there, and change nothing. */
const own = { read: true, write: false, use: true };
/** A room of the system that nobody uses. */
const system = { read: true, write: false, use: false };
/** A room with access of its own gets nothing from the room above it. */
const closed = { read: false, write: false, use: false };
const everything = { read: true, write: true, use: true };
const people = ["project", "member", "agent"] as const;
type Person = (typeof people)[number];
/** What an allowed control answers at a prompt. A pause and a resume end nothing. */
const allowed = { pause: "accepted", resume: "accepted", stop: "ending", kill: "ending" } as const;
type Action = (typeof actions)[number];
const lineFor = (action: Action, name: string) =>
  `${action} @${name}${allowed[action] === "ending" ? " --yes" : ""}`;
const controls = Arbitrary.schema(Schema.Record(Schema.Literals(actions), Schema.Boolean));
const all = { pause: true, resume: true, stop: true, kill: true };
const none = { pause: false, resume: false, stop: false, kill: false };

const accessText = (given: Readonly<Record<Action, boolean>>, scripted: boolean) =>
  [
    "[access]",
    'repository = "acme/shop"',
    "roles = []",
    "rooms = []",
    scripted
      ? 'relationships = [{ subject = "program:sample/chain", relation = "step_runner", object = "steps:sample/chain" }]'
      : "relationships = []",
    `controls = { ${actions.map((a) => `${a} = "${given[a] ? "allow" : "deny"}"`).join(", ")} }`,
  ].join("\n");

/** The project's own service: a program that the start file starts. It keeps what it hears, and who sent it. */
const worker = (got: unknown[], name = "worker") => {
  const declaration = Program.make(name, {
    args: {},
    inputs: { accept: Schema.Int.annotate({ actions: [] }) },
    outputs: {},
    events: {},
    startup: { actions: [] },
    needs: [],
  });
  const implementation = Program.implement(declaration, {
    inputs: {
      accept: (n: number) =>
        Effect.gen(function* () {
          const { metadata } = yield* Program.Step;
          got.push({ n, identity: metadata.identity });
        }),
    },
  });
  return { declaration, implementation };
};
const startFile = "from /packs/sample use worker\nsummon worker as one\n";
/** The same, with a service in `/etc`, one in a room inside the pack, and one that starts a child where it is told. */
const everywhereFile = [
  startFile.trim(),
  "from /etc use keeper",
  "summon keeper as config",
  "from /packs/sample/inner use deep",
  "summon deep as two",
  "from /packs/sample use spawner",
  "summon spawner as three",
  "",
].join("\n");

/** A program that starts `far` in the room its message names. No start file can install a program in `/packs` itself. */
const spawner = (far: Program.Any, made: unknown[]) => {
  const declaration = Program.make("spawner", {
    args: {},
    inputs: { go: Schema.String.annotate({ actions: [] }) },
    outputs: {},
    events: {},
    startup: { actions: [] },
    needs: [],
  });
  const goes = Effect.fnUntraced(function* (room: string) {
    const child = { name: Process.Name.make("far"), program: far, room };
    made.push(...Option.getOrThrow(yield* Process.startChildren([child])));
  });
  const implementation = Program.implement(declaration, {
    // A declared program's types do not let a step start a process. The host gives it what that takes.
    inputs: { go: (room) => goes(room) as Effect.Effect<void> },
  });
  return { declaration, implementation };
};

/** How a job goes on by itself after a message. */
const ways = ["timer", "tool", "process"] as const;

/**
 * A program at `/bin/hold`. A job takes its message and then waits for `release`, and only then sets its timer, calls its
 * tool or starts a process of its own.
 */
const holding = Effect.fnUntraced(function* () {
  const did: string[] = [];
  const waiting: string[] = [];
  const release = yield* Deferred.make<void>();
  const leaf = Program.make("leaf").pipe(Program.inputs(Schema.Int, () => Effect.void));
  const note = Tool.make("note", {
    parameters: Schema.Int,
    success: Schema.Void,
    execute: () => Effect.void,
  });
  const declaration = Program.make("hold", {
    args: {},
    inputs: {
      go: Schema.Struct({ by: Schema.Literals(ways), room: Schema.String }).annotate({
        actions: [],
      }),
    },
    outputs: {},
    events: {},
    startup: { actions: [] },
    needs: [],
  });
  const goes = Effect.fnUntraced(function* (by: (typeof ways)[number], room: string) {
    waiting.push(by);
    yield* Deferred.await(release);
    if (by === "timer") return void (yield* Process.startTimer(0));
    if (by === "tool") {
      const called = yield* Effect.exit(note(1));
      return void did.push(Exit.isSuccess(called) ? "tool ran" : "tool refused");
    }
    const child = { name: Process.Name.make("leaf"), program: leaf, room };
    // A start that is refused fails the call.
    const placed = yield* Effect.exit(Process.startChildren([child]));
    const started = Exit.isSuccess(placed) && Option.isSome(placed.value);
    did.push(started ? "process placed" : "process refused");
  });
  const implementation = Program.implement(declaration, {
    inputs: {
      // A declared program's types do not let a step start a process. The host gives it what that takes.
      go: ({ by, room }) => goes(by, room) as Effect.Effect<void>,
    },
    timeout: () => Effect.sync(() => void did.push("timer woke")),
  });
  const program = Result.getOrThrow(
    Program.bind({ declaration, implementation }, { name: "/bin/hold" }),
  );
  return { declaration, program, leaf, did, waiting, release };
});

/**
 * What a test adds to the project: the program at `/bin/hold`, a script and a starting service in the pack, or a
 * process of the start file in every room of the project's own.
 */
interface Extra {
  readonly held?: Effect.Success<ReturnType<typeof holding>>;
  readonly scripted?: boolean;
  readonly everywhere?: boolean;
}

const Step = Schema.Struct({ result: Schema.Struct({ to: ProcessLedger.Addressed.fields.to }) });
type Ref = typeof ProcessLedger.Addressed.Type.to;

/** A project on disk with a member, their agent, a pack, a start file and an approved file with these controls. */
const project = Effect.fnUntraced(function* (
  draw: { id: number; word: number; order: boolean },
  given: Readonly<Record<Action, boolean>> = all,
  { held, scripted = false, everywhere = false }: Extra = {},
) {
  const ci = yield* programFor(Effect.void);
  const f = yield* fixture(draw);
  const helper = yield* f.summon;
  const chains: Record<Person, Arrays.NonEmptyReadonlyArray<Sender>> = {
    project: [f.host],
    member: [f.guest],
    agent: [helper],
  };
  const release = version(draw.word + 1);
  const got: unknown[] = [];
  const native1 = native("worker", worker(got), version(1));
  const restart = ProcessLedger.restartAfter([10]);
  const far = Result.getOrThrow(Program.bind(worker(got, "far"), { name: "/bin/far" }));
  const made: { name: typeof Process.Name.Type; id: typeof Process.Id.Type }[] = [];
  let ready;
  if (everywhere) {
    const pack = yield* build([
      native1,
      native("inner/deep", worker(got, "deep"), version(1_000_001)),
      native("spawner", spawner(far, made), version(1_000_002)),
    ]);
    // A program of `/etc` is the host's own, as `/etc/config` is.
    const id = version(1_000_003);
    const keeper = native("keeper", worker(got, "keeper"), id);
    const added = {
      _tag: "added",
      parent: "etc",
      entry: { kind: "program", name: "keeper", id },
    } as const;
    const installation = yield* prepareStartup({
      packs: [pack],
      changes: [added],
      direct: [{ room: "etc", path: "/etc/keeper", version: id, load: keeper.load }],
      restart,
    });
    const changes = [added, ...pack.changes];
    for (const change of changes) yield* f.change(change);
    ready = { installation, changes };
  } else if (!scripted) {
    ready = yield* prepare(
      { packs: [{ name: "sample", files: [native1], documents: [] }], hosts: [] },
      limits(),
    );
    for (const change of ready.changes) yield* f.change(change);
  } else {
    // No host loads a pack's scripts for its start file yet, so this one is loaded as a host that did would.
    const pack = yield* build([
      native1,
      script("chain", "from . use worker\ninputs accept w.accept\nworker as w"),
    ]);
    for (const change of pack.changes) yield* f.change(change);
    // The script reads its sources as the project's person, who starts it, from the project's own saved history.
    const load = Effect.fnUntraced(function* (ledger: Ledger["Service"]) {
      const { tree } = yield* f.bind([f.host], ledger);
      return yield* prepareStartup({
        packs: [pack],
        changes: [],
        direct: [],
        restart,
        script: () =>
          Script.prepare(pack, "/packs/sample", "chain").pipe(
            Effect.provideService(Tree, tree),
            Effect.orDie,
          ),
      });
    });
    ready = { load, changes: pack.changes };
  }
  const pack = ready.changes.find((change) => change.parent === "packs")!.entry.id;
  // A pack with a program in `inner` brings that room itself.
  const brought = ready.changes.find(
    ({ parent, entry }) => parent === pack && entry.name === "inner",
  );
  const inner = brought?.entry.id ?? "inner";
  if (!brought) yield* f.add(pack, "inner", "inner");
  yield* f.add(pack, "closed", "closed", "own");
  yield* f.change({
    _tag: "added",
    parent: "bin",
    entry: { kind: "program", id: release, name: "ci" },
  });
  const rooms = [
    { id: "etc", path: "/etc" },
    { id: "packs", path: "/packs" },
    { id: pack, path: "/packs/sample" },
    { id: inner, path: "/packs/sample/inner" },
  ];
  const machine = Computer.cases.project.make({ project: f.project, place: f.computer });
  const file = yield* fileOf;
  const home = yield* scratch;
  const book = approvals();
  yield* Effect.scoped(
    openWith({ file, computer: machine, senders: [f.host], programs: [ci.program] }, () =>
      Effect.succeed(Context.empty()),
    ),
  );
  yield* seed(file, f.ledger);
  const installation =
    "load" in ready
      ? yield* Effect.scoped(
          Effect.gen(function* () {
            let saved: Ledger["Service"] | undefined;
            yield* openWith(
              { file, computer: machine, senders: [f.host], programs: [] },
              (host) => {
                saved = host.ledger;
                return Effect.succeed(Context.empty());
              },
            );
            return yield* ready.load(saved!);
          }),
        )
      : ready.installation;
  let revision = 0;
  const set = (controls: Readonly<Record<Action, boolean>>) =>
    setUp({
      file,
      computer: machine,
      sender: f.host,
      approved: approve(accessText(controls, scripted), ++revision),
      installed: ready.changes,
    });
  let access = yield* set(given);
  const approveControls = Effect.fnUntraced(function* (
    controls: Readonly<Record<Action, boolean>>,
  ) {
    access = yield* set(controls);
  });
  const direct = new Map<
    string,
    { room: string; version: typeof release; declaration: Program.Declaration }
  >([[ci.registration, { room: "bin", version: release, declaration: ci.declaration }]]);
  const releases = new Map<Program.Any, typeof release>([[ci.program, release]]);
  if (held) {
    const next = version(draw.word + 2);
    yield* f.change({
      _tag: "added",
      parent: "bin",
      entry: { kind: "program", id: next, name: "hold" },
    });
    direct.set("/bin/hold", { room: "bin", version: next, declaration: held.declaration });
    releases.set(held.program, next);
  }
  const open = Effect.fnUntraced(function* (
    chain: Arrays.NonEmptyReadonlyArray<Sender>,
    flow: typeof shared = shared,
  ) {
    let ledger: Ledger["Service"] | undefined;
    const runner = yield* openWith(
      {
        file,
        computer: machine,
        access,
        senders: chain,
        programs: [...releases.keys(), ...(held ? [held.leaf] : []), ...(everywhere ? [far] : [])],
        flow,
        versions: releases,
        authority: book.authority,
        authorityHome: home,
        // What a joined laptop's prompt may import.
        shell: { direct },
        startup: { installation, grants: withoutActions },
      },
      (host) => {
        ledger = host.ledger;
        // A script reads the project's tree as it runs. A host that ran one for its start file would give it that.
        return scripted
          ? Layer.build(
              Tree.layer({ project: f.project, computer: f.computer, senders: [f.host] }),
            ).pipe(Effect.provideService(Ledger, host.ledger))
          : Effect.succeed(Context.empty());
      },
    );
    const bound = yield* Effect.all({ tree: Tree, door: Door, send: SendDoor }).pipe(
      Effect.provide(Tree.layer({ project: f.project, computer: f.computer, senders: chain })),
      Effect.provideService(Ledger, ledger!),
    );
    const ask = Effect.provideService(SendDoor, bound.send);
    const prompt = Effect.fnUntraced(function* (path: string, confirm?: Effect.Effect<"ready">) {
      const made = yield* ask(
        runner.fabsh({ direct, ...(confirm ? { confirm: () => confirm } : {}) }).prompt(path),
      );
      return (line: string, key?: string) =>
        ask(made.line(line, key === undefined ? undefined : delivery(key)));
    });
    return { ...bound, runner, ledger: ledger!, ask, prompt };
  });
  /** Starts or reports the start file's service. Its room is the pack's room. */
  const start = Effect.fnUntraced(function* (opened: Effect.Success<ReturnType<typeof open>>) {
    const [report] = yield* opened.ask(opened.runner.startup!.deploySource(startFile));
    const actual = report!.actual!;
    yield* Effect.repeat(opened.runner.whereis(actual.name), { until: Option.isSome });
    const to: Ref = { name: actual.name, id: actual.id, room: pack, computer: f.computer };
    return { status: report!.status, to };
  });
  /**
   * A process of the start file in each room of the project's own, by that room's id. The one in `/packs` itself is a
   * child of one, since nothing is installed there.
   */
  const own = Effect.fnUntraced(function* () {
    const opened = yield* open(chains.project);
    const reports = yield* opened.ask(opened.runner.startup!.deploySource(everywhereFile));
    const running = new Map<string, { to: Ref; name: string }>();
    for (const report of reports) {
      const { name, id } = report.actual!;
      yield* Effect.repeat(opened.runner.whereis(name), { until: Option.isSome });
      running.set(name, { to: { name, id, room: pack, computer: f.computer }, name });
    }
    const place = (alias: string, room: string) => {
      const found = running.get(alias)!;
      return [room, { ...found, to: { ...found.to, room } }] as const;
    };
    const spawn = { _tag: "go", data: "packs" };
    expect(
      yield* opened.ask(opened.runner.submit(running.get("three")!.to, delivery("spawn"), spawn)),
    ).toMatchObject({ _tag: "accepted" });
    yield* waitFor(() => made.length > 0);
    const child = { ...made[0]!, room: "packs", computer: f.computer };
    return new Map([
      place("config", "etc"),
      ["packs", { to: child, name: "far" }] as const,
      place("one", pack),
      place("two", inner),
    ]);
  }, Effect.scoped);
  /** Sends a process this number, and waits until it hears it from these senders. */
  const hears = Effect.fnUntraced(function* (
    opened: Effect.Success<ReturnType<typeof open>>,
    to: Ref,
    n: number,
    chain: readonly Sender[],
  ) {
    const message = { _tag: "accept", data: n };
    expect(
      yield* opened.ask(opened.runner.submit(to, delivery("work" + n), message)),
      `${to.name} ${n}`,
    ).toMatchObject({ _tag: "accepted" });
    const said = (value: unknown) => Predicate.hasProperty(value, "n") && value.n === n;
    yield* waitFor(() => got.some(said));
    expect(got.find(said)).toMatchObject({ identity: { _tag: "stamped", senders: chain } });
  });
  /** Starts `ci` in the room of this prompt, and waits until it runs. */
  const job = Effect.fnUntraced(function* (
    opened: Effect.Success<ReturnType<typeof open>>,
    say: Effect.Success<ReturnType<Effect.Success<ReturnType<typeof open>>["prompt"]>>,
    alias: string,
  ) {
    const before = (yield* read(opened.ledger, "os/steps")).length;
    status(yield* say("ci --ticket 1 as " + alias), "accepted");
    const body = (yield* decisions(opened.ledger, before + 1)).at(-1);
    const { to } = Schema.decodeUnknownSync(Step)(body).result;
    yield* Effect.repeat(opened.runner.whereis(to.name), { until: Option.isSome });
    return to;
  });
  /**
   * Puts the jobs `t7` and `after` into each of the project's own rooms. No product path starts a job there, so the
   * project's person is given `use` by hand, as only the installer can, and it is taken back before the law looks.
   */
  const occupy = Effect.gen(function* () {
    for (const room of ["etc", "packs"]) yield* f.grant(room, "user", f.me);
    yield* seed(file, f.ledger);
    const jobs = yield* Effect.gen(function* () {
      const opened = yield* open(chains.project);
      const service = yield* start(opened);
      const found = new Map<string, Ref>();
      for (const { id, path } of rooms) {
        const say = yield* opened.prompt(path);
        status(yield* say("from /bin use ci"), "local");
        found.set(id, yield* job(opened, say, "t7"));
        yield* job(opened, say, "after");
      }
      return { service: service.to, found };
    }).pipe(Effect.scoped);
    for (const room of ["etc", "packs"]) yield* f.grant(room, "user", f.me, "Delete");
    yield* seed(file, f.ledger);
    return jobs;
  });
  /** Waits for the job's program to hear this word, from these senders. */
  const heard = Effect.fnUntraced(function* (word: string, chain: readonly Sender[]) {
    const said = (input: unknown) =>
      Predicate.hasProperty(input, "data") &&
      Predicate.hasProperty(input.data, "commit") &&
      input.data.commit === word;
    yield* waitFor(() => ci.inputs.some(said));
    expect(ci.inputs.find(said)).toMatchObject({
      identity: { _tag: "stamped", senders: chain },
    });
  });
  const ids = draw.order ? rooms : rooms.toReversed();
  const who = draw.order ? people : people.toReversed();
  return {
    ...f,
    helper,
    chains,
    file,
    pack,
    rooms: ids,
    who,
    got,
    approveControls,
    open,
    start,
    job,
    occupy,
    own,
    heard,
    hears,
    inputs: ci.inputs,
  };
});

/** The answer each person gets for one right in one room. */
const rights = Effect.fnUntraced(function* (tree: Tree["Service"], room: string) {
  const answer: Record<string, boolean> = {};
  for (const right of ["read", "write", "use"] as const)
    answer[right] = Result.isSuccess(yield* Effect.result(tree.check(room, right)));
  return answer;
});

const provided = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.scoped, Effect.provide(NodeServices.layer));
const slow = { ...depth, timeout: 60_000 };

it.live.prop(
  "P1 property: every person and agent of the project reads and uses the rooms in /etc and /packs, writes none of them, and no other room changes",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* project(draw);
      const table = [
        ...f.rooms.map(({ id }) => [id, own] as const),
        ["closed", closed],
        ["bin", system],
        ["proc", system],
        ["users", system],
        ["private", system],
        ["public", everything],
      ] as const;
      for (const who of f.who)
        yield* Effect.gen(function* () {
          const { tree } = yield* f.open(f.chains[who]);
          for (const [room, expected] of table)
            expect(yield* rights(tree, room), `${who} ${room}`).toEqual(expected);
        }).pipe(Effect.scoped);
    }).pipe(provided),
  slow,
);

it.live.prop(
  "P2 property: a member's send to a process that runs in /etc or /packs is accepted, is heard, and names the sender",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* project(draw, all, { everywhere: true });
      const running = yield* f.own();
      for (const who of f.who)
        yield* Effect.gen(function* () {
          const opened = yield* f.open(f.chains[who]);
          for (const [at, { id }] of f.rooms.entries())
            yield* f.hears(
              opened,
              running.get(id)!.to,
              10 * people.indexOf(who) + at,
              f.chains[who],
            );
        }).pipe(Effect.scoped);
    }).pipe(provided),
  slow,
);

// One law for each person, so that a slow machine finishes each inside its limit.
for (const who of people)
  it.live.prop(
    `P3 property: ${who} pauses, resumes, stops or kills no process in /etc or /packs, whatever the approved file allows, and it goes on answering`,
    { ...draws, given: controls },
    ({ given, ...draw }) =>
      Effect.gen(function* () {
        const f = yield* project(draw, all, { everywhere: true });
        // Jobs that a person started there too: they get no control, whoever started them.
        const { found } = yield* f.occupy;
        const running = yield* f.own();
        // A file that allows every control, and then the drawn one.
        for (const [round, file] of [all, given].entries()) {
          yield* f.approveControls(file);
          yield* Effect.gen(function* () {
            const opened = yield* f.open(f.chains[who]);
            const targets = [
              ...f.rooms.map(({ id, path }) => ({ path, to: found.get(id)!, name: "t7" })),
              ...f.rooms.map(({ id, path }) => ({ path, ...running.get(id)! })),
            ];
            for (const [at, { path, to, name }] of targets.entries()) {
              const say = yield* opened.prompt(path);
              for (const action of actions)
                expect(
                  yield* say(lineFor(action, name)),
                  `${who} ${action} ${path} @${name}`,
                ).toMatchObject({
                  _tag: "refused",
                  // A stop or a kill of a child answers that the room has no such job.
                  fault: {
                    code: name === "far" && allowed[action] === "ending" ? "NoProcess" : "denied",
                  },
                });
              const where = yield* opened.runner.whereis(to.name);
              expect(Option.map(where, ({ id }) => id)).toEqual(Option.some(to.id));
              if (name === "t7") continue;
              const n = 100 * round + 10 * people.indexOf(who) + at;
              yield* f.hears(opened, to, n, f.chains[who]);
            }
            // The same controls in /public do what the file says, so this law can tell an allowed control from a barred one.
            const say = yield* opened.prompt("/public");
            status(yield* say("from /bin use ci"), "local");
            for (const action of actions) {
              const alias = `${who}${round}${action}`;
              yield* f.job(opened, say, alias);
              expect(yield* say(lineFor(action, alias)), `${who} ${action} public`).toMatchObject(
                file[action]
                  ? { _tag: allowed[action] }
                  : { _tag: "refused", fault: { code: "denied" } },
              );
            }
          }).pipe(Effect.scoped);
        }
      }).pipe(provided),
    { ...depth, timeout: 120_000 },
  );

it.live.prop(
  "P4 property: nobody starts a job, makes a connection or removes one in /etc or /packs, at a prompt or through the start door, and the same start in /public runs",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* project(draw);
      const denied = { _tag: "refused", fault: { code: "denied" } };
      // Each person types a start in rooms that no room flow has yet.
      for (const who of f.who)
        yield* Effect.gen(function* () {
          const opened = yield* f.open(f.chains[who]);
          for (const { id, path } of f.rooms) {
            const say = yield* opened.prompt(path);
            status(yield* say("from /bin use ci"), "local");
            expect(yield* say("ci --ticket 2 as mine"), `${who} ${path}`).toMatchObject(denied);
            expect(
              yield* read(opened.ledger, ProcessLedger.streamOf(roomName(id))),
              `${who} ${path} flow`,
            ).toEqual([]);
          }
        }).pipe(Effect.scoped);
      // Then in rooms whose flow already runs, with two jobs to connect.
      yield* f.occupy;
      for (const who of f.who)
        yield* Effect.gen(function* () {
          const opened = yield* f.open(f.chains[who]);
          const steps = Effect.map(read(opened.ledger, "os/steps"), (rows) => rows.length);
          const before = yield* steps;
          const sends = Effect.map(read(opened.ledger), (rows) => rows.length);
          const sent = yield* sends;
          for (const { id, path } of f.rooms) {
            const say = yield* opened.prompt(path);
            status(yield* say("from /bin use ci"), "local");
            expect(yield* say("ci --ticket 2 as mine"), `${who} ${path}`).toMatchObject(denied);
            expect(yield* say("@t7: progress -> @after.verify"), `${who} ${path}`).toMatchObject(
              denied,
            );
            // What is connected here is read by whoever could change it, so the word alone gets the same answer.
            const whole = yield* say("disconnect @t7: progress -> @after.verify");
            expect(whole, `${who} ${path}`).toMatchObject(denied);
            const alone = yield* say("disconnect");
            expect(alone, `${who} ${path} list`).toMatchObject(denied);
            if (whole._tag === "refused" && alone._tag === "refused")
              expect(alone.fault.explanation).toBe(whole.fault.explanation);
            // The start door, which a host asks in a person's name. An agent has no way through it at all.
            const name = Process.Name.make(`${who}-${id}`);
            const through = yield* Effect.result(
              opened.door.check({ room: id, name, id: delivery(name) }),
            );
            expect(Result.isFailure(through) && through.failure.reason, `${who} ${id} door`).toBe(
              who === "agent" ? "unauthenticated" : "denied",
            );
          }
          expect(yield* steps).toBe(before);
          expect(yield* sends).toBe(sent);
          const say = yield* opened.prompt("/public");
          status(yield* say("from /bin use ci"), "local");
          yield* f.job(opened, say, who + "t7");
          yield* f.job(opened, say, who + "after");
          status(yield* say(`@${who}t7: progress -> @${who}after.verify`), "accepted");
          if (who !== "agent")
            yield* opened.door.check({
              room: "public",
              name: Process.Name.make("open-" + who),
              id: delivery("open-" + who),
            });
        }).pipe(Effect.scoped);
    }).pipe(provided),
  { ...depth, timeout: 120_000 },
);

it.effect.prop(
  "P4 property: a member's start in /public may use a service that runs in /packs, lent to it by `with`",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* binding(draw);
      const service = yield* f.serve("svc" + draw.word, "listener", "packs");
      const prompt = yield* f.prompt({ chosen: service });
      expect(yield* prompt.line(withLine(f.role, "chosen"))).toMatchObject({ _tag: "accepted" });
      const job = yield* f.job(1);
      expect(job.room).toBe("public");
      expect(yield* f.asked(service.to)).toBe("goes on");
    }).pipe(Effect.scoped),
  { arbitrary: depth.arbitrary },
);

// Fixed: one path. The right to start is there when the line is read, and gone when the line is accepted.
it.live(
  "P5 scenario: a start whose right goes away between the prompt and the accept is refused",
  () =>
    Effect.gen(function* () {
      const f = yield* project({ id: 5, word: 7, order: true });
      yield* f.grant("etc", "user", f.me);
      yield* seed(f.file, f.ledger);
      const opened = yield* f.open(f.chains.project);
      const first = yield* opened.prompt("/etc");
      status(yield* first("from /bin use ci"), "local");
      // With the right, the start runs, so the room's flow is there for the next line.
      yield* f.job(opened, first, "a");
      let asked = 0;
      // The room asks this between its own check of the line and the accept.
      const takeBack = Effect.gen(function* () {
        asked++;
        yield* f.grant("etc", "user", f.me, "Delete");
        yield* copy(f.ledger, opened.ledger);
        return "ready" as const;
      }).pipe(Effect.orDie);
      const second = yield* opened.prompt("/etc", takeBack);
      status(yield* second("from /bin use ci"), "local");
      expect(yield* second("ci --ticket 2 as b")).toMatchObject({
        _tag: "refused",
        fault: { code: "denied" },
      });
      expect(asked).toBe(1);
      expect(yield* read(opened.ledger, "os/steps")).toHaveLength(1);
    }).pipe(provided),
  60_000,
);

/**
 * Every saved start and every line set aside, once there are more starts than `starts` or a line was set aside. With
 * `room`, only a line of that room's flow counts, and not what a job there was sent.
 */
const afterRoom = (ledger: Ledger["Service"], starts: number, room?: string) => {
  const lines = (rows: readonly { readonly body: unknown }[]) =>
    rows
      .map((row) => row.body as { readonly to: Ref })
      .filter(({ to }) => room === undefined || to.name === roomName(room));
  return Effect.repeat(Effect.all([read(ledger, "os/steps"), read(ledger, refusals)]), {
    until: ([saved, aside]) => saved.length > starts || lines(aside).length > 0,
  }).pipe(Effect.map(([saved, aside]) => ({ starts: saved.length, aside: lines(aside) })));
};

// Fixed: one path. The second line is accepted while its sender may start a job there, and the room runs it after that right is gone.
it.live(
  "P11 scenario: a start whose right goes away between the accept and the run is set aside, and a member's message to a running process there still runs",
  () =>
    Effect.gen(function* () {
      const f = yield* project({ id: 5, word: 7, order: true }, all, { everywhere: true });
      const running = yield* f.own();
      const entered = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      let held = false;
      /** The rooms' own flow, which stays on a line while `held` says so, so that the next line waits behind it. */
      const flow = {
        version: shared.version,
        program: Program.supervise(
          Program.make("/bin/flow").pipe(
            Program.inputs(Input, function* (input) {
              if (held) {
                yield* Deferred.succeed(entered, undefined);
                yield* Deferred.await(release);
              }
              yield* decide(input);
            }),
          ),
          { restart: Schedule.recurs(3) },
        ),
      };
      yield* f.grant("etc", "user", f.me);
      yield* seed(f.file, f.ledger);
      yield* Effect.gen(function* () {
        const opened = yield* f.open(f.chains.project, flow);
        const say = yield* opened.prompt("/etc");
        status(yield* say("from /bin use ci"), "local");
        yield* f.job(opened, say, "a");
        held = true;
        status(yield* say("ci --ticket 2 as b"), "accepted");
        yield* Deferred.await(entered);
        status(yield* say("ci --ticket 3 as c"), "accepted");
        yield* f.grant("etc", "user", f.me, "Delete");
        yield* copy(f.ledger, opened.ledger);
        yield* Deferred.succeed(release, undefined);
        // The flow asks again before it starts a child, so `b`, which it was on, starts no job. `c` is set aside on record.
        expect(yield* afterRoom(opened.ledger, 2)).toMatchObject({
          starts: 1,
          aside: [{ reason: "denied" }],
        });
      }).pipe(Effect.scoped);
      const opened = yield* f.open(f.chains.member);
      yield* f.hears(opened, running.get("etc")!.to, 4, f.chains.member);
    }).pipe(provided),
  60_000,
);

it.effect.prop(
  "P11 property: a script's start in /packs whose right goes away between the accept and the run saves no job, and the service there still takes a member's message",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* binding(draw);
      const service = yield* f.serve("svc" + draw.word, "listener", "packs");
      yield* f.use("packs");
      const prompt = yield* f.run(f.p.fabsh(f.options({ chosen: service })).prompt("/packs"));
      const say = (line: string) => f.run(prompt.line(line));
      status(yield* say("from /packs/sample use task"), "local");
      status(yield* say(withLine(f.role, "chosen")), "accepted");
      const job = yield* f.job(1);
      // No room runs from here until the reopen, so the next line waits, accepted.
      yield* Scope.close(f.scope(), Exit.void);
      status(yield* say(`task with { ${f.role}: @chosen } as again`), "accepted");
      yield* f.use("packs", "Delete");
      yield* f.reopen();
      // It is the room's line that is set aside, so no job was made. The first job may still have to take its own start.
      expect(yield* afterRoom(f.ledger, 1, job.room)).toMatchObject({
        starts: 1,
        aside: [{ reason: "denied" }],
      });
      expect(yield* f.asked(service.to)).toBe("goes on");
    }).pipe(Effect.scoped),
  { arbitrary: depth.arbitrary },
);

/** The rows that say the job or the step took what was sent to it, or that it was set aside. */
const reached = (ledger: Ledger["Service"], to: Ref) =>
  Effect.all([read(ledger, "os/takes"), read(ledger, refusals)]).pipe(
    Effect.map(([takes, aside]) => {
      const mine = (rows: typeof takes) =>
        rows.filter(({ body }) => (body as { to: Ref }).to.id === to.id);
      return {
        taken: mine(takes).length,
        aside: mine(aside).map(({ body }) => (body as { reason: string }).reason),
      };
    }),
  );

/**
 * When the sender's right goes, as the flow sends: before the room's flow sends its new job the first message, after that
 * message is saved and before the job takes it, or before a running job sends its step a message. `kept` never takes it.
 */
const moments = ["kept", "unsent", "saved", "step"] as const;

it.effect.prop(
  "P12 property: what a job's flow sends it after the job's sender lost the right to start in /packs is set aside, so a saved job starts no step and a running one gives its step nothing more",
  draws,
  (draw) =>
    Effect.forEach(
      moments,
      (moment) =>
        Effect.gen(function* () {
          let next: ((to: Ref) => Effect.Effect<unknown, unknown>) | undefined;
          const sent: Ref[] = [];
          // What happens at a send is the test's own doing, so it runs as the test and not as the step that sends.
          const test = yield* Effect.context();
          const f = yield* binding(draw, undefined, {
            hold: (host: ScriptHost["Service"]): ScriptHost["Service"] => ({
              ...host,
              dispatch: (issuer, action) =>
                Effect.suspend(() => {
                  const run = next;
                  if (!run) return host.dispatch(issuer, action);
                  next = undefined;
                  sent.push(action.to);
                  return Effect.andThen(
                    Effect.suspend(() =>
                      Fiber.join(Effect.runForkWith(test)(Effect.orDie(run(action.to)))),
                    ),
                    host.dispatch(issuer, action),
                  );
                }),
            }),
          });
          const service = yield* f.serve("svc" + draw.word, "listener", "packs");
          // Only the installer writes these rows: the sender, and the project's person, who pauses and resumes the job.
          yield* f.use("packs");
          yield* f.grant("packs", "user", f.me);
          const { runner } = yield* stamped(Context.make(Ledger, f.ledger), [f.second]);
          const project = yield* controlsOf({ project: f.project, place: f.computer }, [f.second]);
          const door = project.forRunner(runner, f.root);
          const control = (to: Ref, _tag: PauseRequest["_tag"]) =>
            door(`${_tag} @job`, "exec", {
              to,
              name: Process.Name.make("job"),
              _tag,
              local: delivery(_tag),
            }).pipe(
              Effect.tap((answer) => Effect.sync(() => expect(answer._tag).toBe("accepted"))),
            );
          const lose = f.use("packs", "Delete");
          const prompt = yield* f.run(f.p.fabsh(f.options({ chosen: service })).prompt("/packs"));
          const say = (line: string) => f.run(prompt.line(line));
          status(yield* say("from /packs/sample use task"), "local");
          if (moment === "kept") next = () => Effect.void;
          if (moment === "unsent") next = () => lose;
          // A message to a job that is up is saved, and a paused job does not take it until the resume.
          if (moment === "saved")
            next = (to) =>
              Effect.repeat(read(f.ledger, ProcessLedger.streamOf(to.name)), {
                until: (rows) => rows.some((row) => row.type === "started"),
              }).pipe(Effect.andThen(control(to, "pause")));
          status(yield* say(withLine(f.role, "chosen")), "accepted");
          const job = yield* f.job(1);
          if (moment === "saved") {
            yield* f.appended(InboxLedger.streamOf(job.name));
            yield* lose;
            yield* f.reopen();
            yield* control(job, "resume");
          }
          if (moment === "step") {
            // The job is up, and its sender still has the right when it gives the job this input.
            expect(yield* f.asked(service.to)).toBe("goes on");
            yield* Effect.repeat(reached(f.ledger, job), { until: ({ taken }) => taken > 0 });
            next = () => lose;
            yield* f.run(f.p.submit(job, delivery("go"), { _tag: "go", data: {} }));
          }
          const to = yield* Effect.repeat(
            Effect.sync(() => sent.at(-1)),
            {
              until: (found) => found !== undefined,
            },
          ).pipe(Effect.map((found) => found!));
          const outcome = yield* Effect.repeat(reached(f.ledger, to), {
            until: ({ taken, aside }) => taken + aside.length > 0,
          });
          expect(outcome, moment).toEqual(
            moment === "kept" ? { taken: 1, aside: [] } : { taken: 0, aside: ["denied"] },
          );
          if (moment === "unsent" || moment === "saved")
            expect(
              yield* read(f.ledger, ProcessLedger.streamOf(childName(job.id, 0))),
              moment,
            ).toEqual([]);
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  { arbitrary: depth.arbitrary, timeout: 120_000 },
);

it.effect.prop(
  "P14 property: a script's start typed in /etc or /packs that lacks a project process is denied as any start there, and where its sender may start it says what is missing",
  draws,
  (draw) =>
    Effect.forEach(
      // A process of its own that no line starts, and a name that no process can have.
      [
        ["own", "Add a summon line for @own"],
        ["Own", "No @Own here. Choose a process for it: with { Own: @name }."],
      ] as const,
      ([role, words]) =>
        Effect.gen(function* () {
          const f = yield* binding(draw, undefined, { role });
          const typed = Effect.fnUntraced(function* (path: string) {
            const prompt = yield* f.run(f.p.fabsh(f.options({})).prompt(path));
            status(yield* f.run(prompt.line("from /packs/sample use task")), "local");
            return yield* f.run(prompt.line("task as job"));
          });
          const denied = { _tag: "refused", fault: { code: "denied" } };
          const missing = {
            _tag: "refused",
            fault: { explanation: expect.stringContaining(words) },
          };
          for (const path of ["/etc", "/packs", "/packs/sample"])
            expect(yield* typed(path), `${role} ${path}`).toMatchObject(denied);
          expect(yield* typed("/public"), `${role} /public`).toMatchObject(missing);
          yield* f.use("packs");
          expect(yield* typed("/packs"), `${role} with the right`).toMatchObject(missing);
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  { arbitrary: depth.arbitrary },
);

it.effect.prop(
  "P15 property: a job that a room's line started asks only use of another room it calls into, as of a service in /packs lent to it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* binding(draw);
      const service = yield* f.serve("svc" + draw.word, "listener", "packs");
      const prompt = yield* f.prompt({ chosen: service });
      expect(yield* prompt.line(withLine(f.role, "chosen"))).toMatchObject({ _tag: "accepted" });
      const job = yield* f.job(1);
      // The line as the room saved it, which the job's own start carries on.
      const { metadata } = yield* f.accepted(1);
      const guard = guardFor(f.ledger, { project: f.project, place: f.computer }, f.root);
      const may = (room?: string) =>
        f.ledger.transaction((tx) => guard.allowed(tx, job, metadata, room));
      for (const room of [undefined, "packs", "etc"]) expect(yield* may(room), room).toBe(true);
      // The answer is one that can be no.
      expect(yield* may("bin")).toBe(false);
    }).pipe(Effect.scoped),
  { arbitrary: depth.arbitrary },
);

it.effect.prop(
  "P19 property: a job in /packs whose saved starts cannot say who started it asks its sender the right to start there",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* binding(draw);
      const known = yield* f.serve("known" + draw.word, "listener", "packs");
      // The same start, under a process above it that no saved start names.
      const lost = yield* f.serve("lost" + draw.word, "listener", "packs", id());
      expect(yield* f.asked(known.to)).toBe("goes on");
      // The member's message as it was saved.
      const sent = yield* read(f.ledger, InboxLedger.streamOf(known.to.name));
      const { metadata } = sent.at(-1)!;
      const guard = guardFor(f.ledger, { project: f.project, place: f.computer }, f.root);
      const may = ({ to }: typeof known) =>
        f.ledger.transaction((tx) => guard.allowed(tx, to, metadata));
      expect(yield* may(known), "started by the start file").toBe(true);
      expect(yield* may(lost), "cannot say").toBe(false);
      yield* f.use("packs");
      expect(yield* may(lost), "cannot say, with the right to start").toBe(true);
    }).pipe(Effect.scoped),
  { arbitrary: depth.arbitrary },
);

it.live.prop(
  "P16 property: a job that a person started in /etc or /packs, whose sender loses the right while it waits, goes on by no timer, no tool and no new process",
  draws,
  (draw) =>
    Effect.forEach(
      [false, true],
      (lost) =>
        Effect.gen(function* () {
          const held = yield* holding();
          const f = yield* project(draw, all, { held });
          const room = draw.order ? "etc" : "packs";
          // No product path gives the right to start there, so the installer writes it by hand.
          yield* f.grant(room, "user", f.me);
          yield* seed(f.file, f.ledger);
          const opened = yield* f.open(f.chains.project);
          const say = yield* opened.prompt("/" + room);
          status(yield* say("from /bin use hold"), "local");
          for (const [at, by] of ways.entries()) {
            status(yield* say("hold as " + by), "accepted");
            const body = (yield* decisions(opened.ledger, at + 1)).at(-1);
            const { to } = Schema.decodeUnknownSync(Step)(body).result;
            yield* Effect.repeat(opened.runner.whereis(to.name), { until: Option.isSome });
            const go = { _tag: "go", data: { by, room } };
            expect(yield* opened.ask(opened.runner.submit(to, delivery(by), go))).toMatchObject({
              _tag: "accepted",
            });
          }
          yield* waitFor(() => held.waiting.length === ways.length);
          if (lost) {
            yield* f.grant(room, "user", f.me, "Delete");
            yield* copy(f.ledger, opened.ledger);
          }
          yield* Deferred.succeed(held.release, undefined);
          const expected = lost
            ? ["process refused", "tool refused"]
            : ["process placed", "timer woke", "tool ran"];
          yield* waitFor(() => held.did.length >= expected.length);
          // A timer that was let through has fired by now: it was due the moment it was set.
          if (lost) yield* Effect.sleep("1 second");
          expect(held.did.toSorted(), `lost ${lost}`).toEqual(expected);
        }).pipe(Effect.scoped),
      { discard: true },
    ).pipe(provided),
  slow,
);

it.live.prop(
  "P17 property: a member's message reaches a service that the start file started, and the step of a script that it started",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* project(draw, all, { scripted: true });
      const file = [
        "from /packs/sample use worker",
        "summon worker as plain",
        "from /packs/sample use chain",
        "summon chain as script",
        "",
      ].join("\n");
      const [plain, chain] = yield* Effect.gen(function* () {
        const opened = yield* f.open(f.chains.project);
        const reports = yield* opened.ask(opened.runner.startup!.deploySource(file));
        return yield* Effect.forEach(reports, (report) =>
          Effect.gen(function* () {
            expect(report.status).toBe("started");
            const { name, id } = report.actual!;
            yield* Effect.repeat(opened.runner.whereis(name), { until: Option.isSome });
            return { name, id, room: f.pack, computer: f.computer };
          }),
        );
      }).pipe(Effect.scoped);
      const opened = yield* f.open(f.chains.member);
      const send = Effect.fnUntraced(function* (to: Ref, n: number) {
        const message = { _tag: "accept", data: n };
        expect(
          yield* opened.ask(opened.runner.submit(to, delivery("work" + n), message)),
        ).toMatchObject({ _tag: "accepted" });
      });
      yield* send(plain!, 1);
      // The script has no program of its own: its step is `worker`. With its row it starts that step by itself.
      yield* send(chain!, 2);
      const name = childName(chain!.id, 0);
      const found = yield* Effect.repeat(opened.runner.whereis(name), {
        until: Option.isSome,
        schedule: Schedule.spaced("10 millis"),
        times: 500,
      });
      expect(Option.isSome(found), "the script started its step").toBe(true);
      yield* send({ ...chain!, name, id: Option.getOrThrow(found).id! }, 3);
      yield* waitFor(() => f.got.length === 2);
      const stamped = { _tag: "stamped", senders: f.chains.member };
      expect(f.got).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ n: 1, identity: stamped }),
          expect.objectContaining({ n: 3, identity: stamped }),
        ]),
      );
    }).pipe(provided),
  slow,
);

it.live.prop(
  "P18 property: a message to a job that a person started in /etc or /packs is refused, and the job never hears it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* project(draw);
      const { found } = yield* f.occupy;
      // The count of people who already sent, whose messages each job has set aside.
      for (const [sent, who] of f.who.entries())
        yield* Effect.gen(function* () {
          const opened = yield* f.open(f.chains[who]);
          for (const [at, { id, path }] of f.rooms.entries()) {
            const say = yield* opened.prompt(path);
            const answer = yield* say(`@t7 check --commit ${who}${at}`);
            // Refused at the prompt, or accepted there and set aside with the refusal on record.
            if (answer._tag !== "accepted") {
              expect(answer, `${who} ${path}`).toMatchObject({
                _tag: "refused",
                fault: { code: "denied" },
              });
              continue;
            }
            const to = found.get(id)!;
            const answered = yield* Effect.repeat(reached(opened.ledger, to), {
              until: ({ taken, aside }) => taken > 0 || aside.length > sent,
              schedule: Schedule.spaced("10 millis"),
              times: 500,
            });
            expect(answered, `${who} ${path}`).toEqual({
              taken: 0,
              aside: Array.from({ length: sent + 1 }, () => "denied"),
            });
          }
          // The same words in /public are heard, so this law can tell a refused message from a lost one.
          const say = yield* opened.prompt("/public");
          status(yield* say("from /bin use ci"), "local");
          yield* f.job(opened, say, who + "open");
          status(yield* say(`@${who}open check --commit ${who}`), "accepted");
          yield* f.heard(who, f.chains[who]);
        }).pipe(Effect.scoped);
      const words = f.who.flatMap((who) => f.rooms.map((_, at) => who + at));
      for (const word of words)
        expect(
          f.inputs.some((input) => JSON.stringify(input).includes(`"${word}"`)),
          word,
        ).toBe(false);
    }).pipe(provided),
  { ...depth, timeout: 120_000 },
);

it.live.prop(
  "P6 property: a removed member, an agent that left, a person who is not in yet and another project's sender get nothing",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* project(draw);
      const { service } = yield* f.occupy;
      const invite = yield* f.key("late-invite");
      yield* f.submit(
        Change.Invited.make({
          project: f.project,
          human: HumanId.make("late" + draw.id),
          invite: invite.key,
          brings: { _tag: "newHuman" },
        }),
      );
      yield* seed(f.file, f.ledger);
      const refused = Effect.fnUntraced(function* (
        opened: Effect.Success<ReturnType<typeof f.open>>,
        chain: Arrays.NonEmptyReadonlyArray<Sender>,
        who: string,
        projectId = f.project,
      ) {
        const { tree, send } = yield* Effect.all({ tree: Tree, send: SendDoor }).pipe(
          Effect.provide(Tree.layer({ project: projectId, computer: f.computer, senders: chain })),
          Effect.provideService(Ledger, opened.ledger),
        );
        for (const { id } of f.rooms)
          for (const right of ["read", "use"] as const) {
            const answer = yield* Effect.result(tree.check(id, right));
            expect(Result.isFailure(answer) && answer.failure.reason, `${who} ${id} ${right}`).toBe(
              "unauthenticated",
            );
          }
        const answer = yield* Effect.result(
          opened.runner
            .submit(service, delivery("no-" + who), { _tag: "accept", data: 99 })
            .pipe(Effect.provideService(SendDoor, send)),
        );
        expect(Result.isFailure(answer), `${who} send`).toBe(true);
      });
      // A member who is in gets the send through. Then their laptop is removed.
      yield* Effect.gen(function* () {
        const opened = yield* f.open(f.chains.member);
        const receipt = yield* opened.ask(
          opened.runner.submit(service, delivery("yes"), { _tag: "accept", data: 1 }),
        );
        expect(receipt).toMatchObject({ _tag: "accepted" });
        yield* waitFor(() => f.got.length > 0);
        const other = Sender.cases.command.make({
          key: invite.key,
          actsFor: HumanId.make("late" + draw.id),
        });
        yield* refused(opened, [other], "invited");
        yield* refused(opened, f.chains.member, "other-project", ProjectId.make(f.project + "x"));
        const say = yield* opened.prompt("/packs/sample");
        yield* f.revoke;
        yield* copy(f.ledger, opened.ledger);
        yield* refused(opened, f.chains.member, "removed");
        for (const line of ["@t7 check --commit gone", "stop @one --yes"])
          expect(yield* say(line), line).toMatchObject({ _tag: "refused" });
      }).pipe(Effect.scoped);
      yield* Effect.gen(function* () {
        const opened = yield* f.open(f.chains.agent);
        yield* f.leave(f.helper.id);
        yield* copy(f.ledger, opened.ledger);
        yield* refused(opened, f.chains.agent, "left");
      }).pipe(Effect.scoped);
      expect(f.got).toEqual([expect.objectContaining({ n: 1 })]);
    }).pipe(provided),
  { ...depth, timeout: 120_000 },
);

it.live.prop(
  "P7 property: after a close and an open the rights are the same and the service runs on by the same id, a saved refusal stands, and no right was saved",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* project(draw);
      const saved = Effect.fnUntraced(function* (ledger: Ledger["Service"]) {
        return yield* Stream.runCollect(ledger.read(Permissions.STREAM, Revision.make(0)));
      });
      const message = { _tag: "accept", data: 1 };
      const first = yield* Effect.gen(function* () {
        const opened = yield* f.open(f.chains.project);
        const service = yield* f.start(opened);
        expect(service.status).toBe("started");
        return { to: service.to, rows: yield* saved(opened.ledger) };
      }).pipe(Effect.scoped);
      // Nothing saved speaks of a visitor: the right is worked out at each check.
      expect(first.rows.filter((row) => JSON.stringify(row.body).includes("visitor"))).toEqual([]);
      // The answer a kalfa without this right saved: its door gave the member no use of the room.
      yield* Effect.gen(function* () {
        const opened = yield* f.open(f.chains.member);
        const door = SendDoor.of((tx) =>
          Result.map(SendDoor.bound(f.project, f.computer, f.chains.member)(tx), (found) => ({
            ...found,
            gate: { check: () => Result.fail(new TreeRefused({ reason: "denied" })) },
          })),
        );
        const answer = yield* opened.runner
          .submit(first.to, delivery("old"), message)
          .pipe(Effect.provideService(SendDoor, door));
        expect(answer).toEqual({ _tag: "refused", reason: "denied" });
      }).pipe(Effect.scoped);
      for (const who of f.who)
        yield* Effect.gen(function* () {
          const opened = yield* f.open(f.chains[who]);
          for (const { id } of f.rooms) expect(yield* rights(opened.tree, id)).toEqual(own);
          if (who === "member") {
            expect(
              yield* opened.ask(opened.runner.submit(first.to, delivery("old"), message)),
            ).toEqual({ _tag: "refused", reason: "denied" });
            expect(
              yield* opened.ask(opened.runner.submit(first.to, delivery("new"), message)),
            ).toMatchObject({ _tag: "accepted" });
          }
          expect(yield* saved(opened.ledger)).toEqual(first.rows);
        }).pipe(Effect.scoped);
      yield* Effect.gen(function* () {
        const again = yield* f.start(yield* f.open(f.chains.project));
        expect(again).toEqual({ status: "running", to: first.to });
      }).pipe(Effect.scoped);
    }).pipe(provided),
  slow,
);

/** One change to who may do what, saved as `sender`. */
const saving = (project: ProjectId, ledger: Ledger["Service"], type: "Write" | "First") =>
  Effect.fnUntraced(function* (
    object: string,
    relation: string,
    subject: string,
    sender: Sender,
    as = type,
  ) {
    const stamp = yield* LedgerMiddleware.stamp(Identity.Stamp).pipe(
      Effect.provide(Identity.stamp),
      Effect.provideService(Identity.Senders, Effect.succeed([sender] as const)),
    );
    return yield* Effect.result(
      ledger.append(
        Permissions.STREAM,
        EntryId.make(crypto.randomUUID()),
        stamp({
          type: as,
          body: { object, relation, subject },
          metadata: { tree: { project, sentAt: 1 } },
        }),
      ),
    );
  });

it.live.prop(
  "P8 property: nobody can save the right of a visitor, not even the installer",
  { ...draws, type: Arbitrary.schema(Schema.Literals(["Write", "First"])) },
  ({ type, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* project(draw);
      const opened = yield* f.open(f.chains.project);
      const append = saving(f.project, opened.ledger, type);
      for (const room of [...f.rooms.map(({ id }) => id), "public", "closed", "bin"])
        for (const subject of [f.me, f.them])
          for (const sender of [f.host, f.guest]) {
            const answer = yield* append("room:" + room, "visitor", subject, sender);
            expect(
              Result.isFailure(answer) && answer.failure._tag,
              `${type} ${room} ${subject}`,
            ).toBe("AdmissionRefused");
          }
      // The installer can still save a right that is one, so the refusal above is about this word.
      if (type === "Write")
        expect(Result.isSuccess(yield* append("room:closed", "user", f.them, f.host))).toBe(true);
      // And the member uses the room with nothing saved for them.
      expect(yield* rights(opened.tree, "etc")).toEqual(own);
      expect(yield* rights((yield* f.bind(f.chains.member, opened.ledger)).tree, "etc")).toEqual(
        own,
      );
    }).pipe(provided),
  slow,
);

/** The ways an owner of a room gives somebody else, or themselves, the right to start jobs there. */
const grants = (room: string, me: string, them: string, agent: string) =>
  [
    ["room:" + room, "user", them],
    ["room:" + room, "user", me],
    ["room:" + room, "agentUser", agent],
    ["room:" + room, "useRole", "role:other"],
    ["role:crew", "member", me],
    ["role:crew", "agentMember", agent],
  ] as const;

it.live.prop(
  "P13 property: an owner of /etc or /packs who may not start there can give that right to nobody, directly or by a role, and one who may can give it",
  draws,
  (draw) =>
    Effect.forEach(
      [false, true],
      (mayStart) =>
        Effect.gen(function* () {
          const f = yield* project(draw);
          const opened = yield* f.open(f.chains.project);
          const write = saving(f.project, opened.ledger, "Write");
          const saved = Effect.fnUntraced(function* (...row: Parameters<typeof write>) {
            const answer = yield* write(...row);
            if (Result.isSuccess(answer)) return true;
            expect(answer.failure._tag, JSON.stringify(row.slice(0, 3))).toBe("AdmissionRefused");
            return false;
          });
          const agent = "agent:" + encodeURIComponent(f.helper.id);
          const two = ["etc", "packs"];
          // The installer sets the stage: two roles of the member's, one of which may start in both rooms, and then
          // the member as each room's owner, with or without the right to start there.
          for (const role of ["role:crew", "role:other"])
            expect(yield* saved(role, "owner", f.them, f.host, "First"), role).toBe(true);
          for (const room of two) {
            expect(yield* saved("room:" + room, "useRole", "role:crew", f.host), room).toBe(true);
            if (mayStart)
              expect(yield* saved("room:" + room, "user", f.them, f.host), room).toBe(true);
            expect(yield* saved("room:" + room, "owner", f.them, f.host, "First"), room).toBe(true);
          }
          for (const room of two) {
            for (const [object, relation, subject] of grants(room, f.me, f.them, agent))
              expect(
                yield* saved(object, relation, subject, f.guest),
                `${mayStart} ${room} ${object} ${relation} ${subject}`,
              ).toBe(mayStart);
            // A right that starts nothing is still the owner's to give.
            expect(yield* saved("room:" + room, "reader", f.me, f.guest), room).toBe(true);
          }
        }).pipe(Effect.scoped),
      { discard: true },
    ).pipe(provided),
  slow,
);

/** What a person reads when a control of a process of the project's own rooms is refused. */
const belongs = (action: Action, name: string) =>
  `@${name} belongs to the project. Nobody can ${action} it from a room.`;

it.live.prop(
  "P9 property: a refused control in /etc or /packs says that the process is the project's, at the project and on a joined laptop, and elsewhere the old words stand",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* project(draw, none);
      yield* f.occupy;
      const told = Effect.fnUntraced(function* (
        say: (line: string) => Effect.Effect<unknown, unknown>,
        name: string,
        where: string,
        words: (action: Action) => string,
      ) {
        for (const action of actions)
          expect(yield* say(lineFor(action, name)), `${where} ${action}`).toMatchObject({
            _tag: "refused",
            fault: { code: "denied", explanation: words(action) },
          });
      });
      // From another room the name is not known, and each control says that the room has no such job.
      const far = (action: Action) => ({
        code: allowed[action] === "ending" ? "NoProcess" : "unknown-actor",
        explanation: "No such job in this room. Check the name and try again.",
      });
      // At the project's computer.
      for (const who of f.who)
        yield* Effect.gen(function* () {
          const opened = yield* f.open(f.chains[who]);
          for (const { path } of f.rooms)
            yield* told(yield* opened.prompt(path), "t7", `${who} ${path}`, (action) =>
              belongs(action, "t7"),
            );
          yield* told(yield* opened.prompt("/packs/sample"), "one", who + " service", (action) =>
            belongs(action, "one"),
          );
          const say = yield* opened.prompt("/public");
          for (const action of actions)
            expect(yield* say(lineFor(action, "one")), `${who} far ${action}`).toMatchObject({
              _tag: "refused",
              fault: far(action),
            });
          status(yield* say("from /bin use ci"), "local");
          yield* f.job(opened, say, who);
          yield* told(say, who, who + " public", () => "The computer cannot accept this line.");
        }).pipe(Effect.scoped);
      // On a laptop that joined the project.
      yield* Effect.gen(function* () {
        yield* loopback;
        const opened = yield* f.open(f.chains.project);
        const { gateway } = opened.runner;
        if (!gateway) return yield* Effect.die("no gateway");
        const home = yield* scratch;
        const laptopFile = yield* personal(f.project, f.member, f.other, home);
        const registered = yield* gateway.register(laptopFile);
        const at = { name: "laws", hostname: "mini.local", bind: "127.0.0.1", port: 0 };
        const setup = JSON.stringify(yield* gateway.setup(at));
        const laptop = yield* openWith(
          {
            computer: Computer.cases.personal.make({
              project: f.project,
              place: Process.Place.make("personal"),
              owner: registered.sender.actsFor,
            }),
            file: join(home, "history.db"),
            programs: [],
            senders: [registered.sender],
          },
          () => Effect.succeed(Context.empty()),
        );
        const calls = yield* laptop.attach(registered, []);
        const { remote } = yield* calls.connect(setup);
        const ask = Effect.provideService(SendDoor, calls.door);
        const prompt = Effect.fnUntraced(function* (path: string) {
          const made = yield* ask(laptop.fabsh({ remote }).prompt(path));
          return (line: string) => ask(made.line(line));
        });
        for (const { path } of f.rooms)
          yield* told(yield* prompt(path), "t7", "laptop " + path, (action) =>
            belongs(action, "t7"),
          );
        const say = yield* prompt("/public");
        status(yield* say("from /bin use ci"), "local");
        const steps = (yield* read(opened.ledger, "os/steps")).length;
        status(yield* say("ci --ticket 3 as lap"), "accepted");
        yield* decisions(opened.ledger, steps + 1);
        yield* told(say, "lap", "laptop public", () => "The project could not accept this line.");
      }).pipe(Effect.scoped, Effect.provide(ConnectWait.layer((yield* settings).connectWait)));
    }).pipe(provided),
  { ...depth, timeout: 120_000 },
);
