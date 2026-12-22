// Ticket 4190 on an opened project: real SQLite, `setUp` and then `openWith`, as `kalfa project serve` joins them. F2, F6,
// F7 and F8. F6 opens the project with the host that `serve` itself uses. The expected access comes from the model in the test support.
import { dirname, join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { ProjectId, Sender } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { Door } from "@kalfa/kernel";
import { EntryId, Ledger, LedgerMiddleware, type NewEntry, Revision } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { ConnectWait } from "@kalfa/transport";
import {
  Arbitrary,
  type Array as Arrays,
  Context,
  Effect,
  Option,
  Predicate,
  Result,
  Schema,
  Stream,
} from "effect";

import {
  actions,
  approve,
  type Caller,
  depth,
  lists,
  may,
  mayControl,
  planOf,
  rowsOf,
  textOf,
  worlds,
} from "./AccessFile.test-support.ts";
import type { Applied } from "./AccessSetup.ts";
import { approvals } from "./Control.test-support.ts";
import { settings } from "./HostSettings.ts";
import { SendDoor, Tree } from "./index.ts";
import { host } from "./MiniReceiver.ts";
import { delivery, disk, fileOf, loopback, scratch, seed, started } from "./node.test-support.ts";
import { Computer, openWith, prepare as personal, type ProjectHost, setUp } from "./node.ts";
import { native, source, version } from "./Pack.test-support.ts";
import { openPersonal } from "./Personal.ts";
import { prepare, withoutActions } from "./Project.ts";
import type { ProjectPlace } from "./ProjectSetup.ts";
import { dial } from "./ProjectTLS.ts";
import { ScriptHost } from "./Send.ts";
import { StartupHost } from "./Start.ts";
import { draws, fixture } from "./Tree.test-support.ts";
import { once } from "./Up.ts";

const draw = { id: draws.id, word: draws.word };
const job = Program.make("job").pipe(Program.inputs(Schema.Int, () => Effect.void));

/** A project on disk with its members, never set up. */
const lab = Effect.fnUntraced(function* (drawn: { id: number; word: number }, before: (f: any) => Effect.Effect<any, any, any> = () => Effect.void) {
  const f = yield* fixture({ ...drawn, order: true });
  const helper = yield* f.summon;
  const people = { b: f.member, helper: helper.id };
  const computer = Computer.cases.project.make({ project: f.project, place: f.computer });
  const file = yield* fileOf;
  const book = approvals();
  const open = Effect.fnUntraced(function* (
    senders: Arrays.NonEmptyReadonlyArray<Sender>,
    access?: Applied,
    look: (host: ProjectHost) => Effect.Effect<void> = () => Effect.void,
  ) {
    let host: ProjectHost | undefined;
    const runner = yield* openWith(
      {
        file,
        computer,
        senders,
        programs: [job],
        authority: book.authority,
        ...(access ? { access } : {}),
      },
      (opened) => {
        host = opened;
        return Effect.as(look(opened), Context.empty());
      },
    );
    if (!host) return yield* Effect.die("no host");
    const { ledger, agentLedger } = host;
    const tree = yield* Effect.all({ tree: Tree, door: Door }).pipe(
      Effect.provide(Tree.layer({ project: f.project, computer: f.computer, senders })),
      Effect.provideService(Ledger, ledger),
    );
    return { runner, host, ledger, agentLedger: agentLedger!, ...tree };
  });
  yield* Effect.scoped(open([f.host]));
  yield* before(f) as Effect.Effect<any>;
  yield* seed(file, f.ledger);
  /** The project as `kalfa project serve` opens it, with a pack and a start file. */
  const serve = Effect.fnUntraced(function* (access: Applied, sender: Sender = f.host) {
    let opened: ProjectHost | undefined;
    const files = [native("worker", source("worker", "v1", []), version(1))];
    const prepared = yield* prepare<ProjectPlace>(
      {
        packs: [{ name: "sample", files }],
        install: (_place, host) => {
          opened = host;
          return Effect.succeed(Context.empty());
        },
      },
      { restart: ProcessLedger.restartAfter([10]) },
    );
    const folder = dirname(file);
    const place = {
      project: f.project,
      computer: computer.place,
      repository: access.repository,
      settings: folder,
      git: join(folder, "repository.git"),
    };
    const { ledger, startup } = yield* host(computer, sender, folder, { prepared, place, access });
    const start = "from /packs/sample use worker\nsummon worker as one\n";
    const reports = yield* startup!.deploySource(start);
    expect(reports.map(({ status }) => status)).not.toContain("refused");
    if (!opened?.agentLedger) return yield* Effect.die("no host");
    return { ledger, agentLedger: opened.agentLedger };
  });
  const set = (text: string, n = 1, installed: Parameters<typeof setUp>[0]["installed"] = []) =>
    setUp({ file, computer, sender: f.host, approved: approve(text, n), installed });
  const chains: Record<Caller, Arrays.NonEmptyReadonlyArray<Sender>> = {
    a: [f.host],
    b: [f.guest],
    helper: [helper],
  };
  const held = Effect.flatMap(disk(file), (ledger) =>
    Effect.forEach(["os/tree", Permissions.STREAM, "os/access"], (stream) =>
      Stream.runCollect(ledger.read(stream, Revision.make(0))),
    ),
  ).pipe(Effect.scoped);
  return { ...f, helper, people, computer, file, book, open, serve, set, chains, held };
});


import { interpreter } from "./InstalledBindings.ts";
import { bin, roomsOf } from "./node.ts";
import { script } from "./Pack.test-support.ts";
import { answers } from "../../../.kalfa/etc/settings.ts";
import * as config from "../../../.kalfa/etc/config.fab.ts";
import { tmpdir } from "node:os";
import { writeFileSync, appendFileSync, mkdirSync } from "node:fs";
const note = (...a: unknown[]) => appendFileSync(join(tmpdir(), "trial-room.txt"), a.map((x) => typeof x === "string" ? x : JSON.stringify(x)).join(" ") + "\n");
it.live("SPIKE room", () => Effect.gen(function* () {
  const heard: unknown[] = [];
  const blank = { args: {}, inputs: {}, events: {}, outputs: {}, startup: { actions: [] }, needs: [] };
  const step = Program.make("job", { ...blank, args: { age: Schema.Duration }, inputs: { go: Schema.Struct({}).annotate({ actions: [] }) } });
  const files = [native("job", { declaration: step, implementation: Program.implement(step, { inputs: { go: () => Effect.void }, init: ({ age }: any) => Effect.sync(() => void heard.push(JSON.stringify(age))) } as never) }, version(1)),
    script("land", "use @config\nfrom . use job\ninputs go b.go\nargs --reviewMaxAge = @config.reviewMaxAge\njob --age $reviewMaxAge as b")];
  const programs = { packs: [{ name: "sample", files }], install: () => Effect.succeed(Context.empty()), config: { file: { version: version(7), load: Effect.succeed({ ...config, version: version(7) }) }, answers: undefined as never } };
  const first = yield* prepare(programs, { restart: ProcessLedger.restartAfter([10]) });
  const f: any = yield* lab({ id: 1, word: 1 }, (g) => Effect.gen(function* () {
    for (const c of [...first.changes, ...bin.changes]) yield* g.change(c);
    const land = first.changes.find((c) => c.entry.kind === "room")!.entry.id;
    for (const room of ["etc", "packs"]) { yield* g.grant(room, "user", g.them); }
  }));
  const folder = dirname(f.file);
  const open = (setting: string | undefined, source: string) => Effect.gen(function* () {
    mkdirSync(join(folder, ".kalfa"), { recursive: true });
    writeFileSync(join(folder, ".kalfa/kalfa.toml"), setting ? `[delivery]\nreview-max-age = "${setting}"\n` : "");
    const ready = yield* prepare(programs, { restart: ProcessLedger.restartAfter([10]) });
    const rooms = roomsOf(f.computer, f.host as never, f.file);
    const installation = yield* rooms.closed(ready.withScripts({ interpreter: yield* interpreter, source })).pipe(Effect.provideService(Tree, rooms.tree));
    note("entries", [...installation.entries.keys()]);
    let ledger: any;
    const runner = yield* openWith({ file: f.file, computer: f.computer, programs: [], senders: [f.guest], startup: { installation, grants: withoutActions } } as never,
      (host) => { ledger = host.ledger; rooms.bind(host.ledger); return Effect.succeed(Context.make(Tree, rooms.tree)) as never; });
    const given = setting ? yield* answers({ repo: folder, version: version(7) }) : undefined;
    note("reports", (yield* runner.startup!.deploySource(source, given)).map((r) => [r.name, r.status, r.reason]));
    const cfg = (yield* runner.whereis(Process.Name.make("config"))) as any;
    const to = { name: Process.Name.make("config"), id: cfg.value.id, room: "etc", computer: f.computer.place };
    const prompt = yield* runner.fabsh({ top: (n: string) => n === "config" ? { to, registration: "/etc/config", version: version(7), declaration: config.declaration } as never : undefined, packs: new Map([["sample", installation.packs[0]!]]), script: (i: any) => Effect.succeed(installation.entries.get("/packs/sample/" + i.name)!.declaration) }).prompt("/public");
    return { prompt, ledger, runner, installation };
  });
  const src = (setting: string | undefined) => "from . use config\nsummon config as config\nfrom /packs/sample use land\nsummon land as file" + (setting ?? "").slice(0, 2) + "\n";
  const go = (setting: string | undefined, lines: string[]) => Effect.gen(function* () {
    const { prompt, ledger, runner, installation } = yield* open(setting, src(setting));
    for (const line of ["from /packs/sample use land", "from /bin use help", ...lines]) note(line, "=>", yield* Effect.result(prompt.line(line)));
    yield* Effect.sleep("1500 millis");
    const l = (yield* runner.whereis(Process.Name.make("file" + (setting ?? "").slice(0, 2)))) as any;
    if (l.value) note("send file", yield* Effect.result(runner.submit({ name: Process.Name.make("file" + (setting ?? "").slice(0, 2)), id: l.value.id, room: installation.entries.get("/packs/sample/land")!.source.room, computer: f.computer.place } as never, delivery("go" + (setting ?? "").replace(" ", "")), { _tag: "go", data: {} })));
    yield* Effect.sleep("1500 millis");
    note("heard", heard);
    for (const s of ["os/defaults"]) for (const r of yield* Stream.runCollect(ledger.read(s, Revision.make(0)) as Stream.Stream<any>)) note(s, r.type, r.body);
    if (lines.length) { const st = yield* Stream.runCollect(ledger.read("os/steps", Revision.make(0)) as Stream.Stream<any>);
      for (const r of st) { const to = r.body.result.to; note("STEP", to?.name); if (to) for (const q of yield* Stream.runCollect(ledger.read("processes/" + to.name, Revision.make(0)) as Stream.Stream<any>)) note("  ", q.type, JSON.stringify(q.body).slice(-260)); } }
  }).pipe(Effect.provideService(SendDoor, SendDoor.bound(f.project, f.computer.place, [f.guest])), Effect.scoped);
  yield* go(undefined, ["land with { config: @config } as j0"]);
  yield* go("30 seconds", ["land with { config: @config } as j1", "land --reviewMaxAge 7sec with { config: @config } as j2", "land as j3", "land --reviewMaxAge 9sec as j4"]);
  yield* go("40 seconds", ["land with { config: @config } as j5", "help --process @j1 as h1", "help --process @j2 as h2"]);
}).pipe(Effect.scoped, Effect.provide(NodeServices.layer)), 60_000);
