import { expect, it } from "@effect/vitest";
import { read as parse } from "@kalfa/fabsh";
import { EntryId, Ledger, RemoteLedger, Revision } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Arbitrary, Context, Effect, Exit, Layer, Result, Schema, Scope } from "effect";
import { TestClock } from "effect/testing";

import { status } from "./Fabsh.test-support.ts";
import { Request } from "./Fabsh.ts";
import { Script, SendDoor, Tree } from "./index.ts";
import { copy, delivery, started } from "./node.test-support.ts";
import { install, native, root, script, version } from "./Pack.test-support.ts";
import { Input } from "./programs/Flow.ts";
import { decisions, facts, mailOf } from "./RoomFlow.test-support.ts";
import { roomHost, shared } from "./RoomFlow.ts";
import { id, read } from "./Send.test-support.ts";
import { commands, refusals, ScriptHost } from "./Send.ts";
import { ended } from "./ServiceBinding.test-support.ts";
import { joined } from "./Startup.test-support.ts";
import { depth, draws, fixture } from "./Tree.test-support.ts";
import { installation } from "./Versions.ts";
import { projectWriter, stamped } from "./Writers.ts";

const blank = {
  args: {},
  inputs: { go: Schema.Struct({}).annotate({ actions: [] }) },
  outputs: {},
  events: {},
  startup: { actions: [] },
  needs: [],
};
const watch = {
  role: "changes",
  path: ["watch"],
  operation: "watch_reviews",
  version: "1",
  input: Schema.Int,
  answer: Schema.Int,
  events: {},
} as const;
class Watch extends Context.Service<Watch, Program.Provider<typeof watch>>()(
  "prompt-binding-test/watch",
) {}

/** A script whose caller supplies `role`: from its step's need, or from its own `use`. */
const text = (role: string) =>
  role === "changes"
    ? "from . use push\ninputs go p.go\npush as p"
    : `from . use push\nuse @${role}\ninputs go p.go\npush with { changes: @${role} } as p`;

/** A room host with a script, its native step, a service that serves the step and one that does not. */
const lab = Effect.fnUntraced(function* (
  draw: { id: number; word: number; order: boolean },
  role = draw.order ? "changes" : "own",
  /** On a ledger the project's runner may switch a service on, as a project's host has one. */
  switches = false,
) {
  const push = Program.make("push", { ...blank, needs: [{ service: Watch, contract: watch }] });
  const { pack, tree } = yield* install(draw, [
    script("task", text(role)),
    native("push", {
      declaration: push,
      implementation: Program.implement(push, { inputs: { go: () => Effect.void } }),
    }),
  ]);
  const plan = yield* Script.prepare(pack, root, "task").pipe(Effect.provideService(Tree, tree));
  const service = (name: string, provides: NonNullable<Program.Declaration["provides"]>) => {
    const declaration = Program.make(name, { ...blank, provides });
    const implementation = Program.implement(declaration, { inputs: { go: () => Effect.void } });
    return {
      declaration,
      program: Program.supervise(Result.getOrThrow(Program.bind({ declaration, implementation })), {
        restart: ProcessLedger.restartAfter([]),
      }),
    };
  };
  const kinds = {
    listener: { ...service("listener", [watch]), version: version(7) },
    // A later build of the listener.
    newer: { ...service("listener", [watch]), version: version(9) },
    other: { ...service("other", []), version: version(8) },
  };
  const programs = [
    ...plan.programs,
    ...Object.values(kinds).map(({ program }) => program),
  ] as readonly Program.Any[];
  const versions = new Map<Program.Any, string>([
    ...plan.versions,
    ...Object.values(kinds).map(({ program, version }) => [program, version] as const),
  ]);
  const all = [...programs, shared.program];
  const known = installation(all, new Map(versions).set(shared.program, shared.version));
  const f = yield* fixture(draw, all, undefined, known.resolve);
  for (const change of pack.changes) yield* f.change(change);
  // The membership check on the members' ledger takes no write of the project's runner. A project's host holds a copy of it.
  const ledger = switches
    ? Context.get(yield* joined(all, f.ledger, known.resolve), Ledger)
    : f.ledger;
  /** Give or take a member's use of a room, also on that copy. */
  const use = Effect.fnUntraced(function* (room: string, type: "Write" | "Delete" = "Write") {
    yield* f.grant(room, "user", f.them, type);
    if (switches) yield* copy(f.ledger, ledger);
  });
  const place = { project: f.project, place: f.computer };
  const computer = { _tag: "project", ...place } as const;
  const top = id();
  const raw = Context.make(Ledger, ledger);
  const { runner } = yield* stamped(raw, [f.guest]);
  const { sendDoor, tree: sources } = yield* f.bind([f.guest], ledger);
  const outer = yield* Effect.scope;
  const open = Effect.gen(function* () {
    const scope = yield* Scope.fork(outer);
    const rooms = roomHost({ computer, programs, versions }, runner, top, raw);
    const p = commands(runner, place, [f.guest], rooms.programs, top, raw, rooms);
    const registry = yield* rooms
      .recover(p.sendFrom, p.scripts)
      .pipe(
        Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
        Effect.provideService(RemoteLedger, runner),
        Effect.provideService(Tree, sources),
        Effect.provideService(ScriptHost, p.scripts),
        Effect.provideService(Watch, { contract: watch, call: Effect.succeed }),
        Scope.provide(scope),
      );
    return { p, registry, scope };
  });
  let live = yield* open;
  const reopen = Effect.fnUntraced(function* () {
    yield* Scope.close(live.scope, Exit.void);
    live = yield* open;
  });
  let count = 0;
  /** A running service of the project, as the prompt's host offers it under a name. */
  const serve = Effect.fnUntraced(function* (
    name: string,
    kind: keyof typeof kinds = "listener",
    room = "public",
  ) {
    const { program, declaration, version } = kinds[kind];
    const child = {
      name: Process.Name.make(name),
      program,
      version,
      room,
      role: "root" as const,
    };
    const caller = { name: "root", pid: Process.Pid.make("root") };
    const answer = started(
      yield* live.registry.start(child, { root: top, caller, id: name + count++ }),
    );
    const to = { name: child.name, id: answer.id!, room, computer: f.computer };
    return { to, declaration, version, registration: Program.binding(program).name };
  });
  type Binding = Effect.Success<ReturnType<typeof serve>>;
  const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.provideService(SendDoor, sendDoor));
  type Actors = Readonly<Record<string, Binding>>;
  const options = (actors: Actors) => ({
    packs: new Map([["sample", pack]]),
    script: () => Effect.succeed(plan.declaration),
    top: (name: string) => actors[name],
  });
  const host = (actors: Actors) => run(live.p.prepare(options(actors), "/public"));
  const prompt = (actors: Actors) => run(live.p.fabsh(options(actors)).prompt("/public"));
  const writer = yield* projectWriter(ledger, f.project, { registration: "/bin/runner" });
  /** Save that a service runs another build from here on, as the project runner does. */
  const select = Effect.fnUntraced(function* (service: Binding, kind: "listener" | "newer") {
    const { to, registration, version } = service;
    const change = "change" + count++;
    const { version: next, declaration } = kinds[kind];
    yield* writer.transaction((tx) =>
      Result.getOrThrow(
        tx.append(ProcessLedger.streamOf(to.name), EntryId.make("selected:" + change), {
          type: "selected",
          body: ProcessLedger.Selected.make({
            process: to.name,
            id: to.id,
            program: registration,
            change,
            from: version,
            version: next,
            waits: [],
            journalRevision: tx.head("journal/" + to.name + "#" + to.id).revision,
            inboxRevision: tx.head(InboxLedger.streamOf(to.name)).revision,
          }),
        }),
      ),
    );
    return { ...service, declaration, version: next };
  });
  /** Switch a running service, and answer it as the prompt's host offers it from then on. */
  const change = Effect.fnUntraced(function* (service: Binding, kind: "listener" | "newer") {
    const { name, id } = service.to;
    let next = service;
    const took = yield* live.registry.change({
      name,
      id,
      from: service.version,
      to: kinds[kind].version,
      program: kinds[kind].program,
      decide: ({ fits }) =>
        Effect.gen(function* () {
          expect(yield* fits([], 0)).toBe(true);
          next = yield* select(service, kind);
          return "selected" as const;
        }).pipe(Effect.orDie),
    });
    expect(took).toBe(true);
    return next;
  });
  /** The nth job the room started. */
  const job = Effect.fnUntraced(function* (n: number) {
    for (;;) {
      const after = yield* ledger.transaction((tx) => tx.head("os/steps").revision);
      if (after >= n) break;
      yield* ledger.wait("os/steps", after);
    }
    const all = (yield* decisions(ledger, n)) as { result: { to: Binding["to"] } }[];
    return all[n - 1]!.result.to;
  });
  /** What the nth accepted line saved for its room. */
  const accepted = Effect.fnUntraced(function* (n: number) {
    const saved = (yield* run(live.p.find()))[0]!;
    const mail = (yield* read(ledger, InboxLedger.streamOf(saved.to.name)))[n - 1]!;
    const { start } = Schema.decodeUnknownSync(Input.cases.start)(mailOf(mail).message);
    return { bindings: start.bindings, metadata: mail.metadata };
  });
  const journalOf = (to: Binding["to"]) => "journal/" + to.name + "#" + to.id;
  /** Give the job one input and say what it did with it: went on, waits or ended. */
  const asked = Effect.fnUntraced(function* (to: Binding["to"]) {
    const journal = journalOf(to);
    for (;;) {
      const sent = "ask" + count++;
      yield* run(live.p.submit(to, delivery(sent), { _tag: "go", data: {} }));
      for (;;) {
        const after = yield* ledger.transaction((tx) => tx.head(journal).revision);
        const rows = (yield* read(ledger, journal)).map(({ body }) => body);
        if (rows.some((body) => JSON.stringify(body).includes("BindingRefused"))) return "refused";
        const end = rows.filter(ended).find(({ record }) => record.msg.cmd.id === sent);
        const wait = end?.record.msg.value.writes["binding-wait"];
        // The service was still opening, which says nothing about its version.
        if (wait?.waiting && wait.opening) break;
        if (end) return wait?.waiting ? "waits" : "goes on";
        yield* ledger.wait(journal, after);
      }
    }
  });
  const deadlines = Effect.fnUntraced(function* (to: Binding["to"]) {
    const rows = (yield* read(ledger, journalOf(to))).map(({ body }) => body).filter(ended);
    const waits = rows.flatMap(({ record }) => record.msg.value.writes["binding-wait"] ?? []);
    const saved = (yield* read(ledger, "os/binding-deadlines")).map(
      ({ body }) => (body as { deadline: number }).deadline,
    );
    return new Set([...saved, ...waits.filter((w) => !w.opening).map((w) => w.deadline)]);
  });
  const sends = read(ledger);
  /** Wait for the first entry of a stream. */
  const appended = Effect.fnUntraced(function* (stream: string) {
    while ((yield* read(ledger, stream)).length === 0) yield* ledger.wait(stream, Revision.make(0));
  });
  return {
    ...f,
    ledger,
    role,
    use,
    run,
    p: () => live.p,
    host,
    prompt,
    serve,
    select,
    change,
    reopen,
    job,
    accepted,
    asked,
    deadlines,
    scope: () => live.scope,
    sends,
    appended,
  };
});
const line = (role: string, actor: string, program = "task") =>
  `${program} with { ${role}: @${actor} } as job`;

// I4. Plant: hand the plan no bindings (what main did), and this is red.
it.effect.prop(
  "I4 property: a prompt with on a script saves the chosen process id, and its steps start",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const svc = yield* f.serve("svc" + draw.word);
      const p = yield* f.prompt({ chosen: svc });
      const reply = yield* p.line(line(f.role, "chosen"));
      expect(reply).toMatchObject({ _tag: "accepted" });
      const [saved] = yield* f.run(f.p().find());
      const [mail] = yield* read(f.ledger, InboxLedger.streamOf(saved!.to.name));
      expect(mailOf(mail!).message).toMatchObject({
        start: { bindings: [{ role: f.role, to: svc.to }] },
      });
      yield* f.appended("os/steps");
      const [decision] = (yield* decisions(f.ledger, 1)) as { result: { to: typeof svc.to } }[];
      const { to } = decision!.result;
      const [start] = yield* read(f.ledger, ProcessLedger.streamOf(to.name));
      expect(start!.body).toMatchObject({
        args: { borrowed: [{ ...svc.to, role: f.role }], chosen: [f.role] },
      });
      // A launch whose role is missing or never served ends before its first step.
      yield* f.appended(ProcessLedger.streamOf(Script.childName(to.id, 0)));
    }).pipe(Effect.scoped),
  depth,
);

// I4. Plants: drop the lookup's refusal, the fit check or the refusal of a program that is no script, and this is red.
it.effect.prop(
  "I4 property: an unknown or private actor, a role the script does not leave open, a service that does not fit and a native program each refuse and save nothing",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const svc = yield* f.serve("svc");
      const actors = {
        chosen: svc,
        misfit: yield* f.serve("misfit", "other"),
        hidden: { ...svc, to: { ...svc.to, name: Process.Name.make("steps/" + svc.to.id + "/a") } },
        gone: { ...svc, to: { ...svc.to, id: id() } },
        relabeled: { ...svc, version: version(9) },
      };
      const p = yield* f.prompt(actors);
      const before = (yield* facts(f.ledger)).length;
      for (const [source, code] of [
        [line(f.role, "nobody"), "unknown-actor"],
        [line(f.role, "hidden"), "unknown-actor"],
        [line("absent", "chosen"), "binding"],
        [line(f.role, "misfit"), "binding"],
        [line("changes", "chosen", "push"), "unsupported"],
        [line(f.role, "gone"), "denied"],
        [line(f.role, "relabeled"), "denied"],
      ] as const)
        expect(yield* p.line(source), source).toMatchObject({ _tag: "refused", fault: { code } });
      expect(yield* f.sends).toEqual([]);
      expect((yield* facts(f.ledger)).length).toBe(before);
      status(yield* p.line(line(f.role, "chosen")), "accepted");
    }).pipe(Effect.scoped),
  depth,
);

// I4. Plant: leave the service's room out of admission, and this is red.
it.effect.prop(
  "I4 property: a sender who may not use the service's room is refused before anything is saved",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const at = "closed" + draw.id;
      yield* f.add("public", at, at, "own");
      yield* f.setup(at);
      yield* f.grant(at, "reader");
      const p = yield* f.prompt({ chosen: yield* f.serve("svc", "listener", at) });
      expect(yield* p.line(line(f.role, "chosen"))).toMatchObject({
        _tag: "refused",
        fault: { code: "denied" },
      });
      expect(yield* f.sends).toEqual([]);
      yield* f.grant(at, "user");
      status(yield* p.line(line(f.role, "chosen")), "accepted");
    }).pipe(Effect.scoped),
  depth,
);

// I4. Plant: ask every saved binding for its process, and the host cannot read the line an earlier build saved.
it.effect.prop(
  "I4 property: a start saved with only an actor's name still decodes, beside one with its process",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const to = { name: "svc", id: id(), room: "public", computer: "place" + draw.word };
      const saved = (binding: object) => ({
        _tag: "start",
        start: {
          program: {
            name: "task",
            version: version(draw.word),
            source: { room: "bin", registration: "/bin/task" },
          },
          args: {},
          bindings: [binding],
        },
        selections: [],
      });
      for (const binding of [
        { role: "r" + draw.id, actor: "svc" },
        { role: "r" + draw.id, to },
      ]) {
        const read = yield* Schema.decodeUnknownEffect(Input)(saved(binding), {
          onExcessProperty: "error",
        });
        expect(read).toMatchObject({ start: { bindings: [binding] } });
      }
    }),
  depth,
);

const start = (role: string, alias: string) => `task with { ${role}: @chosen } as ${alias}`;

// I5. Plants: start the job without the change that admission saved, and it waits for a version that is gone; keep that change nowhere
// but in the host's memory, and the same after a stop.
it.effect.prop(
  "I5 property: a prompt start on a service that switched before the line starts its steps, also when the host stops first",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, "own", true);
      const svc = yield* f.change(yield* f.serve("svc"), "newer");
      const p = yield* f.prompt({ chosen: svc });
      yield* p.line(start(f.role, "first"));
      yield* f.job(1);
      if (draw.order) yield* Scope.close(f.scope(), Exit.void);
      status(yield* p.line(start(f.role, "second")), "accepted");
      if (draw.order) yield* f.reopen();
      for (const n of [1, 2]) expect(yield* f.asked(yield* f.job(n))).toBe("goes on");
    }).pipe(Effect.scoped),
  depth,
);

for (const before of ["never switched", "switched"] as const)
  for (const when of ["before the room starts the job", "after the job started"] as const)
    // I5. Plant: read the last change when the room starts the job, not when the line is accepted.
    it.effect.prop(
      `I5 property: a prompt start whose service switches ${when} waits against one deadline and goes on when the line's version returns (${before} before the line)`,
      draws,
      (draw) =>
        Effect.gen(function* () {
          const f = yield* lab(draw, "own", true);
          const [own, next] =
            before === "switched"
              ? (["newer", "listener"] as const)
              : (["listener", "newer"] as const);
          let svc = yield* f.serve("svc");
          if (before === "switched") svc = yield* f.change(svc, own);
          const p = yield* f.prompt({ chosen: svc });
          // The first line opens the room, so the next one can be accepted while the host is stopped.
          status(yield* p.line(start(f.role, "first")), "accepted");
          yield* f.job(1);
          if (when === "after the job started") {
            status(yield* p.line(start(f.role, "second")), "accepted");
            expect(yield* f.asked(yield* f.job(2))).toBe("goes on");
            svc = yield* f.change(svc, next);
          } else {
            yield* Scope.close(f.scope(), Exit.void);
            status(yield* p.line(start(f.role, "second")), "accepted");
            svc = yield* f.select(svc, next);
            yield* f.reopen();
          }
          const { bindings, metadata } = yield* f.accepted(2);
          expect(bindings).toEqual([{ role: f.role, to: svc.to }]);
          // The same entry as an earlier build saved, unless the service had switched by then.
          if (before === "never switched")
            expect(Object.keys(metadata).toSorted()).toEqual(["flow", "identity", "writer"]);
          const job = yield* f.job(2);
          expect(yield* f.asked(job)).toBe("waits");
          yield* f.reopen();
          expect(yield* f.asked(job)).toBe("waits");
          svc = yield* f.change(svc, own);
          expect(yield* f.asked(job)).toBe("goes on");
          yield* f.change(svc, next);
          expect(yield* f.asked(job)).toBe("waits");
          expect((yield* f.deadlines(job)).size).toBe(1);
        }).pipe(Effect.scoped),
      depth,
    );

// I5. Plant: drop admission's check of the version, and the line looked up before the switch is accepted.
it.effect.prop(
  "I5 property: a switch between the prompt's lookup and admission refuses the line, and one that came back is judged by the version it has at admission",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, "own", true);
      const looked = yield* f.serve("svc");
      const p = yield* f.prompt({ chosen: looked });
      const moved = yield* f.change(looked, "newer");
      expect(yield* p.line(start(f.role, "early"))).toMatchObject({
        _tag: "refused",
        fault: { code: "denied" },
      });
      expect(yield* f.sends).toEqual([]);
      const back = yield* f.change(moved, "listener");
      status(yield* p.line(start(f.role, "late")), "accepted");
      const job = yield* f.job(1);
      expect(yield* f.asked(job)).toBe("goes on");
      yield* f.change(back, "newer");
      expect(yield* f.asked(job)).toBe("waits");
    }).pipe(Effect.scoped),
  depth,
);

// I5. Plant: read the line without refusing fields it may not have.
it.effect.prop(
  "I5 property: a line that brings a change of its own is refused, and the room never gets it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, "own", true);
      const svc = yield* f.change(yield* f.serve("svc"), "newer");
      const host = yield* f.host({ chosen: svc });
      const source = start(f.role, "job");
      const id = delivery("line" + draw.word);
      const [node] = parse(source, "prompt").nodes;
      const work = yield* host.prepare({ id, source, entry: "prompt", choices: [] }, node);
      if (work._tag !== "dispatch") return yield* Effect.die(work);
      const forged = structuredClone(work.request) as {
        message: { start: { bindings: Array<Record<string, Schema.Json>> } };
      };
      forged.message.start.bindings[0]!["change"] = "change0";
      const { to } = Schema.decodeUnknownSync(Request)(work.request);
      expect(yield* host.admit(id, forged)).toMatchObject({
        _tag: "refused",
        fault: { code: "invalid" },
      });
      expect(yield* read(f.ledger, InboxLedger.streamOf(to.name))).toEqual([]);
      status(yield* host.admit(delivery("again" + draw.word), work.request), "accepted");
      expect(yield* f.asked(yield* f.job(1))).toBe("goes on");
    }).pipe(Effect.scoped),
  depth,
);

// I5. Plant: look the role up as a plain property of the saved changes.
it.effect.prop(
  "I5 property: a role is looked up by its own name only, whatever its script calls it, on a service that switched and on one that did not",
  {
    ...draws,
    role: Arbitrary.schema(Schema.Literals(["constructor", "toString", "valueOf", "__proto__"])),
  },
  ({ role, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, role, true);
      const first = yield* f.serve("svc");
      const svc = draw.order ? yield* f.change(first, "newer") : first;
      const p = yield* f.prompt({ chosen: svc });
      status(yield* p.line(start(role, "job")), "accepted");
      const { metadata } = yield* f.accepted(1);
      expect(Object.keys(metadata["changes"] ?? {})).toEqual(draw.order ? [role] : []);
      const job = yield* f.job(1);
      expect(yield* f.asked(job)).toBe("goes on");
      yield* f.change(svc, draw.order ? "listener" : "newer");
      expect(yield* f.asked(job)).toBe("waits");
    }).pipe(Effect.scoped),
  depth,
);

// I5. Plants: end the wait when a message is set aside, or start the wait anew after one.
it.effect.prop(
  "I5 property: a message set aside for its sender's access leaves the wait for a version and its deadline as they were",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, "own", true);
      const at = "closed" + draw.id;
      yield* f.add("public", at, at, "own");
      yield* f.setup(at);
      yield* f.use(at);
      let svc = yield* f.serve("svc", "listener", at);
      const p = yield* f.prompt({ chosen: svc });
      status(yield* p.line(start(f.role, "job")), "accepted");
      const job = yield* f.job(1);
      if (draw.order) expect(yield* f.asked(job)).toBe("goes on");
      svc = yield* f.change(svc, "newer");
      expect(yield* f.asked(job)).toBe("waits");
      const before = yield* f.deadlines(job);
      expect(before.size).toBe(1);
      svc = yield* f.change(svc, "listener");
      yield* f.use(at, "Delete");
      yield* TestClock.adjust("1 minute");
      const aside = (yield* read(f.ledger, refusals)).length;
      expect(yield* f.asked(job)).toBe("waits");
      expect((yield* read(f.ledger, refusals)).length).toBe(aside + 1);
      expect(yield* f.deadlines(job)).toEqual(before);
      yield* f.use(at);
      expect(yield* f.asked(job)).toBe("goes on");
      yield* f.change(svc, "newer");
      expect(yield* f.asked(job)).toBe("waits");
      expect(yield* f.deadlines(job)).toEqual(before);
    }).pipe(Effect.scoped),
  depth,
);
