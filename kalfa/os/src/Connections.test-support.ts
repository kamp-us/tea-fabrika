import { NodeServices } from "@effect/platform-node";
import { expect } from "@effect/vitest";
import type { Sender } from "@kalfa/identity";
import { type Entry, EntryId, Ledger, RemoteLedger, type Transaction } from "@kalfa/ledger";
import { STREAM as grants } from "@kalfa/permissions/ledger";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import {
  type Array,
  Console,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Result,
  Schedule,
  Schema,
  Scope,
} from "effect";
import { Command } from "effect/cli";
import { TestClock } from "effect/testing";

import { readersOf } from "./Access.ts";
import { keyOf as controlKey } from "./ControlAdmission.ts";
import { type Fabsh, Script, SendDoor, Tree } from "./index.ts";
import { installed } from "./Installed.ts";
import { appendChecked } from "./JobAdmission.ts";
import { delivery } from "./node.test-support.ts";
import { build, native, root as packs, script } from "./Pack.test-support.ts";
import { roomName } from "./Pause.ts";
import { memoryContent } from "./PostContent.ts";
import { projectPosts } from "./Posts.ts";
import { decide, Input } from "./programs/Flow.ts";
import { facts, mailOf } from "./RoomFlow.test-support.ts";
import { roomHost, shared } from "./RoomFlow.ts";
import { oldest } from "./RoomTurn.ts";
import type { JobQuery, JobReply, JobRow } from "./RoutingLedger.ts";
import { promptStarts, startRow } from "./ScriptStarts.ts";
import { byFile, id, read, reasked } from "./Send.test-support.ts";
import { commands, digest, keyOf, placeMail } from "./Send.ts";
import { fixture } from "./Tree.test-support.ts";
import { rows } from "./TreeLedger.ts";
import { stamped } from "./Writers.ts";

// Reading the build that is installed takes seconds, once in each process. It is no law's work, so it is done before the first one starts.
await Effect.runPromise(installed);

type Draw = Parameters<typeof fixture>[0];
type Chain = Array.NonEmptyReadonlyArray<Sender>;
const Row = Schema.Struct({
  send: ProcessLedger.Addressed.fields.send,
  since: Schema.Int,
  contributors: Schema.Json,
  result: Schema.JsonObject,
});
/** A saved answer to a line, read as plain data and never by the code under test. */
export type Answer = typeof Row.Type & { readonly number: number; readonly position: number };
const Removal = Schema.Struct({
  send: Row.fields.send,
  connection: Schema.Int,
  contributors: Schema.Json,
});
const Sent = Schema.Struct({
  send: ProcessLedger.Addressed.fields.send,
  to: Schema.Struct({ id: Schema.String }),
  senders: Schema.Json,
  decision: Schema.Struct({ _tag: Schema.String }),
});

/** What `vault`, a program in a folder of its own, waits for before it answers a word. */
type Vault = (commit: string) => Effect.Effect<void>;
/** `box` says what it is told to say. `retry` passes one word on, and spends one of its rounds for each word that failed. */
export const programs = Effect.fnUntraced(function* (rounds: number, answers?: Vault) {
  const heard: { child: string; id: string; input: string; commit: string; senders: unknown }[] =
    [];
  const word = Schema.Struct({ commit: Schema.String });
  const none = Schema.Struct({});
  const declaration = Program.make("box", {
    args: {},
    inputs: {
      say: word.annotate({ actions: [] }),
      fail: word.annotate({ actions: [] }),
      end: word.annotate({ actions: [] }),
      quit: none.annotate({ actions: [] }),
      crash: none.annotate({ actions: [] }),
      later: none.annotate({ actions: [] }),
      check: word.annotate({ actions: [] }),
      pass: word.annotate({ actions: [] }),
      review: word.annotate({ actions: ["review"] }),
      note: Schema.Struct({ why: Schema.String }).annotate({ actions: [] }),
      pair: Schema.Struct({ one: Schema.String, two: Schema.String }).annotate({ actions: [] }),
    },
    events: {
      said: word,
      failed: word,
      done: word.annotate({ final: true }),
      stopped: none.annotate({ final: true }),
    },
    outputs: {},
    startup: { actions: [] },
    needs: [],
  });
  const hear = Effect.fnUntraced(function* (input: string, commit: string) {
    const { id, metadata } = yield* Program.Step;
    const child = (yield* ProcessLedger.Recipient)!;
    heard.push({ child, id, input, commit, senders: metadata.identity });
  });
  const implementation = Program.implement(declaration, {
    inputs: {
      say: (data) => Program.emit(declaration, "said", data),
      fail: (data) => Program.emit(declaration, "failed", data),
      end: (data) => Program.emit(declaration, "done", data),
      quit: () => Program.emit(declaration, "stopped", {}),
      crash: () => Effect.die("crashed"),
      later: () => Effect.asVoid(Process.startTimer("1 second")),
      check: ({ commit }) => hear("check", commit),
      review: ({ commit }) => hear("review", commit),
      note: ({ why }) => hear("note", why),
      pair: ({ one }) => hear("pair", one),
      pass: (data) =>
        Effect.andThen(hear("pass", data.commit), Program.emit(declaration, "said", data)),
    },
    timeout: () => Program.emit(declaration, "said", { commit: "timed" }),
  });
  /** What `mirror` shows never ends while this is on. `begun` counts how often that began. */
  const output = { stuck: false, begun: 0 };
  const mirror = Program.make("mirror", {
    args: {},
    inputs: { say: word.annotate({ actions: [] }) },
    events: { said: word },
    outputs: { n: Schema.Int },
    startup: { actions: [] },
    needs: [],
  });
  const vault = Program.make("vault", {
    args: {},
    inputs: { ask: word.annotate({ actions: [] }) },
    events: { said: word },
    outputs: {},
    startup: { actions: [] },
    needs: [],
  });
  const opened = (answers: Vault) =>
    Program.implement(vault, {
      inputs: {
        ask: (data) =>
          hear("ask", data.commit).pipe(
            Effect.andThen(answers(data.commit)),
            Effect.andThen(Program.emit(vault, "said", data)),
          ),
      },
    });
  const pack = yield* build([
    native("box", { declaration, implementation }),
    native("mirror", {
      declaration: mirror,
      implementation: Program.implement(mirror, {
        inputs: { say: (data) => Program.emit(mirror, "said", data) },
        outputs: () =>
          Effect.suspend(() => {
            if (!output.stuck) return Effect.succeed({ n: 1 });
            output.begun++;
            return Effect.never;
          }),
      }),
    }),
    script(
      "relay",
      [
        "from . use box",
        "inputs go inner.pass",
        "outputs over {}",
        "box as inner",
        "@inner: said -> told",
        "@inner: failed -> told",
        "@inner: done -> told",
        "@inner: stopped -> over!",
      ].join("\n"),
    ),
    script(
      "retry",
      [
        "from . use box",
        "inputs go inner.pass",
        "       fail inner.fail",
        "outputs over {}",
        "box as inner",
        "@inner: said -> told",
        `@inner: failed -> @inner.check max ${rounds} then -> told`,
        "@inner: done -> told",
        "@inner: stopped -> over!",
      ].join("\n"),
    ),
    ...(answers
      ? [native("aside/vault", { declaration: vault, implementation: opened(answers) })]
      : []),
    script(
      "catalog",
      "from . use box, relay, retry, mirror" + (answers ? "\nfrom ./aside use vault" : ""),
    ),
  ]);
  return { pack, heard, output };
});

const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);
/** Wait for saved work, never for time. A wait that sees nothing says what it missed. */
const until = Effect.fnUntraced(function* <A, E, R>(
  what: string,
  look: Effect.Effect<A | undefined, E, R>,
  /** Leave the clock alone, so no watch looks meanwhile, and give slow work real time instead. */
  still = false,
) {
  for (let turn = 0; turn < 3000; turn++) {
    const found = yield* look;
    if (found !== undefined) return found;
    yield* Effect.yieldNow;
    // A script reads its steps on the recheck clock. The room does not.
    if (turn % 100 !== 99) continue;
    if (still) yield* Effect.promise(() => new Promise((done) => setTimeout(done, 50)));
    else yield* TestClock.adjust(recheck);
  }
  return yield* Effect.die(new Error("never saw " + what));
});

/** One room with real steps, two people and an agent. */
export const world = Effect.fnUntraced(function* (
  draw: Draw,
  /** A ledger of its own for each host, on one file. Without it, every host shares the one in memory. */
  file?: (
    seeded: Ledger["Service"],
    executable: (start: ProcessLedger.Starting) => Program.Any | undefined,
  ) => Effect.Effect<Ledger["Service"], never, Scope.Scope>,
  /** How many hosts watch the room. With none, a law asks for each look by hand, so it can hold the flow at one point. */
  watchers = 0,
  /** With it the pack has `vault` too, in a folder that a law can close. */
  opens?: Vault,
) {
  const rounds = 1 + (draw.word % 3);
  const { pack, heard, output } = yield* programs(rounds, opens);
  let current: ReturnType<typeof roomHost> | undefined;
  const f = yield* fixture(draw, [], undefined, (start) => current?.executable(start));
  const people = {
    ada: [f.guest],
    noor: [f.host],
    // A line can have an author and somebody else who pressed Enter.
    byAda: [f.guest, f.host],
    byNoor: [f.host, f.guest],
  } as const;
  const roomId = "room" + draw.id;
  /** The room that every helper below speaks of. */
  let here = { id: roomId, path: "/public/" + f.name };
  const found = Effect.fnUntraced(function* (id: string, name: string) {
    yield* f.add("public", id, name, "own");
    for (const who of [f.me, f.them])
      for (const relation of ["reader", "writer", "user"]) yield* f.grant(id, relation, who);
    yield* f.seal(id, f.me);
  });
  yield* found(roomId, f.name);
  for (const change of pack.changes) yield* f.change(change);
  const tree = yield* f.browser([f.host]);
  const plan = yield* Script.prepare(pack, packs, "catalog").pipe(
    Effect.provideService(Tree, tree),
  );
  const options: Fabsh = {
    packs: new Map([["sample", pack]]),
    script: ({ name }) => Effect.succeed(plan.imports.get(packs + "/" + name)!.declaration),
  };
  const computer = { project: f.project, place: f.computer };
  const root = id();
  /** While set, the room's flow breaks on each line that starts a step named `trip`, until its restarts are used up. */
  const fault = { flow: false };
  const flowProgram = {
    version: shared.version,
    program: Program.supervise(
      Program.make("/bin/flow").pipe(
        Program.inputs(Input, function* (input) {
          if (fault.flow && Input.guards.start(input) && input.alias === "trip")
            return yield* Effect.die("the flow broke");
          yield* decide(input);
        }),
      ),
      { restart: Schedule.recurs(3) },
    ),
  };
  let store = f.ledger;
  interface Pause {
    readonly match: (stream: string, type: string) => boolean;
    readonly reached: Deferred.Deferred<void>;
    readonly gate: Deferred.Deferred<void>;
  }
  let pauses: Pause[] = [];
  const at = Effect.fnUntraced(function* (stream: string, type: string) {
    const found = pauses.find(({ match }) => match(stream, type));
    if (!found) return;
    yield* Deferred.succeed(found.reached, undefined);
    yield* Deferred.await(found.gate);
    pauses = pauses.filter((one) => one !== found);
  });
  /** The steps whose timers the host reads as asked for by the start file, or by nobody, in place of the person who typed. */
  const askers = new Map<string, Program.Metadata | "nobody">();
  /** Every write of the host passes here. A law can stop the host just before a row, or just after a transaction. */
  const source = Ledger.of({
    append: (stream, key, entry, settings) =>
      Effect.andThen(
        at(stream, entry.type),
        Effect.suspend(() => store.append(stream, key, entry, settings)),
      ),
    transaction: (step) =>
      Effect.suspend(() => {
        const passed: [string, string][] = [];
        return store
          .transaction((tx, prefix) => {
            passed.length = 0;
            taken++;
            const seen: Transaction = {
              ...tx,
              read: (stream, ...rest) => {
                passed.push([stream, "read"]);
                const page = tx.read(stream, ...rest);
                const asker = askers.get(stream);
                if (asker === undefined) return page;
                return { ...page, entries: page.entries.map((row) => reasked(row, () => asker)) };
              },
              append: (stream, key, entry, ...rest) => {
                passed.push([stream, entry.type]);
                return tx.append(stream, key, entry, ...rest);
              },
            };
            return step(seen, prefix);
          })
          .pipe(Effect.tap(() => Effect.forEach(passed, ([stream, type]) => at(stream, type))));
      }),
    read: (...args) => store.read(...args),
    wait: (...args) => store.wait(...args),
    follow: (...args) => store.follow(...args),
    streams: (...args) => store.streams(...args),
  });
  const raw = Context.make(Ledger, source);
  const connect = Effect.fnUntraced(function* (rooms: ReturnType<typeof roomHost>, chain: Chain) {
    const { runner } = yield* stamped(raw, chain);
    const p = commands(runner, computer, chain, rooms.programs, root, raw, rooms);
    const { sendDoor } = yield* f.bind(chain, source);
    return { p, runner, sendDoor };
  });
  const seeded = f.ledger;
  /** How many reads the watches of this world took. An idle round is one. */
  let taken = 0;
  /** A program this host does not have. */
  let missing: string | undefined;
  const start = Effect.fnUntraced(function* () {
    if (file) store = yield* file(seeded, (from) => current?.executable(from));
    const { runner } = yield* stamped(raw, people.noor);
    const rooms = roomHost(
      {
        programs: plan.programs.filter((p) => Program.binding(p).name !== missing),
        versions: plan.versions,
        computer,
        flow: flowProgram,
        build: undefined,
      },
      runner,
      root,
      raw,
    );
    current = rooms;
    const { p } = yield* connect(rooms, people.noor);
    const tree = yield* f.browser(people.noor, source);
    // Each watcher is another host's: its own memory, on the same rows.
    const hosts = [p];
    while (hosts.length < watchers) hosts.push((yield* connect(rooms, people.noor)).p);
    const attend: typeof p.scripts.attend = (to, look) =>
      Effect.forEach(hosts.slice(0, watchers), ({ scripts }) => scripts.attend(to, look), {
        discard: true,
      });
    yield* rooms
      .recover(
        p.sendFrom,
        { ...p.scripts, attend },
        // The steps of a script read its files, so the installer hands them out.
        { installer: Context.make(Tree, tree), host: Context.empty() },
      )
      .pipe(
        Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
        Effect.provideService(RemoteLedger, runner),
      );
    return rooms;
  });
  const outer = yield* Effect.scope;
  type Who = keyof typeof people;
  let scope = yield* Scope.fork(outer);
  let rooms = yield* start().pipe(Scope.provide(scope));
  /**
   * The host stops where it stands. A write that waits at a pause is never made: it breaks off once the host is closing. Without that the
   * host gives it five real seconds to end first.
   */
  const close = Effect.gen(function* () {
    const reached = yield* Effect.filter(pauses, (one) => Deferred.isDone(one.reached));
    pauses = reached;
    const closing = yield* Effect.forkIn(Scope.close(scope, Exit.void), outer);
    if (reached.length) {
      for (let n = 0; n < 200; n++) yield* Effect.yieldNow;
      for (const { gate } of reached) yield* Deferred.interrupt(gate);
    }
    yield* Fiber.join(closing);
    pauses = [];
  });
  const open = Effect.gen(function* () {
    scope = yield* Scope.fork(outer);
    // A step cut short runs again before the host is up. One that never ends must fail its law, not hold it.
    const host = yield* start().pipe(Scope.provide(scope), Effect.forkIn(outer));
    rooms = yield* Effect.flatten(
      until(
        "the host up again",
        Effect.sync(() => host.pollUnsafe()),
      ),
    ).pipe(Effect.onInterrupt(() => Fiber.interrupt(host)));
  });
  /** A person's prompt stays open while the host restarts. */
  const prompts = new Map<string, Effect.Success<ReturnType<typeof newPrompt>>>();
  const promptOf = Effect.fnUntraced(function* (chain: Chain) {
    const at = JSON.stringify(readersOf(chain)) + here.path;
    const prompt = prompts.get(at) ?? (yield* newPrompt(chain));
    prompts.set(at, prompt);
    return prompt;
  });
  const promptAs = (who: Who) => promptOf(people[who]);
  const newPrompt = Effect.fnUntraced(function* (chain: Chain) {
    const { p, sendDoor } = yield* connect(rooms, chain);
    const prompt = yield* p
      .fabsh(options)
      .prompt(here.path)
      .pipe(Effect.provideService(SendDoor, sendDoor), Scope.provide(outer));
    yield* prompt.line("from /packs/sample use box, relay, retry, mirror");
    if (opens) yield* prompt.line("from /packs/sample/aside use vault");
    return prompt;
  });
  /** Run one line as `kalfa fabsh exec` does, and give what it prints. It fails as the command does. */
  const exec = Effect.fnUntraced(function* (who: Who, line: string) {
    const { p, sendDoor } = yield* connect(rooms, people[who]);
    const printed: unknown[] = [];
    const run = Command.runWith(p.fabsh(options).command, { version: "0", renderErrors: false });
    yield* run(["fabsh", "exec", "--room", here.path, line]).pipe(
      Effect.provideService(SendDoor, sendDoor),
      Effect.provideService(Console.Console, {
        ...globalThis.console,
        log: (...parts: unknown[]) => void printed.push(...parts),
      }),
      Effect.provide(NodeServices.layer),
    );
    return printed;
  });
  /** Type a line. The reply is the prompt's own. */
  const type = Effect.fnUntraced(function* (who: Who, line: string, key?: Program.DeliveryId) {
    const prompt = yield* promptAs(who);
    return yield* prompt.line(line, key);
  });
  /** Type a line as anybody, such as a person's agent. */
  const typeAs = (chain: Chain, line: string, key?: Program.DeliveryId) =>
    Effect.flatMap(promptOf(chain), (prompt) => prompt.line(line, key));
  const starting = Effect.map(
    Effect.suspend(() => facts(store)),
    (rows) => rows.filter((e) => e.type === "starting"),
  );
  const flowId = Effect.map(starting, (rows) =>
    rows
      .flatMap((e) =>
        e.stream === ProcessLedger.streamOf(roomName(here.id))
          ? [Schema.decodeUnknownSync(Schema.Struct({ id: Process.Id }))(e.body).id]
          : [],
      )
      .at(0),
  );
  let steps = 0;
  /** Start a step and wait for the room's answer. It gives the new process. */
  const step = Effect.fnUntraced(function* (
    program: "box" | "relay" | "retry" | "mirror" | "vault",
    alias: string,
    who: Who = "noor",
  ) {
    const reply = yield* type(who, `${program} as ${alias}`);
    if (reply._tag !== "accepted") return yield* Effect.die(new Error(JSON.stringify(reply)));
    steps++;
    const rows = yield* until(
      "the start of the step",
      Effect.map(read(store, "os/steps"), (all) =>
        all.length >= steps ? all.map(({ body }) => body) : undefined,
      ),
    );
    const { result } = Schema.decodeUnknownSync(
      Schema.Struct({
        result: Schema.Struct({ to: Schema.Struct({ name: Process.Name, id: Process.Id }) }),
      }),
    )(rows.at(-1));
    return result.to;
  });
  /** Start a step under a name that another process had, as soon as that one is gone. */
  const renew = Effect.fnUntraced(function* (program: "box" | "relay" | "retry", alias: string) {
    yield* until(
      "the name to be free",
      Effect.map(type("noor", `@${alias} quit`), (reply) =>
        reply._tag === "accepted" ? undefined : reply,
      ),
    );
    return yield* step(program, alias);
  });
  const flow = Effect.gen(function* () {
    const owner = yield* until("the room's flow", flowId);
    return { name: roomName(here.id), id: owner, computer: f.computer, room: here.id };
  });
  const record = Effect.flatMap(flow, (to) => read(store, "os/connections/" + to.id));
  const answers = Effect.map(record, (rows) =>
    rows.flatMap((row): Answer[] =>
      row.type === "decision"
        ? [
            {
              ...Schema.decodeUnknownSync(Row)(row.body),
              number: row.revision,
              position: row.position,
            },
          ]
        : [],
    ),
  );
  /** The removals the room saved, read as plain data. */
  const removals = Effect.map(record, (rows) =>
    rows.flatMap(({ type, id, position, body }) =>
      type === "removed" ? [{ id, position, ...Schema.decodeUnknownSync(Removal)(body) }] : [],
    ),
  );
  /** Wait for the room's answer to one accepted line. */
  const answered = Effect.fnUntraced(function* (send: { issuer: string; local: string }) {
    return yield* until(
      "the room's answer to the line",
      Effect.map(answers, (rows) =>
        rows.find((r) => r.send.issuer === send.issuer && r.send.local === send.local),
      ),
    );
  });
  const mail = Effect.fnUntraced(function* (position: number) {
    const to = yield* flow;
    const rows = yield* read(store, InboxLedger.streamOf(to.name));
    return mailOf(rows.find((row) => row.position === position)!);
  });
  /** Type a connection, and give the saved answer once the room has it. */
  const wire = Effect.fnUntraced(function* (who: Who, line: string, key?: Program.DeliveryId) {
    const reply = yield* type(who, line, key);
    if (reply._tag !== "accepted") return yield* Effect.die(new Error(JSON.stringify(reply)));
    const { send } = yield* mail(reply.position);
    return { ...(yield* answered(send)), at: reply.position };
  });
  /** Type `disconnect` before a line, and give the row it saved once the room has it. */
  const off = Effect.fnUntraced(function* (who: Who, line: string, key?: Program.DeliveryId) {
    const reply = yield* type(who, "disconnect " + line, key);
    if (reply._tag !== "accepted") return yield* Effect.die(new Error(JSON.stringify(reply)));
    const { send } = yield* mail(reply.position);
    const row = yield* until(
      "the room's answer to the removal",
      Effect.map(removals, (all) => all.find(({ id }) => id === keyOf(send))),
    );
    return { ...row, send, at: reply.position };
  });
  /** One reader of the room's own lines, as a prompt follows them. Each run gives what is new since the last. */
  const follow = Effect.fnUntraced(function* (who: Who, history = true) {
    const { runner, sendDoor } = yield* connect(rooms, people[who]);
    const touched: string[] = [];
    // It changes no row, so what the host holds in memory for this Ledger stays true.
    const ledger = Ledger.of({
      ...runner,
      transaction: (step) =>
        runner.transaction((tx, prefix) =>
          step(
            {
              ...tx,
              read: (stream, ...rest) => {
                touched.push(stream);
                return tx.read(stream, ...rest);
              },
            },
            prefix,
          ),
        ),
    });
    const origin = { _tag: "project", project: f.project, root } as const;
    const { client } = projectPosts(
      ledger,
      f.computer,
      origin,
      people[who],
      memoryContent(),
      {},
      rooms,
    );
    const run = Effect.provideService(SendDoor, sendDoor);
    const pin = yield* client.open(here.path).pipe(run);
    const to = yield* flow;
    let after: JobQuery["after"];
    const change = (_tag: "join" | "leave") =>
      Effect.gen(function* () {
        const { state } = yield* client.membership(pin);
        const local = delivery(_tag + serial++);
        yield* client.change({ _tag, read: pin, expected: state.revision, local, sentAt: 0 });
      }).pipe(run);
    const next = Effect.gen(function* () {
      touched.length = 0;
      const lines = [];
      for (;;) {
        const reply = yield* client.followJobs({
          read: pin,
          follow: delivery("reader" + who),
          ...(history ? { history } : {}),
          ...(after ? { after } : {}),
        });
        after = reply.after;
        for (const { job, position, text, occurrence } of reply.rows)
          if (job.id === to.id) lines.push({ who: job.name, text, position, occurrence });
        if (!reply.more) return lines;
      }
    }).pipe(run);
    /** How often the last run read one stream. */
    const reads = (name: string) => touched.filter((stream) => stream === name).length;
    return { next, join: change("join"), touched: () => [...new Set(touched)], reads };
  });
  /** One reader's whole replies, as a laptop gets them. `through` stands between these requests and the store. */
  const reader = Effect.fnUntraced(function* (
    chain: Chain,
    through: (ledger: Ledger["Service"]) => Ledger["Service"] = (ledger) => ledger,
    /** Readers with one name follow each job as one prompt, so their places can be compared. A new prompt has a name of its own. */
    follow = "whole",
  ) {
    const { runner, sendDoor } = yield* connect(rooms, chain);
    const { client } = projectPosts(
      through(Ledger.of({ ...runner })),
      f.computer,
      { _tag: "project", project: f.project, root },
      chain,
      memoryContent(),
      {},
      rooms,
    );
    const run = Effect.provideService(SendDoor, sendDoor);
    const pin = yield* client.open(here.path).pipe(run);
    /** One request. With `live` it is that of a prompt that already printed the history. */
    const ask = (after?: JobQuery["after"], live = false) =>
      run(
        client.followJobs({
          read: pin,
          follow: delivery(follow),
          ...(live ? {} : { history: true as const }),
          ...(after ? { after } : {}),
        }),
      );
    /** Every reply until one is not full, as a prompt asks. */
    const all = Effect.fnUntraced(function* (from?: JobQuery["after"], live?: boolean) {
      const rows: JobRow[] = [];
      for (let after = from, pages = 1; ; pages++) {
        const reply: JobReply = yield* ask(after, live);
        rows.push(...reply.rows);
        after = reply.after;
        if (!reply.more) return { rows, after, pages };
      }
    });
    /** The file of the room as this reader gets it, with or without their private replies. */
    const file = (format: "text" | "jsonl", includeMine: boolean) =>
      run(Effect.map(client.exportRoom(pin, { format, includeMine }), ({ body }) => body));
    return { ask, all, file };
  });
  let serial = 0;
  /** Put one message in the room's inbox as a host does, past every check of a prompt. */
  const post = Effect.fnUntraced(function* (
    message: Schema.Json,
    local: string = "raw" + serial++,
  ) {
    const to = yield* flow;
    const senders = people.noor;
    const readers = readersOf(senders);
    const send = { issuer: root, local: delivery(local) };
    const request = {
      send,
      project: f.project,
      home: f.computer,
      requester: readers[0],
      senders: readers,
      to,
    };
    const claim = { ...request, fingerprint: yield* digest({ ...request, message }) };
    const { runner } = yield* stamped(Context.make(Ledger, store), senders);
    const { entry, position } = yield* runner.transaction((tx) => {
      const decision = placeMail(tx, claim, to, message, { flow: { send, to } });
      const body = { ...claim, decision };
      Result.getOrThrow(tx.append("os/sends", keyOf(send), { type: "decision", body }));
      return decision;
    });
    return { send, step: Program.DeliveryId.make(entry), position };
  });
  /** The seam the host's watcher replaces: one empty message, and the end of the step it starts. */
  const look = Effect.fnUntraced(function* () {
    const { step, position } = yield* post({ _tag: "look" });
    yield* ended(step);
    return position;
  });
  /** Save what the host of a step saves when its life breaks off, and when the next one is up. In between it holds its name. */
  const fact = Effect.fnUntraced(function* (
    step: { readonly name: typeof Process.Name.Type },
    make: (pid: string) => Schema.JsonObject,
    who: Who = "noor",
  ) {
    const stream = ProcessLedger.streamOf(step.name);
    const last = (yield* read(store, stream)).findLast(({ type }) => type === "started")!;
    const { runner } = yield* stamped(Context.make(Ledger, store), people[who]);
    const started = Schema.decodeUnknownSync(Schema.JsonObject)(last.body);
    const body = { ...make(String(started.pid)) };
    const type = String(body._tag);
    yield* runner.append(stream, EntryId.make("fact" + serial++), {
      type,
      body: type === "started" ? { ...started, ...body } : body,
    });
  });
  const away = (step: { readonly name: typeof Process.Name.Type }) =>
    fact(step, (pid) => ({
      _tag: "exited",
      pid,
      reason: { _tag: "defect", class: "Error" },
      down: true,
    }));
  const back = (step: { readonly name: typeof Process.Name.Type }) =>
    Effect.suspend(() => fact(step, () => ({ _tag: "started", pid: id() })));
  /** No life of the step follows the last one. It was never told to stop. */
  const over = (step: { readonly name: typeof Process.Name.Type }, who?: Who) =>
    fact(step, (pid) => ({ _tag: "ended", pid }), who);
  /** Mark a step as one that a confirmed stop is ending. The stop itself is not ours to test. */
  const stopping = Effect.fnUntraced(function* (step: {
    readonly name: typeof Process.Name.Type;
    readonly id: typeof Process.Id.Type;
  }) {
    const { runner } = yield* stamped(Context.make(Ledger, store), people.noor);
    const identity = { _tag: "stamped", senders: people.noor };
    const body = {
      _tag: "stopping",
      process: step.name,
      id: step.id,
      operation: "stop" + serial++,
    };
    yield* runner.transaction((tx) =>
      appendChecked(
        store,
        tx,
        ProcessLedger.streamOf(step.name),
        EntryId.make("stopping:" + step.id),
        { type: "stopping", body },
        identity,
        () => true,
      ),
    );
  });
  /** What the host's watcher will ask: the room's own answer, without a turn. */
  const peek = Effect.fnUntraced(function* () {
    const to = yield* flow;
    const { project } = f;
    const { executable } = rooms;
    const {
      blocked,
      id: news,
      streams,
    } = yield* oldest({ ledger: store, project, executable }, to);
    const heads = yield* store.transaction(
      (tx) => new Map(streams.map((stream) => [stream, tx.head(stream).revision])),
    );
    return { said: news ? "work" : blocked ? "blocked" : "nothing", news, blocked, heads };
  });
  /** The host's watcher by hand: a message only when there is work, and one message for one id however often it is asked. */
  const watched = Effect.fnUntraced(function* () {
    // With a real watch the law only lets time pass.
    for (let round = 0; watchers && round < 80; round++) {
      const { said, news } = yield* peek();
      if (!news) return said;
      yield* rest(1);
    }
    if (watchers) return yield* Effect.die(new Error("the watch is never done"));
    for (let round = 0; round < 40; round++) {
      const { said, news } = yield* peek();
      if (!news) return said;
      const told = (yield* read(store, "os/sends")).some(
        ({ id: key }) => key === keyOf({ issuer: root, local: news }),
      );
      if (told) return yield* Effect.die(new Error("the same news again: " + news));
      yield* ended((yield* post({ _tag: "look" }, news)).step);
    }
    return yield* Effect.die(new Error("the room is never done"));
  });
  /** Let the clock run for so many rounds of a watch. The host signs in real time, so each one leaves it a moment. */
  const rest = Effect.fnUntraced(function* (count: number) {
    for (let i = 0; i < count; i++) {
      yield* TestClock.adjust(recheck);
      for (let n = 0; n < 100; n++) yield* Effect.yieldNow;
      if (i % 10 === 0) yield* Effect.promise(() => new Promise((done) => setTimeout(done, 1)));
    }
  });
  /** What the room's own host asked its flow. */
  const asked = Effect.gen(function* () {
    const to = yield* flow;
    return (yield* read(store, InboxLedger.streamOf(to.name)))
      .map((row) => ({ id: row.id, metadata: row.metadata, mail: mailOf(row) }))
      .filter(({ mail }) => mail.send.issuer === to.id);
  });
  /** Pause a room's flow or let it go on. No command does that today, so the law writes the rows one would. */
  const hold = Effect.fnUntraced(function* (action: "pause" | "resume") {
    const to = yield* flow;
    const local = delivery("hold" + serial++);
    const request = { _tag: action, local, name: to.name, to };
    const claim = {
      project: f.project,
      computer: f.computer,
      senders: people.noor,
      issuer: root,
      request,
    };
    const policy = {
      room: to.room,
      project: "neutral",
      everyone: "neutral",
      roles: [],
      individuals: [],
    };
    const { runner } = yield* stamped(Context.make(Ledger, store), people.noor);
    const key = controlKey({ issuer: root, request });
    yield* runner.transaction((tx) => {
      const last = tx.head("os/pauses").revision
        ? Result.getOrThrow(rows(tx, "os/pauses")).at(-1)!
        : undefined;
      const prior = action === "resume" ? last!.id : null;
      const { position, revision } = Result.getOrThrow(
        tx.append("os/pauses", key, { type: action, body: { claim, policy, prior } }),
      );
      const decision = { _tag: "accepted", entry: key, revision, position };
      Result.getOrThrow(
        tx.append("os/controls", key, { type: "pause", body: { claim, decision, policy } }),
      );
    });
  });
  /** Wait until the room is done with one message. */
  const ended = Effect.fnUntraced(function* (step: Program.DeliveryId) {
    const to = yield* flow;
    yield* until(
      "the end of the look",
      store
        .transaction((tx) => ({
          end: ProcessLedger.readStepPosition(tx, to.name, to.id, step),
        }))
        .pipe(
          Effect.flatMap(({ end }) => end),
          Effect.map(Option.getOrUndefined),
        ),
    );
  });
  /** What the sender of one line reads, once the room has answered it. */
  /** One prompt that waits for the answer to one line of its own. Each run is one look at the room. */
  const listen = Effect.fnUntraced(function* (who: Who, send: Answer["send"]) {
    const { p, sendDoor } = yield* connect(rooms, people[who]);
    const { read: pin } = yield* (yield* f.browser(people[who], source)).open(here.path);
    // As a prompt does: it remembers its own line, reads the answer and hands its window one row that only this reader sees.
    const to = yield* flow;
    const rows = yield* Effect.map(read(store, InboxLedger.streamOf(to.name)), (all) =>
      all.map(mailOf),
    );
    const { message } = rows.find(({ send: { local } }) => local === send.local)!;
    const starts = promptStarts();
    const request = {
      source: "",
      range: { start: 0, end: 0 },
      room: pin,
      message,
      selections: [],
      endpoints: [],
      shared: true as const,
      to,
    };
    starts.remember(p.starts, send, request);
    return Effect.gen(function* () {
      yield* p.notices(pin);
      const [report] = yield* starts.read(pin, false);
      const row = report && startRow(pin, who, report);
      return row?._tag === "refusal" && row.reader === JSON.stringify(pin.readers)
        ? row.text
        : undefined;
    }).pipe(Effect.provideService(SendDoor, sendDoor));
  });
  const told = (who: Who, send: Answer["send"]) => Effect.flatten(listen(who, send));

  /** The sends the room's connections chose, with each one's sender chain and whether it was accepted. */
  const sends = Effect.gen(function* () {
    const to = yield* flow;
    const rows = yield* read(store, "os/sends");
    return rows.flatMap((row) => {
      const sent = Schema.decodeUnknownSync(Sent)(row.body);
      return sent.send.issuer === to.id && sent.to.id !== to.id
        ? [{ ...sent, position: row.position }]
        : [];
    });
  });
  /** The sends this person can see. */
  const seen = Effect.fnUntraced(function* (who: Who) {
    const { p, sendDoor } = yield* connect(rooms, people[who]);
    return yield* p.find().pipe(Effect.provideService(SendDoor, sendDoor));
  });
  /** What a prompt of this person tells of their own sends, and which of them My requests lists, with their places. */
  const own = Effect.fnUntraced(function* (who: Who) {
    const { p, sendDoor } = yield* connect(rooms, people[who]);
    const { read: pin } = yield* (yield* f.browser(people[who], source)).open(here.path);
    return yield* Effect.gen(function* () {
      const told = (yield* p.notices(pin)).map(({ text }) => text);
      const { team } = yield* p.inspect({ read: pin });
      const places = team.flatMap(({ receipt }) =>
        receipt._tag === "placed" ? [receipt.position] : [],
      );
      return { told, requests: team.map(({ send }) => send.local), places };
    }).pipe(Effect.provideService(SendDoor, sendDoor));
  });
  /** Send any message as Noor, as a client of the project can. */
  const submit = Effect.fnUntraced(function* (message: Schema.Json) {
    const { p, sendDoor } = yield* connect(rooms, people.noor);
    return yield* p
      .submit(yield* flow, delivery("client" + serial++), message)
      .pipe(Effect.provideService(SendDoor, sendDoor));
  });
  /** What a step said, with the place of each word in the project's order. */
  const events = Effect.fnUntraced(function* (
    of: { name: string; id: string },
    count: number,
    still?: boolean,
  ) {
    const rows = yield* until(
      `${count} saved words`,
      Effect.map(read(store, `journal/${of.name}#${of.id}`), (all) => {
        const said = all.flatMap(wordsIn);
        return said.length >= count ? said : undefined;
      }),
      still,
    );
    return rows;
  });
  /**
   * From here on this step's timers were set by the start file, or name nobody, as a timer that an older build fired. No line and no start
   * makes such a step: a room's flow starts its steps for a person, and takes no work for one from the start file.
   */
  const timersOf = (of: { name: string; id: string }, asker: "file" | "nobody") =>
    askers.set(`journal/${of.name}#${of.id}`, asker === "file" ? byFile(f.project) : asker);
  const access = (operation?: "Delete") =>
    Effect.gen(function* () {
      yield* f.grant(here.id, "user", f.them, operation);
      return (yield* read(f.ledger, grants)).at(-1)!.position;
    });
  /** Ada loses use of the room, or has it again. Noor owns it. */
  const lose = access("Delete");
  const regain = access();
  /** The second row a removal saves. The room's own line for it comes later, so the law writes it as the flow will. */
  const remove = Effect.fnUntraced(function* (number: number) {
    const to = yield* flow;
    const send = { issuer: root, local: delivery("remove" + serial++) };
    const { runner } = yield* stamped(Context.make(Ledger, store), people.noor);
    yield* runner.append("os/connections/" + to.id, keyOf(send), {
      type: "removed",
      body: {
        send,
        to,
        entry: EntryId.make(send.local),
        contributors: people.noor,
        connection: number,
      },
    });
  });
  // A law that fails while the host stands still must not leave it there.
  yield* Effect.addFinalizer(() =>
    Effect.forEach(pauses, ({ gate }) => Deferred.succeed(gate, undefined)),
  );
  return {
    ...f,
    root,
    people,
    rounds,
    heard,
    output,
    roomId,
    type,
    typeAs,
    reader,
    promptAs,
    step,
    renew,
    flow,
    starting,
    record,
    answers,
    removals,
    wire,
    off,
    exec,
    follow,
    answered,
    mail,
    post,
    look,
    peek,
    away,
    back,
    over,
    stopping,
    watched,
    fault,
    rest,
    asked,
    hold,
    reads: () => taken,
    ended,
    told,
    listen,
    sends,
    seen,
    own,
    submit,
    events,
    timersOf,
    lose,
    regain,
    remove,
    close,
    open,
    reopen: Effect.andThen(close, open),
    /** Restart the host without one program, or with all of them again. Every prompt is opened anew. */
    without: (program?: string) =>
      Effect.andThen(
        close,
        Effect.suspend(() => {
          prompts.clear();
          missing = program && packs + "/" + program;
          return open;
        }),
      ),
    /** A second room on the same host. From here on every helper speaks of that one, until `enter` changes it back. */
    second: Effect.gen(function* () {
      const first = here;
      const [id, name] = [roomId + "x", f.name + "x"];
      yield* found(id, name);
      here = { id, path: "/public/" + name };
      return [first, here] as const;
    }),
    enter: (room: typeof here) => {
      here = room;
    },
    until,
    /** Stop the host at one row of its own, until it is released or closed. */
    pause: Effect.fnUntraced(function* (match: Pause["match"]) {
      const one = {
        match,
        reached: yield* Deferred.make<void>(),
        gate: yield* Deferred.make<void>(),
      };
      pauses.push(one);
      return {
        reached: until(
          "the place to stop at",
          Effect.map(Deferred.isDone(one.reached), (done) => done || undefined),
        ),
        release: Deferred.succeed(one.gate, undefined),
      };
    }),
  };
});
export type World = Effect.Success<ReturnType<typeof world>>;
export type Step = Effect.Success<ReturnType<World["step"]>>;
type Who = keyof World["people"];
type Heard = "check" | "note";

/** Every person behind a line or a word, in order. Only Ada can lose access here. */
const names = { ada: ["ada"], noor: ["noor"], byAda: ["ada", "noor"], byNoor: ["noor", "ada"] };
/**
 * What must be sent, by a short walk over the places the Ledger gave: for each word a step said, in order, every connection that was
 * there first and still stands. It knows nothing of how the room works that out.
 */
export const track = (f: World) => {
  const lines: { at: number; who: Who; from: string; event: string; to: Step; input: Heard }[] = [];
  const words: { at: number; who: Who | "file"; from: string; event: string; commit: string }[] =
    [];
  const breaks: number[] = [];
  const removed = new Set<number>();
  const said = new Map<string, number>();
  const sent: { to: string; input: Heard; commit: string; who: string[] }[] = [];
  const refused: string[] = [];
  let taken = 0;
  let serial = 0;
  const broken = (who: Who, after: number) =>
    names[who].includes("ada") && breaks.some((at) => at > after);
  const hear = Effect.fnUntraced(function* (
    who: Who | "file",
    from: Step,
    commit: string,
    still?: boolean,
  ) {
    const count = (said.get(from.id) ?? 0) + 1;
    said.set(from.id, count);
    const word = (yield* f.events(from, count, still))[count - 1]!;
    expect(word.data).toEqual({ commit });
    words.push({ at: word.position, who, from: from.id, event: word.name, commit });
    return word.position;
  });
  const line = (who: Who, from: Step, event: string, to: Step, input: Heard, at: number) =>
    lines.push({ at, who, from: from.id, event, to, input });
  return {
    line,
    wire: Effect.fnUntraced(function* (
      who: Who,
      [from, a]: readonly [Step, string],
      [to, b]: readonly [Step, string],
      input: Heard = "check",
      event = "said",
    ) {
      const map = input === "note" ? " { why: commit }" : "";
      const answer = yield* f.wire(who, `@${a}: ${event} -> @${b}.${input}${map}`);
      expect(answer.result).toMatchObject({ _tag: "connected" });
      line(who, from, event, to, input, answer.at);
      return answer;
    }),
    /** A step says one word, and its place is read back. */
    say: Effect.fnUntraced(function* (
      who: Who,
      [from, a]: readonly [Step, string],
      verb: "say" | "fail" | "end" = "say",
      still?: boolean,
    ) {
      const commit = "c" + serial++;
      const reply = yield* f.type(who, `@${a} ${verb} --commit ${commit}`);
      expect(reply).toMatchObject({ _tag: "accepted" });
      return yield* hear(who, from, commit, still);
    }),
    /** A step says one word on a timer that this person asked for, or the start file. */
    later: Effect.fnUntraced(function* (who: Who | "file", [from, a]: readonly [Step, string]) {
      if (who === "file") f.timersOf(from, who);
      const reply = yield* f.type(who === "file" ? "noor" : who, `@${a} later`);
      expect(reply).toMatchObject({ _tag: "accepted" });
      return yield* hear(who, from, "timed");
    }),
    lose: Effect.map(f.lose, (at) => breaks.push(at)),
    /** From here on nothing new is chosen for the connection of this line. */
    cut: ({ at }: { at: number }) => removed.add(at),
    remove: Effect.fnUntraced(function* ({ at, number }: Answer & { at: number }) {
      yield* f.remove(number);
      removed.add(at);
    }),
    /** Look until nothing is left, then compare every send there ever was. */
    drain: Effect.fnUntraced(function* () {
      const open = words.slice(taken).toSorted((a, b) => a.at - b.at);
      for (let i = 0; i <= open.length; i++) yield* f.look();
      taken = words.length;
      for (const word of open)
        for (const one of lines)
          if (
            one.at < word.at &&
            one.from === word.from &&
            one.event === word.event &&
            !removed.has(one.at) &&
            !broken(one.who, one.at)
          ) {
            // Nobody can answer for a word of the start file, and nobody's use of the room can end it.
            if (word.who === "file" || broken(word.who, word.at)) refused.push(one.to.id);
            else
              sent.push({
                to: one.to.id,
                input: one.input,
                commit: word.commit,
                who: [...new Set([...names[word.who], ...names[one.who]])],
              });
          }
      const chosen = yield* f.sends;
      const accepted = chosen.filter(({ decision }) => decision._tag === "accepted");
      expect(chosen.filter((row) => !accepted.includes(row)).map(({ to }) => to.id)).toEqual(
        refused,
      );
      expect(accepted.map(({ to }) => to.id).toSorted()).toEqual(
        sent.map(({ to }) => to).toSorted(),
      );
      const got = yield* f.until(
        "every accepted send at its step",
        Effect.sync(() => {
          const once = new Map(f.heard.map((one) => [one.child + one.id, one]));
          return once.size >= sent.length ? [...once.values()] : undefined;
        }),
      );
      const human = { [f.guest.actsFor]: "ada", [f.host.actsFor]: "noor" };
      const Identity = Schema.Struct({
        senders: Schema.Array(Schema.Struct({ actsFor: Schema.String })),
      });
      const plain = (one: (typeof sent)[number]) => JSON.stringify(one);
      expect(
        got
          .map(({ child, input, commit, senders }) =>
            plain({
              to: child,
              input: input as Heard,
              commit,
              who: Schema.decodeUnknownSync(Identity)(senders).senders.map(
                ({ actsFor }) => human[actsFor]!,
              ),
            }),
          )
          .toSorted(),
      ).toEqual(sent.map(plain).toSorted());
      return { sent: sent.length, refused: refused.length };
    }),
  };
};
/** Each law names the cases it has to reach. One that is missing fails the law. */
export const reach = (...cases: string[]) => {
  const left = new Set(cases);
  return {
    hit: (name: string) => expect(left.delete(name) || cases.includes(name)).toBe(true),
    all: () => expect([...left]).toEqual([]),
  };
};

/** The room's flow is about to save that it heard a message, or what a message came to. */
export const flowSaves = (stream: string) => stream.startsWith("journal/rooms/");
export const flowReads = (stream: string, type: string) =>
  stream.startsWith("os/connections/") && type === "read";
export const flowAnswers = (stream: string, type: string) =>
  stream.startsWith("os/connections/") && type === "decision";
export const stepExits = (stream: string, type: string) =>
  stream.startsWith("processes/steps/") && type === "exited";
const Word = Schema.Struct({ name: Schema.String, data: Schema.JsonObject });
const Success = Schema.Struct({
  record: Schema.Struct({
    msg: Schema.Struct({
      value: Schema.Struct({
        // A script's word also carries the sender behind it.
        events: Schema.Array(Schema.Union([Word, Schema.Struct({ event: Word })])),
      }),
    }),
  }),
});
const said = Schema.decodeUnknownOption(Success);
const wordsIn = (row: Entry) =>
  Option.match(said(row.body), {
    onNone: () => [],
    onSome: ({ record }) =>
      record.msg.value.events.map((word) => ({
        ...("event" in word ? word.event : word),
        position: row.position,
      })),
  });
