import dns from "node:dns";
import { realpath } from "node:fs/promises";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { NoSession } from "@kalfa/agents";
import * as Mac from "@kalfa/agents/mac";
import * as Agent from "@kalfa/agents/program";
import { client, handshake, hold, peer } from "@kalfa/agents/test/peer";
import {
  AgentId,
  AgentName,
  Membership,
  Sender,
  Sheet,
  Change,
  ProjectId,
  HumanId,
  Signed,
  SignIn,
} from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { Ledger, RemoteLedger, Revision } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import type { RootedHost, TerminalUpdate } from "@kalfa/os/node";
import manifest from "@kalfa/os/package.json" with { type: "json" };
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import {
  type Cause,
  Context,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Option,
  Queue,
  Schedule,
  Result,
  Schema,
  Stream,
  Terminal,
} from "effect";
import { TerminalCapabilities } from "effect/cli";
import { vi } from "vitest";
import { WebSocket } from "ws";

const folder = (n: number) => ({ device: "1", inode: String(n), path: "/worker-" + n });
const fire = (name: string, input?: string, shift = false): Terminal.UserInput => ({
  input: Option.fromUndefinedOr(input),
  key: { name, shift, ctrl: false, meta: false },
});
const program = Agent.supervise(Schedule.spaced("1 second"));
// CI runs against source without racing the OS integration build. After a
// package build, run with vitest --mode production to exercise both shipped
// entries. Never import both copies of the OS permissions into one process.
const published = (subpath: "." | "./node") =>
  new URL(
    manifest.publishConfig.exports[subpath].default,
    import.meta.resolve("@kalfa/os/package.json"),
  ).href;
const installed = Schema.is(
  Schema.Struct({ env: Schema.Struct({ MODE: Schema.Literal("production") }) }),
)(import.meta);
const consumer = Effect.promise(async (): Promise<typeof import("@kalfa/os/node")> =>
  installed ? import(published("./node")) : import("@kalfa/os/node"),
);
const api = Effect.promise(async (): Promise<typeof import("@kalfa/os")> =>
  installed ? import(published(".")) : import("@kalfa/os"),
);
const n = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99 }));
const draws = { id: n, word: n, order: Schema.Boolean };
const story = Effect.fnUntraced(function* (draw: { id: number; word: number; order: boolean }) {
  const os = yield* consumer;
  const { SendDoor } = yield* api;
  const fs = yield* FileSystem.FileSystem;
  const scratch = Effect.flatMap(fs.makeTempDirectoryScoped(), (p) =>
    Effect.promise(() => realpath(p)),
  );
  const original = dns.lookup;
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      vi.spyOn(dns, "lookup").mockImplementation((host, ...args) => {
        if (host !== "mini.local" && host !== "127.0.0.1") throw new Error("unexpected network");
        Reflect.apply(original, dns, ["127.0.0.1", ...args]);
      }),
    ),
    (spy) => Effect.sync(() => spy.mockRestore()),
  );
  const key = Effect.fnUntraced(function* (name: string) {
    const label = Sheet.Label.make(name);
    return Result.getOrThrow(Sheet.signer((yield* Sheet.make(label)).words, label));
  });
  const device = yield* key("device");
  const command = yield* key("host");
  const human = HumanId.make("person" + draw.id);
  const f = {
    project: ProjectId.make("project" + draw.id),
    computer: Process.Place.make("project"),
    owner: human,
    member: human,
    other: device,
    device,
    host: Sender.cases.command.make({ key: command.key, actsFor: human }),
  };
  const file = join(yield* scratch, "project.db");
  const place = Process.Place.make("personal");
  const options = {
    file,
    computer: os.Computer.cases.project.make({ project: f.project, place: f.computer }),
    authorityHome: yield* scratch,
    senders: [f.host],
    programs: [],
  } as const;

  const home = yield* scratch;
  const prepared = yield* os.prepare(f.project, f.member, f.other, home);
  let installer: RootedHost | undefined;
  const project = yield* os.openWith({ ...options, programs: [program] as const }, (host) => {
    installer = host;
    return Effect.succeed(
      Context.make(
        Agent.Turns,
        Agent.Turns.of({
          contract: Agent.operation,
          call: () => Effect.die("unbound turn"),
          retire: () => Effect.void,
        }),
      ),
    );
  });
  const { ledger, installShares } = installer!;
  const members = yield* Membership.make.pipe(
    Effect.provide(Identity.layer),
    Effect.provideService(RemoteLedger, ledger),
  );
  yield* members.submit(
    yield* Signed.make(
      Change.Created.make({
        project: f.project,
        human,
        device: device.key,
        sheet: (yield* key("sheet")).key,
      }),
      device,
    ),
  );
  yield* members.submit(
    yield* Signed.make(
      Change.Granted.make({ project: f.project, key: command.key, kind: "command" }),
      device,
    ),
  );
  const challenge = SignIn.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
  expect(
    Result.getOrThrow(
      SignIn.check(
        Option.getOrThrow(yield* members.view),
        yield* SignIn.prove(f.project, challenge, command),
        challenge,
      ),
    ),
  ).toEqual(f.host);
  const service = project.gateway!;
  const binding = yield* service.register(prepared);
  const input = JSON.stringify(
    yield* service.setup({ name: "sharing", hostname: "mini.local", bind: "127.0.0.1", port: 0 }),
  );
  const laptop = yield* os.open({
    computer: os.Computer.cases.personal.make({ project: f.project, place, owner: f.member }),
    file: join(home, "history.db"),
    senders: [binding.sender],
    programs: [],
  });
  const attach = yield* laptop.attach(binding, []);
  const onLaptop = <A, E, R>(e: Effect.Effect<A, E, R | import("@kalfa/os").SendDoor>) =>
    Effect.provideService(e, SendDoor, laptop.fileDoor!);
  const files = laptop.files!;
  const initial = yield* onLaptop(
    files.save({
      at: { room: "home-bin", name: "land.fab" },
      request: Program.DeliveryId.make("create"),
      base: { _tag: "absent" },
      text: "fixes 1",
    }),
  );
  const text = "fixes 2\n# private " + draw.id;
  const saved = yield* onLaptop(
    files.save({
      at: { room: "home-bin", name: "land.fab" },
      request: Program.DeliveryId.make("edit"),
      base: { _tag: "current", id: initial.id, revision: initial.revision },
      text,
    }),
  );
  const runner = installer!.agentLedger!;

  const book = yield* Ledger.pipe(Effect.provide(Memory.layer()));
  const names = draw.order ? ["scout", "forge"] : ["forge", "scout"];
  const workers = names.map((name, i) => {
    const n = 10 + i * 10;
    const agent = Sender.cases.agent.make({
      id: AgentId.make(name + draw.id),
      name: AgentName.make(name),
      actsFor: f.owner,
    });
    const place: Mac.Place = {
      project: f.project,
      owner: f.owner,
      harness: "first",
      uid: 501 + n,
      setup: name,
      folder: folder(n),
      objects: folder(n + 1),
      home: folder(n + 2),
    };
    const first = hold(),
      second = hold();
    const p = peer(n, [...handshake(n), first.receive, second.receive]);
    return { agent, place, first, second, p };
  });
  const clients = new Map<string, Effect.Success<ReturnType<typeof client>>>();
  const pool: Mac.Workers = {
    rows: workers.map(({ place, p }) => ({
      place,
      harness: p.row,
      inspect: () => Effect.succeed({ place, clean: true }),
    })),
    storage: Effect.succeed({ service: folder(1), book: folder(2) }),
    current: (o) =>
      Effect.succeed({
        origin: o,
        owner: f.owner,
        payer: f.owner,
        place: workers.find((w) => w.agent.id === o.work.agent)!.place,
        senders: [binding.sender],
        refuse: () => Effect.void,
      }),
    mayUse: () => Effect.succeed(true),
  };
  const origins = new Map<string, Parameters<typeof pool.current>[0]>();
  const ended = new Set<string>();
  const make = Mac.make(
    book,
    {
      lookup: (input) => {
        const o = origins.get(input.reference);
        return o ? Effect.succeed({ ...input, ...o }) : new NoSession();
      },
      authorize: (o) => Effect.succeed(o.work),
      look: (o) => Effect.succeed(o.work),
      open: (o) => ({
        folder: workers.find((w) => w.agent.id === o.work.agent)!.place.folder.path,
        permissions: { _tag: "reject" },
        declaration: Program.make(o.work.role, {
          args: {},
          inputs: {},
          outputs: {},
          events: {},
          startup: { actions: [] },
          needs: [],
        }),
        caller: {
          sender: o.work.agent,
          check: () => Effect.succeed(true),
          send: () => Effect.void,
        },
      }),
      transport: (server) =>
        Effect.gen(function* () {
          const id = crypto.randomUUID();
          clients.set(id, yield* client(server));
          return [{ name: server.name, command: "/peer", args: [id], env: [] }];
        }),
      send: (r) =>
        Effect.sync(() => {
          ended.add(r.reference);
          return true;
        }),
      failure: () => Effect.die("worker failed"),
      project: {
        admit: () => Effect.succeed({ _tag: "yes" }),
        changed: () => Effect.never,
        record: () => Effect.void,
      },
    },
    pool,
  );
  let mac: Effect.Success<typeof make>;
  const roles = Agent.Turns.of({
    contract: Agent.operation,
    call: (op) => mac.provider.call(op),
    retire: (id, how) => mac.provider.retire(id, how),
  });
  const context = yield* Layer.build(
    Layer.merge(JournalLedger.layer(), SupervisorLedger.layer).pipe(
      Layer.provide(Layer.succeed(RemoteLedger, runner)),
    ),
  );
  const registry = yield* ProcessLedger.recoverOn(runner, {
    programs: [program],
    place: f.computer,
  }).pipe(Effect.provideContext(context), Effect.provideService(Agent.Turns, roles));
  const services = context.pipe(
    Context.add(Ledger, runner),
    Context.add(Process, registry),
    Context.add(Membership, members),
    Context.add(Agent.Turns, roles),
  );
  mac = yield* make.pipe(Effect.provideContext(services));
  const calls = Agent.make({
    signer: f.device,
    error: Schema.Never,
    program,
    home: {
      caller: { name: "root", pid: Process.Pid.make(crypto.randomUUID()) },
      root: installer!.root,
      room: () => Effect.succeed("public"),
      free: () => true,
    },
  });
  const targets = yield* Effect.forEach(workers, ({ agent }) =>
    Effect.gen(function* () {
      const { id: start } = yield* calls
        .summon(
          {
            name: agent.name,
            project: f.project,
            harness: "first",
            model: { typed: null, resolved: null },
            effort: { typed: null, resolved: null },
          },
          agent.id,
        )
        .pipe(Effect.provideContext(services));
      return { agent, start, room: "public", requires: ["public"] };
    }),
  );
  installShares!(mac, targets);
  const ask = Effect.fnUntraced(function* (index: number, again = false) {
    const { agent, start } = targets[index]!;
    const o = {
      start,
      work: {
        agent: agent.id,
        starter: f.member,
        room: "public",
        role: agent.name,
        job: "fixes" + draw.word,
      },
      caller: "signed",
    };
    const data = yield* mac.issue(o, {
      _tag: "prompt",
      text: "Change two fixes to four",
      script: { name: "land", issuer: binding.issuer, senders: [binding.sender] },
    });
    origins.set(data.reference, o);
    yield* registry.send(
      Process.Name.make(f.owner + "/" + agent.name),
      { _tag: "prompt", data },
      { id: data.reference },
    );
    const wire = yield* (again ? workers[index]!.second : workers[index]!.first).wire.pipe(
      Effect.timeoutOrElse({
        duration: "3 seconds",
        orElse: () => Effect.die("no worker prompt " + index),
      }),
    );
    return { ...data, wire };
  });
  const take = (i: number) => {
    const worker = workers[i]!;
    const params = worker.p.calls.find((c) => c.method === "session/new")?.params;
    const { mcpServers } = Schema.decodeUnknownSync(
      Schema.Struct({
        mcpServers: Schema.Array(
          Schema.Struct({ name: Schema.String, args: Schema.NonEmptyArray(Schema.String) }),
        ),
      }),
    )(params);
    const privateServers = mcpServers.filter((s) => s.name !== worker.agent.name);
    expect(privateServers).toHaveLength(1);
    return clients
      .get(privateServers[0]!.args[0])!
      .callTool({ name: "read", arguments: {} })
      .pipe(
        Effect.map(
          (r) =>
            Schema.decodeUnknownSync(
              Schema.Struct({
                _tag: Schema.Literal("taken"),
                output: Schema.Struct({ script: Schema.JsonObject }),
              }),
            )(r.structuredContent).output.script,
        ),
      );
  };
  const open = Effect.fnUntraced(function* () {
    const { remote } = yield* attach.connect(input);
    const keys = yield* Queue.unbounded<Terminal.UserInput, Cause.Done>();
    const sizes = yield* Queue.unbounded<Terminal.Size, Cause.Done>();
    const frames = yield* Queue.unbounded<string>();
    const updates = yield* Queue.unbounded<TerminalUpdate>();
    const size = (columns: number, rows: number) => Queue.offer(sizes, { columns, rows });
    yield* size(80, 24);
    const terminal = Terminal.make({
      rows: Effect.succeed(28),
      columns: Effect.succeed(120),
      size: Effect.succeed(sizes),
      readInput: Effect.succeed(keys),
      readLine: Effect.die("no line"),
      display: (frame) => Queue.offer(frames, frame).pipe(Effect.asVoid),
    });
    const fiber = yield* onLaptop(
      os.terminal(laptop.fabsh({ remote }), "/public", Stream.fromQueue(updates)),
    ).pipe(
      Effect.provideService(Terminal.Terminal, terminal),
      Effect.provideService(TerminalCapabilities.TerminalCapabilities, {
        canPrompt: true,
        canAnimate: true,
        canColor: false,
      }),
      Effect.forkScoped,
    );
    const see = (needle: string) =>
      Effect.raceFirst(
        Effect.gen(function* () {
          for (;;) {
            const s = yield* Queue.take(frames);
            if (s.includes(needle)) return s;
          }
        }),
        Fiber.join(fiber).pipe(Effect.andThen(Effect.die("terminal closed"))),
      ).pipe(
        Effect.timeoutOrElse({
          duration: "3 seconds",
          orElse: () => Effect.die("missing frame " + needle),
        }),
      );
    yield* see("> ");
    return {
      size,
      see,
      wake: Queue.offer(updates, undefined),
      send: (...ks: Terminal.UserInput[]) => Queue.offerAll(keys, ks),
      close: Fiber.interrupt(fiber),
    };
  });
  const a = yield* open();
  yield* a.send(fire("", "# Change two fixes to four"), fire("return"));
  expect(yield* a.see("#   Change two fixes to four")).not.toContain("private");
  expect(clients.size).toBe(0);
  const first = yield* ask(0);
  expect(yield* take(0)).toMatchObject({ available: false });
  yield* a.wake;
  yield* a.see("<tab>");
  yield* a.send(fire("tab"));
  const preview = yield* a.see("Share once");
  for (const word of [
    "Cancel",
    "land.fab",
    saved.revision,
    first.reference,
    names[0]!,
    "fixes 2",
    f.member,
    "Session",
    "no charge",
  ])
    expect(preview).toContain(word);
  yield* a.send(fire("left"), fire("return"));
  yield* a.see("Closed");
  expect(yield* take(0)).toMatchObject({ available: false });
  first.wire.respond({ stopReason: "end_turn" });
  yield* Effect.repeat(
    Effect.sync(() => ended.has(first.reference)),
    { until: Boolean, schedule: Schedule.spaced("5 millis") },
  );
  yield* ask(0, true);
  yield* a.wake;
  yield* a.see("<tab>");
  yield* a.send(fire("tab"));
  yield* a.see("fixes 2");
  const other = yield* ask(1);
  yield* a.wake;
  yield* a.send(fire("right"), fire("return"), fire("return"));
  yield* a.see("Placed in inbox");
  expect(yield* take(1)).toMatchObject({ available: false });
  const copy = yield* take(0);
  expect(copy).toMatchObject({ available: true, name: "land", text, receipt: expect.any(String) });
  expect(yield* take(0)).toMatchObject({ available: false });
  yield* a.close;
  // Interrupt only the signed acknowledgement. The project already placed
  // the second worker's copy. Reconnection must never transfer it again.
  const b = yield* open();
  yield* b.wake;
  yield* b.see("<tab>");
  yield* b.send(fire("tab"));
  expect(yield* b.see("fixes 2")).toContain(other.reference);
  const send = WebSocket.prototype.send;
  let dropped = 0,
    transfers = 0;
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      vi.spyOn(WebSocket.prototype, "send").mockImplementation(function (
        this: WebSocket,
        frame,
        ...args
      ) {
        const text =
          typeof frame === "string"
            ? frame
            : frame instanceof Uint8Array
              ? new TextDecoder().decode(frame)
              : "";
        if (text.includes('"transferShare"')) transfers++;
        if (!dropped && text.includes('"answerCall"') && text.includes('"delivered"')) {
          dropped++;
          return this.close(1000);
        }
        Reflect.apply(send, this, [frame, ...args]);
      }),
    ),
    (spy) => Effect.sync(() => spy.mockRestore()),
  );
  yield* b.send(fire("right"), fire("return"));
  yield* b.see("Waiting");
  expect(dropped).toBe(1);
  yield* b.close;
  yield* members.submit(
    yield* Signed.make(
      Change.Left.make({ project: f.project, agent: workers[1]!.agent.id }),
      device,
    ),
  );
  const c = yield* open();
  yield* c.wake;
  yield* c.see("Placed in inbox · @" + f.owner + "/" + names[1]);
  expect(transfers).toBe(1);
  expect(yield* take(1)).toMatchObject({ available: false });
  yield* c.close;
  expect(
    workers.map(({ p }) => p.calls.filter((c) => c.method === "session/prompt").length),
  ).toEqual([2, 1]);
  for (const stream of yield* Stream.runCollect(ledger.streams("")))
    expect(
      JSON.stringify(yield* Stream.runCollect(ledger.read(stream, Revision.make(0)))),
    ).not.toContain("# private");
});
it.live.prop(
  "S13 Share once delivers to the selected worker via " +
    (installed ? "dist/host/node.js" : "@kalfa/os/node"),
  draws,
  (draw) => story(draw).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { arbitrary: { runs: 2 } },
);
