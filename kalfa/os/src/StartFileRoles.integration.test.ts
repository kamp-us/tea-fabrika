import { realpath } from "node:fs/promises";
import { dirname } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import type { Reply } from "@kalfa/fabsh";
import type { Ledger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { ConnectWait } from "@kalfa/transport";
import { Context, Effect, Schema } from "effect";
import { Digest } from "effect/crypto";

import { approve } from "./AccessFile.test-support.ts";
import { type Applied, applyAccess } from "./AccessSetup.ts";
import { assemble } from "./build-pack.ts";
import { maxAge, wire as saved } from "./Defaults.test-support.ts";
import { status } from "./Fabsh.test-support.ts";
import type { Fabsh } from "./Fabsh.ts";
import { settings } from "./HostSettings.ts";
import { PackRefused, Script, SendDoor, Tree } from "./index.ts";
import { delivery, fileOf, inMemory, loopback, seed } from "./node.test-support.ts";
import { Computer, openWith, prepare as personal } from "./node.ts";
import { build, native, root, script, source, version } from "./Pack.test-support.ts";
import { decisions, setup } from "./RoomFlow.test-support.ts";
import { read } from "./Send.test-support.ts";
import { words } from "./ServiceCheck.test-support.ts";
import { prepareStartup } from "./StartFile.ts";
import { depth, draws } from "./Tree.test-support.ts";

const watch = {
  role: "changes",
  path: ["watch"],
  operation: "watch_reviews",
  version: "1",
  input: Schema.Int,
  answer: Schema.Int,
  events: {},
} as const;
const feed = { ...watch, role: "feed", path: ["feed"], operation: "read_feed" } as const;
/** No process can have the name of its role, so the start file has no line for it. */
const odd = { ...watch, role: "Odd", path: ["odd"], operation: "read_odd" } as const;
class Odd extends Context.Service<Odd, Program.Provider<typeof odd>>()(
  "start-file-roles-test/odd",
) {}
/** Nobody on this host gives it. */
class Feed extends Context.Service<Feed, Program.Provider<typeof feed>>()(
  "start-file-roles-test/feed",
) {}
const reads = (role: string) => ({ ...watch, role, path: [role], operation: "read_" + role });
/** This host's own service for it has a part that nobody knows. */
const parted = reads("parted");
const Parted = Context.Service<Program.Provider<typeof parted>>("start-file-roles-test/parted");
class Watch extends Context.Service<Watch, Program.Provider<typeof watch>>()(
  "start-file-roles-test/watch",
) {}

const Step = Schema.Struct({
  result: Schema.TaggedStruct("started", {
    to: Schema.Struct({ name: Process.Name, id: Process.Id }),
  }),
});

const places = ["the project's own computer", "a joined laptop"] as const;
type Place = (typeof places)[number];
/** Types one line at an open prompt. */
type Type = (line: string, id?: Program.DeliveryId) => Effect.Effect<Reply, unknown, SendDoor>;
/** A line, the role and the process its script gets, and the pack of the script when it is not the sample. */
type Line = readonly [
  line: string,
  lent?: readonly [role: string, name: string] | undefined,
  from?: string,
];

/**
 * A project whose packs, start file and host are real, and a laptop that joined it. The scripts are those of the project's installation, as in
 * the installed product. Each `opened` opens the same file of the project, and deploys the same start file. `place` makes
 * the project's file and the laptop's folder.
 */
const projectOf = Effect.fnUntraced(function* (
  draw: Parameters<typeof setup>[0],
  place: typeof fileOf = fileOf,
) {
  const f = yield* setup(draw);
  const { spec, setup: inputs } = source("pull", "pull", []);
  const needs = {
    pull: [{ service: Watch, contract: watch }],
    sip: [{ service: Feed, contract: feed }],
    ask: [{ service: Odd, contract: odd }],
  } as const;
  const ask = Program.make("ask", { ...spec, needs: needs.ask });
  const keeper = source("keeper", "keeper", [], [odd]);
  const seconds = 30 + draw.word;
  const slow = Program.make("slow", { ...spec, args: { age: Schema.Duration } });
  const pull = Program.make("pull", { ...spec, needs: needs.pull });
  const sip = Program.make("sip", { ...spec, needs: needs.sip });
  // A step that nobody supplies. A pack that everybody reads can serve the first, one closed to the person who types the second, and none the third.
  const unsupplied = ["shown", "secret", "absent"].flatMap((role) => {
    const contract = reads(role);
    const service = Context.Service<Program.Provider<typeof contract>>("roles-test/" + role);
    const ask = Program.make("ask-" + role, { ...spec, needs: [{ service, contract }] });
    const implementation = Program.implement(ask, inputs);
    return [
      script("needs-" + role, `from . use ask-${role}\nask-${role} as a`),
      native("ask-" + role, { declaration: ask, implementation }),
    ];
  });
  const part = Program.make("part", {
    ...spec,
    needs: [{ service: Parted, contract: parted }],
  });
  const pack = yield* build([
    script("parts", "from . use part\npart as a"),
    native("part", { declaration: part, implementation: Program.implement(part, inputs) }),
    script("fills", "use @own\nfrom . use pull\npull with { changes: @own } as p"),
    script("picks", "use @any\nfrom . use pull\npull with { changes: @any } as p"),
    // Roles that no script names: this host answers the first one itself, and has nothing for the second.
    script("given", "from . use pull\npull as p"),
    script("needy", "from . use sip\nsip as s"),
    // A step whose need nobody supplies, and the same step with one that its own script starts.
    script("bare", "from . use ask\nask as a"),
    script("filled", "from . use ask, keeper\nkeeper as k\nask with { Odd: @k } as a"),
    native("ask", { declaration: ask, implementation: Program.implement(ask, inputs) }),
    native("keeper", keeper),
    ...unsupplied,
    // The installation cannot load this one, as it imports a program that is not there.
    script("wrong", "from . use absent\nabsent as a"),
    // Its line leaves the age out, so the project's own value counts.
    script("aged", "use @own\nfrom . use slow\nargs --age = @own.maxAge\nslow --age $age as p"),
    native("slow", { declaration: slow, implementation: Program.implement(slow, inputs) }),
    native("pull", { declaration: pull, implementation: Program.implement(pull, inputs) }),
    native("sip", { declaration: sip, implementation: Program.implement(sip, inputs) }),
  ]);
  const listener = source(
    "listener",
    "listener",
    [],
    [watch, feed, reads("shown"), parted, maxAge],
  );
  const services = yield* assemble("services", [
    native("listener", listener, version(7)),
    // It shares its name with a script of the other pack, and nothing else.
    script("given", "from . use listener\nlistener as l"),
  ]).pipe(Effect.provide(Digest.layerWebCrypto));
  const closed = yield* assemble("closed", [
    native("holder", source("holder", "holder", [], [reads("secret")])),
  ]).pipe(Effect.provide(Digest.layerWebCrypto));
  for (const change of [...pack.changes, ...services.changes]) yield* f.change(change);
  for (const change of closed.changes)
    yield* f.change(change.parent === "packs" ? { ...change, access: "own" } : change);
  // The approved file: the one room here, and the row that the start line of `parts` needs.
  const access = yield* applyAccess(f.ledger, {
    file: approve(
      [
        "[access]",
        'repository = "acme/shop"',
        "roles = []",
        `rooms = [{ id = "${f.room}", path = "${f.path}", follows = true }]`,
        'relationships = [{ subject = "program:sample/parts", relation = "step_runner", object = "steps:sample/parts" }]',
        'controls = { pause = "allow", resume = "allow", stop = "allow", kill = "allow" }',
      ].join("\n"),
    ),
    project: f.project,
    sender: f.host,
    installed: pack.changes,
  });
  yield* f.setup(closed.changes.find(({ entry }) => entry.name === "holder")!.parent);
  yield* f.grant("packs", "user", f.them);
  // Here the person who types may read, and start nothing.
  yield* f.add("public", "closed", "closed", "own");
  yield* f.setup("closed");
  yield* f.grant("closed", "reader", f.them);
  const { tree, sendDoor } = yield* f.bind([f.guest]);
  const registration = "/packs/services/listener";
  const installation = yield* prepareStartup({
    packs: [pack, services, closed],
    script: ({ path }) =>
      Script.prepare(
        path.startsWith(root) ? pack : services,
        path.slice(0, path.lastIndexOf("/")),
        path.slice(path.lastIndexOf("/") + 1),
      ).pipe(
        Effect.provideService(Tree, tree),
        Effect.mapError(() => ({ _tag: "code" }) as const),
      ),
    changes: [],
    direct: [],
    restart: ProcessLedger.restartAfter([0, 0]),
  });
  const accepted = {
    program: registration,
    operation: maxAge.operation,
    version: version(7),
    answer: saved(seconds),
    source: "project file" as const,
  };
  const file = yield* place;
  let ledger: Ledger["Service"];
  const open = (applied?: { readonly access: Applied }) =>
    openWith(
      {
        ...applied,
        ...f.installed,
        file,
        senders: [f.guest],
        programs: [],
        versions: new Map(),
        startup: { installation, grants: () => true },
      },
      (active) => {
        ledger = active.ledger;
        // A project with scripts opens only when its installer gives them the tree.
        const own = Context.make(Watch, { contract: watch, call: Effect.succeed });
        const more = { contract: parted, call: Effect.succeed<number> };
        return Effect.succeed(
          own.pipe(
            Context.add(Tree, tree),
            Context.add(Parted, Object.assign({ more: { ...more } }, more)),
          ),
        );
      },
    );
  const session = <A, E, R>(work: Effect.Effect<A, E, R>) =>
    Effect.scoped(work).pipe(
      Effect.provideService(Tree, tree),
      Effect.provideService(SendDoor, sendDoor),
    );
  yield* session(open());
  const host = open({ access });
  yield* seed(file, f.ledger);
  yield* loopback;
  const folder = dirname(yield* place);
  const home = yield* Effect.promise(() => realpath(folder));
  const joining = yield* personal(f.project, f.member, f.laptopKey, home);
  /** A computer that joined the project. */
  const joined = Effect.fnUntraced(function* ({ gateway }: Effect.Success<typeof host>) {
    if (!gateway) return yield* Effect.die("no gateway");
    const binding = yield* gateway.register(joining);
    const at = { name: "laws", hostname: "mini.local", bind: "127.0.0.1", port: 0 };
    const connection = JSON.stringify(yield* gateway.setup(at));
    const computer = Computer.cases.personal.make({
      project: f.project,
      place: Process.Place.make("personal"),
      owner: binding.sender.actsFor,
    });
    const laptop = yield* openWith(
      { computer, file: home + "/history.db", programs: [], senders: [binding.sender] },
      () => Effect.succeed(Context.empty()),
    );
    const calls = yield* laptop.attach(binding, []);
    const { remote } = yield* calls.connect(connection);
    const ask = Effect.provideService(SendDoor, calls.door);
    return Effect.fnUntraced(function* (path: string) {
      const prompt = yield* ask(laptop.fabsh({ remote }).prompt(path));
      return (...line: Parameters<typeof prompt.line>) => ask(prompt.line(...line));
    });
  });
  const ids: Record<string, string> = {};
  const names = ["own", "changes", "feed", "parted"];
  const opened = Effect.gen(function* () {
    const p = yield* host;
    const reports = yield* p.startup!.deploySource(
      "from /packs/services use listener" +
        names.map((name) => "\nsummon listener as " + name).join("") +
        `\nfrom ${root} use parts\nsummon parts as parts`,
      [accepted],
    );
    for (const [i, name] of names.entries()) {
      const { id } = reports[i]!.actual!;
      expect((ids[name] ??= id)).toBe(id);
    }
    const refusal = reports.at(-1)!;
    expect(refusal).toMatchObject({ status: "refused", reason: words.parted("parted") });
    /** Opens a room of the project to type in. Only a caller on the project's own computer can hand something in. */
    const at = Effect.fnUntraced(function* (place: Place, handed: Fabsh = {}) {
      if (place === "a joined laptop") return yield* joined(p);
      return Effect.fnUntraced(function* (path: string) {
        return (yield* p.fabsh(handed).prompt(path)).line;
      });
    });
    const steps = read(ledger, "os/steps");
    /** Type a line that must start its script, and see which process fills its role. */
    const starts = Effect.fnUntraced(function* (type: Type, key: string, [line, lent, from]: Line) {
      const typed = `${line}_${key}`;
      status(yield* type(`from ${from ?? root} use ${line.split(" ")[0]}`), "local");
      const before = (yield* steps).length;
      status(yield* type(typed, delivery(typed.replaceAll(/\W+/gu, "-"))), "accepted");
      const { result } = Schema.decodeUnknownSync(Step)(
        (yield* decisions(ledger, before + 1)).at(-1),
      );
      const [start] = yield* read(ledger, ProcessLedger.streamOf(result.to.name));
      expect(start!.body, typed).toMatchObject({
        args: { borrowed: lent ? [{ role: lent[0], name: lent[1], id: ids[lent[1]] }] : [] },
      });
      if (!line.startsWith("aged")) return;
      const child = ProcessLedger.streamOf(Script.childName(result.to.id, 0));
      const [step] = yield* Effect.repeat(read(ledger, child), {
        until: (rows) => rows.length > 0,
      });
      expect(step!.body, typed).toMatchObject({ args: { age: saved(seconds) } });
    });
    return { p, refusal, at, steps, starts };
  });
  const { connectWait } = yield* settings;
  return {
    path: f.path,
    /** Work on the project while it is open. It is closed at the end. */
    session: <A, E, R>(work: (open: Effect.Success<typeof opened>) => Effect.Effect<A, E, R>) =>
      session(Effect.flatMap(opened, work)).pipe(Effect.provide(ConnectWait.layer(connectWait))),
  };
});

// Every law here is live: the real host waits for its clock now and then, and nothing here moves a test clock.
const run = <A, E, R>(law: Effect.Effect<A, E, R>) =>
  law.pipe(Effect.scoped, Effect.provide(NodeServices.layer));

// Plants: give the prompt no way to the start file (main); fill the role with the process of the first open by a remembered id; give the
// prompts of the project, or the laptop's, no scripts (main).
for (const place of places)
  it.live.prop(
    `R11 property: a line typed on ${place} gives its script the start file's own processes, by their saved ids, also after the project is opened again`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const lines: readonly Line[] = [
          ["fills as one", ["own", "own"]],
          ["picks with { any: @own } as two", ["any", "own"]],
          // The project answers this step itself.
          ["given as three"],
          ["needy as four", ["feed", "feed"]],
          ["aged as five", ["own", "own"]],
          // The script starts the process for its own step.
          ["filled as six"],
        ];
        const { path, session } = yield* projectOf(draw, inMemory);
        for (const open of ["first", "again"])
          yield* session(
            Effect.fnUntraced(function* ({ at, starts }) {
              const type = yield* (yield* at(place))(path);
              for (const line of draw.order ? lines : lines.toReversed())
                yield* starts(type, open, line);
            }),
          );
      }).pipe(run),
    depth,
  );

// Plants: tell everybody that an installed program serves a step, also in a closed pack, or nobody; lend a step the start file's process where the
// project's own service has a part nobody knows; leave a role that no process can be named after to the room.
it.live.prop(
  "R11 property: a line that lacks what its script needs is refused in words that help the person who typed it, the same on the project and on a laptop, and nothing is saved",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { path, session } = yield* projectOf(draw);
      const use = (name: string) => "from /packs/sample use " + name;
      for (const open of ["first", "again"])
        yield* session(
          Effect.fnUntraced(function* ({ at, refusal, steps }) {
            for (const place of draw.order ? places : places.toReversed()) {
              const where = yield* at(place);
              const type = yield* where(path);
              const before = yield* steps;
              // Names of one length, so the answers can be the same to the letter.
              const same = Effect.fnUntraced(function* (
                say: Type,
                line: (name: string) => string,
                names: readonly string[],
              ) {
                const said = yield* Effect.forEach(names, (name) => say(line(name)));
                for (const one of said)
                  expect(one, `${open} ${place} ${line("")}`).toEqual(said[0]);
                expect(said[0]).toMatchObject({ _tag: "refused" });
              });
              yield* same(type, use, ["wrong", "ghost"]);
              for (const [name, explanation] of [
                ["bare", "No @Odd here. Choose a process for it: with { Odd: @name }."],
                // The start file says the same of the same script.
                ["parts", refusal.reason],
                ["needs-shown", words.missing("shown")],
                ["needs-secret", words.nobody("needs-secret", "secret")],
                ["needs-absent", words.nobody("needs-absent", "absent")],
              ] as const) {
                status(yield* type(use(name)), "local");
                expect(yield* type(name + " as no")).toMatchObject({
                  _tag: "refused",
                  fault: { explanation },
                });
              }
              const reader = yield* where("/public/closed");
              for (const name of ["fills", "ghost"]) yield* reader(use(name));
              yield* same(reader, (name) => name + " as no", ["fills", "ghost"]);
              expect(yield* steps).toEqual(before);
            }
          }),
        );
    }).pipe(run),
  depth,
);

// Plants: ask the caller's reader, or the caller's pack, before the installation; find a script by its name alone; give the prompts of the
// project no scripts (main); offer every script of a pack.
it.live.prop(
  "R11 property: a line runs the script of the project's installation, and completion offers it, whatever reader or pack the caller hands in, also when two packs have a script of that name",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { path, session } = yield* projectOf(draw);
      const foreign = yield* build([script("fills", "from . use listener\nlistener as a")]);
      const lines: readonly Line[] = [
        ["fills as one", ["own", "own"]],
        ["given as two"],
        ["given as three", undefined, "/packs/services"],
      ];
      yield* session(
        Effect.fnUntraced(function* ({ p, at, starts }) {
          const asked: string[] = [];
          const own = {
            packs: new Map([["sample", foreign]]),
            script: ({ name }: { readonly name: string }) => {
              asked.push(name);
              return Effect.fail(new PackRefused({ reason: "missing" }));
            },
          };
          for (const [key, handed] of Object.entries({ nothing: {}, own })) {
            const { display } = yield* p.fabsh(handed).prompt(path);
            const offered = yield* (yield* display).refresh([]);
            expect(offered?.imports.get(root), key).toContain("fills");
            expect(offered?.imports.get(root), key).not.toContain("wrong");
            const type = yield* (yield* at(places[0], handed))(path);
            for (const line of draw.order ? lines : lines.toReversed())
              yield* starts(type, key, line);
          }
          // The installation lacks this one script, so the caller's reader may have it.
          expect(asked.filter((name) => name !== "wrong")).toEqual([]);
          const laptop = yield* (yield* at(places[1]))(path);
          for (const line of lines.slice(1)) yield* starts(laptop, "laptop", line);
        }),
      );
    }).pipe(run),
  depth,
);
