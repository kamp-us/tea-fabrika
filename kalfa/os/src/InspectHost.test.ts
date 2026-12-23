import { expect, it } from "@effect/vitest";
import { rowOf, valueText } from "@kalfa/fabsh";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Context, Duration, Effect, Schema } from "effect";

import { accepting, maxAge, wire } from "./Defaults.test-support.ts";
import { status } from "./Fabsh.test-support.ts";
import { Script, Tree } from "./index.ts";
import { answers } from "./Inspect.ts";
import { inspectHost } from "./InspectHost.ts";
import { build, install, native, root, script, version } from "./Pack.test-support.ts";
import { lab as promptLab, line } from "./PromptBinding.test-support.ts";
import { decisions } from "./RoomFlow.test-support.ts";
import { lab, read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { installation } from "./Versions.ts";

const need = {
  role: "changes",
  path: ["watch"],
  operation: "watch_reviews",
  version: "1",
  input: Schema.Int,
  answer: Schema.Int,
  events: {},
} as const;
class Watch extends Context.Service<Watch, Program.Provider<typeof need>>()(
  "inspect-host-test/watch",
) {}
const push = Program.make("push", {
  args: {},
  inputs: { go: Schema.Struct({}).annotate({ actions: [] }) },
  outputs: {},
  events: {},
  startup: { actions: [] },
  needs: [{ service: Watch, contract: need }],
});
const listener = Program.make("listener", {
  args: {},
  inputs: { go: Schema.Struct({}).annotate({ actions: [] }) },
  outputs: {},
  events: { told: Schema.Struct({}) },
  startup: { actions: [] },
  needs: [],
  provides: [need],
});
const pushAt = (path: string, build = version(1)) =>
  native(
    path,
    {
      declaration: push,
      implementation: Program.implement(push, { inputs: { go: () => Effect.void } }),
    },
    build,
  );
const listenerAt = (path: string, build = version(1)) =>
  native(
    path,
    {
      declaration: listener,
      implementation: Program.implement(listener, { inputs: { go: () => Effect.void } }),
    },
    build,
  );
const uses = "use @watcher\ninputs go p.go\npush with { changes: @watcher } as p";
const files = [
  script("task", "from ./child use push\n" + uses),
  pushAt("child/push"),
  listenerAt("other/listener", version(77)),
];
/** The same role, filled by an earlier step of the script, so an answer names the program behind it. */
const filled = [
  script(
    "task",
    "from . use mid\nfrom ./other use listener\nlistener as sandbox\n@sandbox: told -> told\nmid with { watcher: @sandbox } as m",
  ),
  script("mid", "from ./child use push\n" + uses),
  ...files.slice(1),
];
type Case = {
  /** An earlier step of the script fills its role. */
  readonly filled?: true;
  /** The one room somebody may not read: the inspected program's, its step's, or that of a program that could serve its role, which no answer names. */
  readonly hidden?: "task" | "push" | "listener";
  readonly reader?: "asker" | "other" | "both";
  /** Everyone reads `public`. Only the asker reads `closed`, and nobody reads `mute`, where the asker may still work. */
  readonly lands: "public" | "closed" | "mute";
  readonly agent?: true;
  readonly shown: boolean;
};
/** Each refusal has one cause, and stands beside the nearest case that answers. */
const cases: readonly Case[] = [
  { lands: "public", agent: true, shown: true },
  { hidden: "task", reader: "both", lands: "public", shown: true },
  { hidden: "task", reader: "both", lands: "public", agent: true, shown: false },
  { hidden: "task", reader: "asker", lands: "public", shown: false },
  { hidden: "task", reader: "asker", lands: "closed", agent: true, shown: true },
  { hidden: "task", reader: "other", lands: "mute", shown: false },
  { hidden: "push", reader: "asker", lands: "public", shown: false },
  { hidden: "push", reader: "other", lands: "mute", shown: false },
  { hidden: "push", reader: "asker", lands: "mute", shown: true },
  { hidden: "listener", reader: "both", lands: "public", shown: true },
  { hidden: "listener", reader: "asker", lands: "public", shown: true },
  { hidden: "listener", reader: "other", lands: "mute", shown: true },
  { filled: true, lands: "public", shown: true },
  { filled: true, hidden: "listener", reader: "both", lands: "public", shown: true },
  { filled: true, hidden: "listener", reader: "asker", lands: "public", shown: false },
  { filled: true, hidden: "listener", reader: "other", lands: "mute", shown: false },
  { filled: true, hidden: "listener", reader: "asker", lands: "mute", shown: true },
];

// I6. Plants: check only the person who asks, leave agents out, or leave out the room of any one program it names, also of the
// one an earlier step puts behind a role, and this is red.
it.effect.prop(
  "I6 property: deps and help answer only when the asker and everyone who reads the room the answer lands in may read every program it names",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const prepared = Effect.fnUntraced(function* (files: typeof filled) {
        const { pack, tree } = yield* install(draw, files);
        const plan = yield* Script.prepare(pack, root, "task").pipe(
          Effect.provideService(Tree, tree),
        );
        return { pack, plan };
      });
      const [left, inside] = [yield* prepared(files), yield* prepared(filled)];
      for (const { filled, hidden, reader, lands, agent, shown } of cases) {
        const { pack, plan } = filled ? inside : left;
        const f = yield* lab(draw);
        for (const change of pack.changes) yield* f.change(change);
        const tree = yield* f.browser();
        const at = root + { task: "", push: "/child", listener: "/other" }[hidden ?? "task"];
        const secret = (yield* tree.open(at)).read.room;
        if (hidden) {
          yield* f.change({ _tag: "restricted", room: secret });
          if (reader !== "other") yield* f.grant(secret, "reader");
          if (reader !== "asker") yield* f.grant(secret, "reader", f.me);
        }
        if (lands !== "public") yield* f.add("public", lands, lands, "own");
        if (lands === "closed") yield* f.grant(lands, "reader");
        if (lands !== "public") yield* f.grant(lands, "user");
        if (agent) yield* f.summon;
        const { to } = yield* f.start(lands);
        yield* f.run(f.p.submit(to, f.local, "go"));
        const [mail] = yield* read(f.ledger, f.inbox);
        const { candidates } = installation(plan.programs, plan.versions);
        const facts = { ledger: f.runner, project: f.project };
        const inspect = answers(inspectHost({ ...facts, candidates }));
        // This host still has another version installed, which the project's tree does not list.
        const older = answers(
          inspectHost({ ...facts, candidates: (name) => candidates(name, plan.version) }),
        );
        const target = {
          program: {
            name: "task",
            version: plan.version,
            source: { room: "bin", registration: plan.registration },
          },
        };
        const ask = <A>(answer: Effect.Effect<A>) =>
          answer.pipe(Effect.provideService(ProcessLedger.Recipient, to.id));
        const deps = yield* ask(inspect.deps(target, mail!.metadata));
        const help = yield* ask(inspect.help(target, mail!.metadata));
        if (shown) {
          expect(deps).toEqual({ _tag: "listed", uses: plan.uses.map(rowOf) });
          expect(help).toMatchObject({
            _tag: "described",
            name: "task",
            roles: filled ? [] : [{ role: "watcher" }],
          });
          for (const behind of [root + "/other/listener", version(77)])
            if (filled) expect(JSON.stringify(deps)).toContain(behind);
            else expect(JSON.stringify([deps, help])).not.toContain(behind);
          if (hidden === "listener") expect(JSON.stringify([deps, help])).not.toContain(secret);
        } else {
          expect(deps).toEqual({ _tag: "refused", reason: "denied" });
          expect(help).toEqual({ _tag: "refused", reason: "denied" });
        }
        const unlisted = { program: { ...target.program, version: version(9) } };
        expect(yield* ask(older.deps(unlisted, mail!.metadata))).toEqual({
          _tag: "refused",
          reason: "unknown",
        });
        for (const wrong of [
          { ...target.program, version: version(9) },
          { ...target.program, source: { room: "bin", registration: root + "/other" } },
          { name: "task", version: plan.version },
        ])
          expect(yield* ask(inspect.deps({ program: wrong }, mail!.metadata))).toEqual({
            _tag: "refused",
            reason: "unknown",
          });
      }
    }).pipe(Effect.scoped),
  depth,
);

const denied = { _tag: "refused", reason: "denied" };
/** Take a person's or an agent's access to one room away and give it back. Each change alone decides the answer: `shown`, or `without` it. */
const closing = Effect.fnUntraced(function* (
  f: Pick<Effect.Success<ReturnType<typeof lab>>, "grant" | "me" | "them" | "summon">,
  rooms: readonly string[],
  hidden: string,
  ask: Effect.Effect<unknown>,
  shown: unknown,
  without: unknown = denied,
) {
  for (const at of rooms) for (const who of [f.me, f.them]) yield* f.grant(at, "reader", who);
  expect(yield* ask).toEqual(shown);
  for (const who of [f.me, f.them]) {
    yield* f.grant(hidden, "reader", who, "Delete");
    expect(yield* ask, who).toEqual(without);
    yield* f.grant(hidden, "reader", who);
    expect(yield* ask, who).toEqual(shown);
  }
  // An agent reads the public room, but its person's access to a closed one does not reach it.
  const agent = `agent:${encodeURIComponent((yield* f.summon).id)}`;
  for (const at of rooms) if (at !== hidden) yield* f.grant(at, "agentReader", agent);
  expect(yield* ask).toEqual(without);
  yield* f.grant(hidden, "agentReader", agent);
  expect(yield* ask).toEqual(shown);
});

// I6. Plants: leave out the borrowed service's room, check that room without the ones above it, check only the person who asks,
// or leave agents out, and this is red.
it.effect.prop(
  "I6 property: help --process names a borrowed service only when the asker, every other reader of the answer and each of their agents may read its room and every room above it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const rooms = ["outer", "inner"];
      for (const hidden of rooms) {
        const f = yield* promptLab(draw);
        yield* f.add("public", "outer", "outer", "own");
        yield* f.add("outer", "inner", "inner", "own");
        for (const at of rooms) yield* f.grant(at, "user");
        const svc = yield* f.serve("svc", "listener", "inner");
        const p = yield* f.prompt({ chosen: svc });
        status(yield* p.line(line(f.role, "chosen")), "accepted");
        const [decision] = (yield* decisions(f.ledger, 1)) as { result: { to: typeof svc.to } }[];
        const job = decision!.result.to;
        // The room's flow stands for a `help` started there: its messages come from the same person and land in the same room.
        const [saved] = yield* f.run(f.p.find());
        const [mail] = yield* read(f.ledger, InboxLedger.streamOf(saved!.to.name));
        const { help } = answers(
          inspectHost({ ledger: f.ledger, project: f.project, candidates: () => [] }),
        );
        const ask = help({ process: job.name }, mail!.metadata).pipe(
          Effect.provideService(ProcessLedger.Recipient, saved!.to.id!),
        );
        yield* closing(f, rooms, hidden, ask, {
          _tag: "described",
          name: job.name,
          description: expect.objectContaining({ program: root + "/task" }),
          roles: [{ role: f.role, chosen: { _tag: "process", role: f.role, to: svc.to } }],
          args: [],
        });
      }
    }).pipe(Effect.scoped),
  depth,
);

// I6. Plants: leave the rooms of a job's chosen processes out of the rule, or name in `deps`, or in `help --program`, what serves the role in
// the job that runs.
it.effect.prop(
  "I6 property: a reader without the right to the room of a job's chosen process finds its program, version, name, id and room in no answer, not of the job and not of its script, whose answer is the same with the right and names the role alone",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* promptLab(draw);
      yield* f.add("public", "inner", "inner", "own");
      yield* f.grant("inner", "user");
      const svc = yield* f.serve("svc", "listener", "inner");
      const p = yield* f.prompt({ chosen: svc });
      status(yield* p.line(line(f.role, "chosen")), "accepted");
      const job = yield* f.job(1);
      const [saved] = yield* f.run(f.p.find());
      const [mail] = yield* read(f.ledger, InboxLedger.streamOf(saved!.to.name));
      const { ledger, project, candidates } = f;
      const inspect = answers(inspectHost({ ledger, project, candidates }));
      const registration = root + "/task";
      const [started] = yield* read(ledger, ProcessLedger.streamOf(job.name));
      const { version } = started!.body as { version: string };
      const program = { name: "task", version, source: { room: "bin", registration } };
      const ask = <A>(answer: Effect.Effect<A>) =>
        answer.pipe(Effect.provideService(ProcessLedger.Recipient, saved!.to.id!));
      const running = ask(inspect.help({ process: job.name }, mail!.metadata));
      const idle = Effect.all([
        ask(inspect.deps({ program }, mail!.metadata)),
        ask(inspect.help({ program }, mail!.metadata)),
      ]);
      const place = ["svc", svc.to.id!, "inner"];
      const behind = [...place, svc.registration, svc.version];
      for (const who of [f.me, f.them]) yield* f.grant("inner", "reader", who);
      const [deps, help] = yield* idle;
      expect(deps).toMatchObject({
        _tag: "listed",
        uses: expect.arrayContaining([
          expect.objectContaining({ role: f.role, choice: { _tag: "outstanding" } }),
        ]),
      });
      expect(help).toMatchObject({ _tag: "described", roles: [{ role: f.role }] });
      for (const each of behind) expect(JSON.stringify([deps, help])).not.toContain(each);
      for (const each of place) expect(JSON.stringify(yield* running)).toContain(each);
      for (const who of [f.me, f.them]) {
        yield* f.grant("inner", "reader", who, "Delete");
        expect(yield* running, who).toEqual(denied);
        expect(yield* idle, who).toEqual([deps, help]);
        yield* f.grant("inner", "reader", who);
      }
    }).pipe(Effect.scoped),
  depth,
);

// D10 and I6 on a project host. Plants: leave the borrowed service's room, or the room of a program a script uses, out of the rule, or answer no
// defaults, and this is red.
it.effect.prop(
  "D10 property: help shows whom an omitted argument asks, and the value a job took with its source, only when every reader of the answer may read `@config`'s room",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const source = `use @config
from . use pull
args --age = @config.maxAge
pull --age $age as p`;
      const seconds = 30 + draw.word;
      const f = yield* promptLab(draw, { source, roles: ["config"], ages: true });
      yield* f.add("public", "inner", "inner", "own");
      yield* f.grant("inner", "user");
      const accept = yield* accepting(f);
      yield* accept("one", [
        {
          program: "listener",
          operation: "maxAge",
          version: version(7),
          answer: wire(seconds),
          source: "project file",
        },
      ]);
      const p = yield* f.prompt({ chosen: yield* f.serve("svc", "listener", "inner") });
      status(yield* p.line("named with { config: @chosen } as job"), "accepted");
      const job = yield* f.job(1);
      yield* f.appended(ProcessLedger.streamOf(Script.childName(job.id, 0)));
      const [saved] = yield* f.run(f.p.find());
      const [mail] = yield* read(f.ledger, InboxLedger.streamOf(saved!.to.name));
      const { ledger, project, candidates } = f;
      const running = answers(inspectHost({ ledger, project, candidates }))
        .help({ process: job.name }, mail!.metadata)
        .pipe(Effect.provideService(ProcessLedger.Recipient, saved!.to.id!));
      const value = valueText(Duration.seconds(seconds));
      const taken = [{ name: "age", value, source: "@config · project file at launch" }];
      const told = expect.objectContaining({ _tag: "described", args: taken });
      yield* closing(f, ["inner"], "inner", running, told);

      const config = Program.make("config", {
        args: {},
        inputs: {},
        outputs: {},
        events: {},
        needs: [],
        startup: { actions: [] },
        provides: [maxAge],
      });
      const step = Program.make("pull", {
        inputs: {},
        outputs: {},
        events: {},
        needs: [],
        args: { age: Schema.Duration },
        startup: { actions: [] },
      });
      const pack = yield* install(draw, [
        script("task", source),
        native("pull", {
          declaration: step,
          implementation: Program.implement(step, { inputs: {} }),
        }),
        native("other/config", {
          declaration: config,
          implementation: Program.implement(config, { inputs: {} }),
        }),
      ]);
      const plan = yield* Script.prepare(pack.pack, root, "task").pipe(
        Effect.provideService(Tree, pack.tree),
      );
      const g = yield* lab(draw);
      for (const change of pack.pack.changes) yield* g.change(change);
      const other = (yield* (yield* g.browser()).open(root + "/other")).read.room;
      yield* g.change({ _tag: "restricted", room: other });
      const { to } = yield* g.start();
      yield* g.run(g.p.submit(to, g.local, "go"));
      const [asked] = yield* read(g.ledger, g.inbox);
      const program = {
        name: "task",
        version: plan.version,
        source: { room: "bin", registration: plan.registration },
      };
      const host = inspectHost({
        ledger: g.runner,
        project: g.project,
        candidates: installation(plan.programs, plan.versions).candidates,
      });
      const listed = answers(host)
        .help({ program }, asked!.metadata)
        .pipe(Effect.provideService(ProcessLedger.Recipient, to.id));
      const asks = [{ name: "age", type: "Duration", source: "asks @config.maxAge if omitted" }];
      const shown = expect.objectContaining({ _tag: "described", args: asks });
      // The answer names the role alone, so whoever may read the script may read it.
      yield* closing(g, [other], other, listed, shown, shown);
    }).pipe(Effect.scoped),
  depth,
);

// I6. Plants: check a program's room without the ones above it, for the readers or for the asker alone, or let a caller without an
// identity look, and this is red.
it.effect.prop(
  "I6 property: deps names a program only when every reader of the answer may read each room on the way to it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const files = [
        script("open/task", "from . use push\ninputs go p.go\npush as p"),
        pushAt("open/push"),
      ];
      const source = yield* install(draw, files);
      const plan = yield* Script.prepare(source.pack, root + "/open", "task").pipe(
        Effect.provideService(Tree, source.tree),
      );
      const { candidates } = installation(plan.programs, plan.versions);
      const f = yield* lab(draw);
      for (const change of source.pack.changes) yield* f.change(change);
      const tree = yield* f.browser();
      const outer = (yield* tree.open(root)).read.room;
      const inner = (yield* tree.open(root + "/open")).read.room;
      for (const room of [outer, inner]) yield* f.change({ _tag: "restricted", room });
      const { to } = yield* f.start();
      yield* f.run(f.p.submit(to, f.local, "go"));
      const [mail] = yield* read(f.ledger, f.inbox);
      const { deps } = answers(inspectHost({ ledger: f.runner, project: f.project, candidates }));
      const target = {
        program: {
          name: "task",
          version: plan.version,
          source: { room: "bin", registration: plan.registration },
        },
      };
      const ask = deps(target, mail!.metadata).pipe(
        Effect.provideService(ProcessLedger.Recipient, to.id),
      );
      yield* closing(f, [outer, inner], outer, ask, {
        _tag: "listed",
        uses: plan.uses.map(rowOf),
      });
      const nobody = deps(target, {}).pipe(Effect.provideService(ProcessLedger.Recipient, to.id));
      expect(yield* nobody).toEqual(denied);
      // The asker works in a room nobody reads, so only their own access decides.
      const own = yield* lab(draw);
      for (const change of source.pack.changes) yield* own.change(change);
      const [above, room] = yield* Effect.forEach([root, root + "/open"], (path) =>
        own.browser().pipe(
          Effect.flatMap((tree) => tree.open(path)),
          Effect.map(({ read }) => read.room),
        ),
      );
      for (const at of [above!, room!]) yield* own.change({ _tag: "restricted", room: at });
      yield* own.grant(room!, "reader");
      yield* own.add("public", "mute", "mute", "own");
      yield* own.grant("mute", "user");
      const { to: job } = yield* own.start("mute");
      yield* own.run(own.p.submit(job, own.local, "go"));
      const [sent] = yield* read(own.ledger, own.inbox);
      const alone = answers(inspectHost({ ledger: own.runner, project: own.project, candidates }))
        .deps(target, sent!.metadata)
        .pipe(Effect.provideService(ProcessLedger.Recipient, job.id));
      expect(yield* alone).toEqual(denied);
      yield* own.grant(above!, "reader");
      expect(yield* alone).toEqual({ _tag: "listed", uses: plan.uses.map(rowOf) });
    }).pipe(Effect.scoped),
  depth,
);

// I6. Plants: read the access of each room in a transaction of its own, or answer from the first build whatever it names, and
// this is red.
it.effect.prop(
  "I6 property: an answer is decided at one moment, for the build whose programs the project lists now",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const pack = (build: number) => [
        script("task", "from ./child use push\ninputs go p.go\npush as p"),
        pushAt("child/push", version(build)),
      ];
      const [old, now] = yield* Effect.forEach([1, 2], (build) =>
        Effect.gen(function* () {
          const source = yield* install(draw, pack(build));
          return yield* Script.prepare(source.pack, root, "task").pipe(
            Effect.provideService(Tree, source.tree),
          );
        }),
      );
      expect(old!.version).toBe(now!.version);
      const f = yield* lab(draw);
      for (const change of (yield* build(pack(2))).changes) yield* f.change(change);
      const { to } = yield* f.start();
      yield* f.run(f.p.submit(to, f.local, "go"));
      const [mail] = yield* read(f.ledger, f.inbox);
      const target = {
        program: {
          name: "task",
          version: now!.version,
          source: { room: "bin", registration: now!.registration },
        },
      };
      const ask = (plans: readonly NonNullable<typeof now>[], ledger = f.runner) => {
        const { candidates } = installation(
          plans.flatMap((plan) => plan.programs),
          new Map(plans.flatMap((plan) => [...plan.versions])),
        );
        return answers(inspectHost({ ledger, project: f.project, candidates }))
          .deps(target, mail!.metadata)
          .pipe(Effect.provideService(ProcessLedger.Recipient, to.id));
      };
      const listed = { _tag: "listed", uses: now!.uses.map(rowOf) };
      expect(yield* ask([old!, now!])).toEqual(listed);
      expect(yield* ask([now!, old!])).toEqual(listed);
      expect(yield* ask([old!])).toEqual({ _tag: "refused", reason: "unknown" });
      // The other reader has one of the two rooms at every moment, and never both.
      const tree = yield* f.browser();
      const rooms = [
        (yield* tree.open(root)).read.room,
        (yield* tree.open(root + "/child")).read.room,
      ];
      for (const room of rooms) {
        yield* f.change({ _tag: "restricted", room });
        yield* f.grant(room, "reader");
      }
      for (const [had, gets] of [rooms, rooms.toReversed()] as [string, string][]) {
        yield* f.grant(had, "reader", f.me);
        // The access moves before any read after the first `quiet` ones.
        for (const quiet of [1, 2, 3]) {
          let reads = 0;
          const move = Effect.gen(function* () {
            yield* f.grant(had, "reader", f.me, "Delete");
            yield* f.grant(gets, "reader", f.me);
          });
          const moving = {
            ...f.runner,
            transaction: ((step) =>
              Effect.suspend(() => (reads++ === quiet ? Effect.orDie(move) : Effect.void)).pipe(
                Effect.andThen(f.runner.transaction(step)),
              )) as typeof f.runner.transaction,
          };
          expect(yield* ask([now!], moving), `${quiet}`).toEqual(denied);
          if (reads > quiet) {
            yield* f.grant(gets, "reader", f.me, "Delete");
            yield* f.grant(had, "reader", f.me);
          }
        }
        yield* f.grant(had, "reader", f.me, "Delete");
      }
    }).pipe(Effect.scoped),
  depth,
);

// I5. Plant: answer only for a script whose start is accepted, and this is red.
it.effect.prop(
  "I5 property: deps and help say the same of a script with an edge on a borrowed service, which the runner cannot start yet, as of one without",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const text = "from . use push\n" + uses;
      const files = [
        pushAt("push"),
        listenerAt("listener"),
        script("plain", text),
        script("edge", text + "\n@watcher: told -> @p.go {}"),
      ];
      const source = yield* install(draw, files);
      const f = yield* lab(draw);
      for (const change of source.pack.changes) yield* f.change(change);
      const { to } = yield* f.start();
      yield* f.run(f.p.submit(to, f.local, "go"));
      const [mail] = yield* read(f.ledger, f.inbox);
      const lent = { ...to, name: Process.Name.make("svc"), role: "watcher" };
      for (const name of ["plain", "edge"]) {
        const plan = yield* Script.prepare(source.pack, root, name).pipe(
          Effect.provideService(Tree, source.tree),
        );
        const start = plan.spec(Process.Name.make("job"), "public", {}, [lent]);
        if (name === "plain") expect(start).toMatchObject({ _tag: "Success" });
        else expect(start).toMatchObject({ _tag: "Failure", failure: { code: "unsupported" } });
        const { candidates } = installation(plan.programs, plan.versions);
        const inspect = answers(inspectHost({ ledger: f.runner, project: f.project, candidates }));
        const target = {
          program: {
            name,
            version: plan.version,
            source: { room: "bin", registration: plan.registration },
          },
        };
        const ask = <A>(answer: Effect.Effect<A>) =>
          answer.pipe(Effect.provideService(ProcessLedger.Recipient, to.id));
        const use = { role: "watcher", choice: { _tag: "outstanding" } };
        const deps = yield* ask(inspect.deps(target, mail!.metadata));
        expect(deps).toEqual({ _tag: "listed", uses: plan.uses.map(rowOf) });
        expect(deps).toMatchObject({
          uses: expect.arrayContaining([
            expect.objectContaining({
              ...use,
              requirement: { _tag: "actor", role: "watcher" },
            }),
            expect.objectContaining({
              ...use,
              requirement: expect.objectContaining({ _tag: "operation", role: "changes" }),
            }),
          ]),
        });
        expect(yield* ask(inspect.help(target, mail!.metadata))).toMatchObject({
          _tag: "described",
          name,
          roles: [{ role: "watcher" }],
        });
      }
    }).pipe(Effect.scoped),
  depth,
);
