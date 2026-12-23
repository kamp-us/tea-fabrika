// A project whose start-file service dies on one message for as long as it is told to, with its approval page, and two
// people's laptops on real connections. The registry, the guard, the recovery and the page are the installed ones.
import { expect } from "@effect/vitest";
import { defaults, type Entry, EntryId, Ledger, Revision } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Context, Effect, Exit, Layer, Schema, Scope, Stream } from "effect";

import { challengeOf, passkey, type Passkey } from "./Approval.test-support.ts";
import type { Operation } from "./ApprovalWire.ts";
import { acquire } from "./Computer.ts";
import { type actions, job as jobOf, line } from "./Confirmation.test-support.ts";
import { approvals } from "./Control.test-support.ts";
import { controls } from "./Control.ts";
import { projectHost } from "./Gateway.ts";
import { copy, delivery } from "./node.test-support.ts";
import { drive, house } from "./Passkey.test-support.ts";
import { withPage } from "./Passkey.ts";
import { command, request as pause } from "./Pause.test-support.ts";
import { lab, nameOf } from "./ProjectStart.test-support.ts";
import { restartPrompt } from "./RestartPrompt.ts";
import { roomRestarts } from "./RoomRestarts.ts";
import { place as personal } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import { until } from "./StartActs.test-support.ts";
import type { fixture } from "./Tree.test-support.ts";
import { SendDoor } from "./Tree.ts";
import { stamped } from "./Writers.ts";

type Draw = Parameters<typeof fixture>[0];
export const depth = { arbitrary: { runs: runsFor({ fast: 4, full: 10 }) } };
export const many = { arbitrary: { runs: runsFor({ fast: 10, full: 30 }) } };
/** The message it dies on. */
export const cut = 7;
export const service = nameOf("tracker");
type Id = typeof Process.Id.Type;
type Pid = typeof Process.Pid.Type;
type Fields = { readonly [key: string]: Schema.Json };
export const fields = (row: Entry) => row.body as Fields;

/** The project's Ledger. With a file it is that file's, and `again` closes and opens it as another run of the command does. */
const saved = Effect.fnUntraced(function* (
  admitted: Effect.Success<ReturnType<typeof lab>>["admitted"],
  file: string | undefined,
  memory: Ledger["Service"],
) {
  if (file === undefined) return { ledger: memory, again: Effect.void };
  const outer = yield* Effect.scope;
  const open = Effect.gen(function* () {
    const layer = Sqlite.layer(
      Sqlite.fromNodeSqlite(yield* acquire(file)),
      defaults,
      admitted.list,
    ).pipe(Layer.provide(admitted.layer));
    const ledger = Context.get(yield* Layer.build(layer), Ledger);
    admitted.install(ledger);
    return ledger;
  });
  const fresh = Effect.flatMap(Scope.fork(outer), (scope) =>
    Effect.map(Scope.provide(open, scope), (ledger) => ({ ledger, scope })),
  );
  const now = { at: yield* fresh };
  yield* copy(memory, now.at.ledger);
  // A method that somebody took before a reopen still reaches the file as it is open now.
  const ledger = new Proxy(memory, {
    get:
      (_, key: keyof Ledger["Service"]) =>
      (...args: never[]) =>
        Reflect.apply(now.at.ledger[key], now.at.ledger, args),
  });
  return {
    ledger,
    again: Effect.gen(function* () {
      yield* Scope.close(now.at.scope, Exit.void);
      now.at = yield* fresh;
    }),
  };
});

export const world = Effect.fnUntraced(function* (
  draw: Draw,
  options: {
    readonly page?: false;
    readonly root?: false;
    /** Runs in the step of each message, before the service dies. */
    readonly work?: (n: number, build: number) => Effect.Effect<unknown, never, Process>;
    /** Keeps the project in this SQLite file, which each reopen opens again. */
    readonly file?: string;
    /** The needs of the second program, who answers them, and what that program does first in its init. */
    readonly asking?: Pick<Parameters<typeof lab>[1], "needs" | "serving" | "first">;
    /** Opens the project over another view of its Ledger. */
    readonly over?: (ledger: Ledger["Service"]) => Ledger["Service"];
  } = {},
) {
  const outer = yield* Effect.scope;
  const state = { broken: true };
  const ran: number[] = [];
  const f = yield* lab(draw, {
    names: ["tracker", "board"],
    ...(options.asking && { ...options.asking, asks: "board" }),
    work: (n, build) =>
      Effect.gen(function* () {
        ran.push(n);
        yield* options.work?.(n, build) ?? Effect.void;
        if (n === cut && state.broken) return yield* Effect.die(new Error("tracker failed"));
      }),
  });
  for (const person of [f.them, f.me])
    for (const relation of ["user", "reader"]) yield* f.grant("packs", relation, person);
  const memory = yield* f.cut(f.members);
  const disk = yield* saved(f.admitted, options.file, memory);
  const { ledger } = disk;
  const place = { project: f.project, place: f.computer };
  const view = options.over?.(ledger) ?? ledger;
  const open = Effect.fnUntraced(function* (installation = f.installation) {
    const scope = yield* Scope.fork(outer);
    const project = yield* f.open([f.guest], view, false, installation).pipe(Scope.provide(scope));
    const host = yield* projectHost(ledger, place, f.root, installation.programs, {
      rooms: project.rooms,
      options: { packs: f.packs },
    });
    return { project, host, close: Scope.close(scope, Exit.void) };
  });
  const now = { at: yield* open() };
  const h = yield* house(draw, {
    fixture: { ...f, members: f.membership },
    name: "tea-fabrika",
    ...(options.page === false ? { page: false as const } : {}),
    open: () =>
      Effect.succeed({
        raw: ledger,
        register: now.at.host.register,
        base: now.at.host,
        // Read again at each open: a reopened project has a new host.
        page: (page) => Effect.suspend(() => withPage(now.at.host, page)),
      }),
  });
  const lines = ["summon tracker as tracker", "summon board as board"];
  const reports = yield* now.at.project.deploy(f.file("first", lines));
  const actual = reports.find((report) => report.name === service)?.actual;
  if (!actual) return expect.fail("the service did not start");
  const facts = Effect.suspend(() => f.rowsOf(service, ledger));
  const pidsOf = (type: string) =>
    Effect.map(facts, (all) =>
      all.flatMap((row) => (row.type === type ? [fields(row)["pid"] as Pid] : [])),
    );
  const count = (type: string) => Effect.map(pidsOf(type), (all) => all.length);
  const reaches = Effect.fnUntraced(function* (type: string, total: number) {
    yield* until(Effect.map(count(type), (n) => n >= total));
    expect(yield* count(type), `${type} x${total}`).toBeGreaterThanOrEqual(total);
  });
  const stream = (name: string) =>
    Effect.suspend(() => Stream.runCollect(ledger.read(name, Revision.make(0))));
  const rows = stream("os/restarts");
  const admitted = Schema.decodeUnknownSync(
    Schema.Struct({ job: Schema.Struct({ id: Process.Id }), pid: Process.Pid }),
  );
  const lives = Effect.map(stream("os/lives"), (all) =>
    all.flatMap(({ body }) => {
      const { job, pid } = admitted(body);
      return job.id === actual.id ? [pid] : [];
    }),
  );
  /** Sends the message it dies on, and waits until its restarts are used up. */
  const exhaust = Effect.gen(function* () {
    const before = yield* count("ended");
    const sent = yield* now.at.project.work(actual, cut);
    expect(sent._tag).toBe("accepted");
    yield* reaches("ended", before + 1);
    return (yield* pidsOf("started")).at(-1)!;
  });
  const mine = passkey();
  const theirs = passkey();
  yield* h.submit(mine.granted(f.project), f.other);
  yield* h.submit(theirs.granted(f.project), f.device);
  const people = {
    member: { computer: h.mine, key: mine },
    owner: { computer: h.theirs, key: theirs },
  };
  type Person = (typeof people)[keyof typeof people];
  const ask = (
    who: Person,
    request: string,
    more: Partial<Extract<Operation, { _tag: "restart" }>> = {},
  ) =>
    h.ask(who.computer, {
      _tag: "restart",
      request: delivery(request),
      name: service,
      ...more,
    });
  /** The page's side: a finger on the sensor, with this key. */
  const press = Effect.fnUntraced(function* (
    link: string,
    key: Passkey,
    change: (body: string) => string = (body) => body,
    flags?: number,
  ) {
    const { view, tab, pages } = yield* h.claim(link);
    if (view.kind !== "approve") return expect.fail("not an approval");
    const answer = pages.answer(
      tab,
      key.approve(challengeOf(view.stream, view.id, change(view.body)), {
        ...h.policy,
        ...(flags === undefined ? {} : { flags }),
      }),
    );
    return { view, answer };
  });
  /** One whole approval, from the question to the page's end. */
  const approve = Effect.fnUntraced(function* (who: Person, request: string) {
    const page = yield* ask(who, request);
    if (page._tag !== "restartPage") return expect.fail("no page: " + page._tag);
    return yield* Effect.flatMap(press(page.link, who.key), ({ answer }) => answer);
  });
  /** `kalfa program restart @name` on a person's laptop, with a browser that runs `browser` for each link. */
  const terminal = Effect.fnUntraced(function* (
    who: Person,
    name = service,
    browser: (link: string) => Effect.Effect<unknown> = (link) =>
      Effect.flatMap(press(link, who.key), ({ answer }) => answer),
    trusted?: boolean,
  ) {
    const said: string[] = [];
    const opened: string[] = [];
    const run = restartPrompt({
      ask: (op) => h.reach(who.computer, op),
      address: Effect.succeed(h.policy.origin.replace("https:", "wss:") + "/"),
      open: (link) =>
        Effect.sync(() => {
          opened.push(link);
          return true;
        }),
      trusted: trusted === undefined ? undefined : Effect.succeed(trusted),
    });
    yield* drive(
      run(name, undefined, (text) => Effect.sync(() => void said.push(text))),
      opened,
      browser,
    );
    return { said, opened };
  });
  return {
    ...f,
    ledger,
    h,
    state,
    ran,
    now,
    lines,
    actual,
    facts,
    pidsOf,
    count,
    reaches,
    stream,
    rows,
    lives,
    id: delivery,
    /** What fabsh gets on a member's laptop, over one connection that stays open. */
    prompt: Effect.fnUntraced(function* (who: Person, told: () => void) {
      const { computer } = who;
      const link = yield* h.open(computer);
      const shared: string[] = [];
      const opened: string[] = [];
      const calls = routing({
        ledger: computer.ledger,
        computer: { project: f.project, place: personal },
        root: computer.prepared.issuer,
        binding: link.binding,
        programs: [],
        senders: [link.binding.sender],
      });
      const over = {
        ...link,
        exchange: ((op) => {
          shared.push(op._tag);
          return link.exchange(op);
        }) satisfies typeof link.exchange,
      };
      const ask = (op: Operation) => h.reach(computer, op);
      const run = restartPrompt({
        ask,
        address: Effect.succeed(h.policy.origin.replace("https:", "wss:") + "/"),
        open: (link) =>
          Effect.sync(() => {
            opened.push(link);
            return true;
          }),
        trusted: undefined,
      });
      const restarts = roomRestarts(ask, run, yield* Effect.scope);
      const { sendDoor } = yield* f.bind([f.guest], ledger);
      const remote = restarts(link, over, calls.remote(over), told);
      return {
        remote,
        shared,
        opened,
        shell: now.at.project.p.fabsh({ remote }),
        run: Effect.provideService(SendDoor, sendDoor),
      };
    }),
    /** A process under the reserved name, held, as each kind of runner saves one. No runner here supervises a root. */
    heldRoot: Effect.fnUntraced(function* (kind: "local" | "hosted") {
      const { runner } = yield* stamped(Context.make(Ledger, ledger), [f.host]);
      const last = (yield* pidsOf("started")).at(-1)!;
      const failed = Process.Pid.make(crypto.randomUUID());
      const own = (yield* facts).filter(
        (row) =>
          row.type === "starting" ||
          (["started", "exited", "ended"].includes(row.type) && fields(row)["pid"] === last),
      );
      for (const row of own) {
        const text = JSON.stringify(row.body)
          .replaceAll(actual.id, f.root)
          .replaceAll(last, failed)
          .replaceAll('"tracker"', '"root"')
          .replaceAll('"tracker#', '"root#');
        const { parent: _parent, role, local: spent, ...body } = JSON.parse(text);
        // One life, and a policy that gives no other.
        if (body.waits) body.waits = [];
        if (body.request) body.request = JSON.stringify(["app", "start"]);
        const local = spent && { ...spent, restarts: 0 };
        const { waits, ...plain } = body;
        const hosted = {
          ...plain,
          ...(waits ? { restart: { waits, exhaustion: "hold" } } : {}),
          ...(local
            ? {
                decision: {
                  _tag: "stop",
                  delivery: "d",
                  restarts: local.restarts,
                  at: local.at,
                },
              }
            : {}),
        };
        const kept = {
          ...body,
          ...(role ? { role } : {}),
          ...(local ? { local } : {}),
        };
        yield* runner.append(
          ProcessLedger.streamOf(rootName),
          EntryId.make(row.id.replaceAll(actual.id, f.root).replaceAll(last, failed)),
          { type: row.type, body: kind === "local" ? kept : hosted },
        );
      }
      return failed;
    }),
    /** The answer of `ps` to a member who reads the service's room. */
    ps: Effect.scoped(
      Effect.gen(function* () {
        const { computer } = people.member;
        const link = yield* h.open(computer);
        const calls = routing({
          ledger: computer.ledger,
          computer: { project: f.project, place: personal },
          root: computer.prepared.issuer,
          binding: link.binding,
          programs: [],
          senders: [link.binding.sender],
        });
        const remote = calls.remote(link);
        return yield* remote.inspect({ read: yield* remote.posts.open("/packs/sample") });
      }),
    ),
    exhaust,
    people,
    ask,
    press,
    approve,
    terminal,
    offers: (who: Person = people.member) =>
      Effect.map(h.ask(who.computer, { _tag: "restarts" }), (reply) =>
        reply._tag === "restarts" ? reply.offers : expect.fail("no list: " + reply._tag),
      ),
    /** The project's computer stops and starts again, on what is saved. */
    reopen: Effect.fnUntraced(function* (installation?: typeof f.installation) {
      yield* now.at.close;
      yield* disk.again;
      now.at = yield* open(installation);
      yield* h.restart;
    }),
    /** A person's `pause @tracker` or `resume @tracker`. */
    hold: Effect.fnUntraced(function* (action: "pause" | "resume") {
      const { runner } = yield* stamped(Context.make(Ledger, ledger), [f.host]);
      const bound = yield* controls(place, [f.host]);
      const { name, id, room } = actual;
      const ask = pause({ name, id, room, computer: f.computer }, action, action);
      const answer = yield* bound.forRunner(runner, f.root)(command(ask), "prompt", ask);
      expect(answer).toMatchObject({ _tag: "accepted" });
    }),
    /** What a person's `stop @tracker --yes` saves, whether or not anything runs. */
    end: Effect.fnUntraced(function* (action: (typeof actions)[number] = "stop") {
      const chain = [f.host] as const;
      const { runner } = yield* stamped(Context.make(Ledger, ledger), chain);
      const bound = yield* controls(place, chain, approvals().authority);
      const { name, id, room } = actual;
      const ask = jobOf({ name, id, room, computer: f.computer }, action, "end");
      const answer = yield* bound.forRunner(runner, f.root)(line(ask), "prompt", ask);
      expect(answer._tag).toBe("ending");
    }),
  };
});
export const rootName = nameOf("root");
export type World = Effect.Success<ReturnType<typeof world>>;
export const keyOf = (id: Id, failed: Pid) => EntryId.make(`${id}:${failed}`);
