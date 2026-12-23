import { expect, it } from "@effect/vitest";
import { EntryId, Ledger, RemoteLedger, Revision } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import {
  Context,
  Deferred,
  Effect,
  Equal,
  Exit,
  Layer,
  Option,
  Result,
  Schedule,
  Schema,
  Stream,
} from "effect";

import { job, line } from "./Confirmation.test-support.ts";
import { controls } from "./Control.ts";
import { none } from "./Given.test-support.ts";
import { Script, SendDoor, Tree } from "./index.ts";
import { delivery, started } from "./node.test-support.ts";
import { build, native, root, script, source, version } from "./Pack.test-support.ts";
import { command, request } from "./Pause.test-support.ts";
import { decide, Input } from "./programs/Flow.ts";
import { setup } from "./RoomFlow.test-support.ts";
import { roomHost } from "./RoomFlow.ts";
import { prepareWithInterpreter } from "./Script.ts";
import { runner } from "./ScriptRunner.ts";
import { id, read } from "./Send.test-support.ts";
import { commands, ScriptHost } from "./Send.ts";
import { depth, draws, fixture } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

const outer = "from . use task\ninputs repair job.repair\ntask as job";
const task = "from . use edit, spare\ninputs repair writer.fix\nedit as writer\nedit";
const editor = root + "/edit";
const room = "public";
const interpreter = { registration: "/bin/fabsh", version: version(91) };
const wake = { _tag: "@wake" };
type Draw = Parameters<typeof fixture>[0];
const environment = Effect.fnUntraced(function* (draw: Draw) {
  let current: ReturnType<typeof roomHost> | undefined;
  const f = yield* fixture(draw, [], undefined, (start) => current?.executable(start));
  const delivered = yield* Deferred.make<void>();
  /** Each check of a job's saved choices: the job's name, and the interpreter that ran it. */
  const interpreted: Array<readonly [string, string]> = [];
  const calls: unknown[] = [];
  const init: unknown[] = [];
  const owner = id();
  const tree = yield* f.browser();
  const make = Effect.fnUntraced(function* (
    n: number,
    text = task,
    runtime = interpreter.version,
    enabled = true,
    spare = 6,
    sourceText = outer,
  ) {
    const declaration = Program.make("edit", {
      args: {},
      inputs: { fix: Schema.Struct({ notes: Schema.String }).annotate({ actions: [] }) },
      outputs: {},
      events: {},
      startup: { actions: [] },
      needs: [],
    });
    const implementation = Program.implement(declaration, {
      init: () =>
        Effect.gen(function* () {
          if (!enabled) return yield* Effect.die("stale native callback");
          init.push([
            n,
            yield* ProcessLedger.Recipient,
            (yield* read(f.ledger, "processes/" + name))[0]?.body,
          ]);
        }),
      inputs: {
        fix: ({ notes }) =>
          Effect.gen(function* () {
            calls.push([n, notes, yield* ProcessLedger.Recipient]);
            yield* Deferred.succeed(delivered, undefined);
            if (notes === "end") return yield* Process.finish;
          }),
      },
    });
    const pack = yield* build([
      script("outer", sourceText),
      script("task", text),
      native("edit", { declaration, implementation }, version(n)),
      native("spare", source("spare", "unused", []), version(spare)),
    ]);
    if (!mounted) {
      for (const change of pack.changes) yield* f.change(change);
      mounted = true;
    }
    // The kernel cannot replace a program in place yet. Only the listing changes.
    const listing = <A extends Effect.Success<ReturnType<typeof tree.open>>>(value: A) => ({
      ...value,
      entries: value.entries.map(
        (item) => pack.changes.find((c) => c.entry.name === item.name)?.entry ?? item,
      ),
    });
    // Each synthetic deployment has one immutable pack. Read it and check its
    // original permission once per fixture. Other proofs still go through the tree.
    const snapshot = listing(yield* tree.open(root));
    const resume = yield* Effect.cached(Effect.map(tree.resume(snapshot.read), listing));
    const installed = Tree.of({
      ...tree,
      open: (path) =>
        path === root ? Effect.succeed(snapshot) : Effect.map(tree.open(path), listing),
      resume: (proof) =>
        Equal.equals(snapshot.read, proof) ? resume : Effect.map(tree.resume(proof), listing),
    });
    const factory: typeof runner = (name, contract, children, validate) =>
      runner(name, contract, children, (...args) =>
        Effect.andThen(
          Effect.sync(() => {
            interpreted.push([args[0].name, runtime]);
          }),
          validate(...args),
        ),
      );
    const plan = yield* prepareWithInterpreter({ version: runtime, implementation: factory })(
      pack,
      root,
      "outer",
    ).pipe(Effect.provideService(Tree, installed));
    return { ...plan, tree: installed };
  });
  const name = Process.Name.make("job" + draw.id);
  let mounted = false;
  const a = yield* make(1);
  const b = yield* make(2);
  const senders = [f.guest] as const;
  const { sendDoor } = yield* f.bind(senders);
  const computer = { place: f.computer, project: f.project };
  const open = Effect.fnUntraced(function* (
    plans: readonly (typeof a)[],
    options: {
      omit?: Program.Any;
      tree?: Tree["Service"];
      pause?: Deferred.Deferred<void>;
      deployment?: string;
      extra?: readonly (readonly [Program.Any, string])[];
    } = {},
  ) {
    const versions = new Map<Program.Any, string>([
      ...plans.flatMap((plan) =>
        [...plan.versions].filter(
          ([p]) => p !== options.omit && Program.binding(p).name !== root + "/spare",
        ),
      ),
      ...(options.extra ?? []),
    ]);
    const programs = [...versions.keys()];
    const raw = Context.make(Ledger, f.ledger);
    const { runner, client } = yield* stamped(raw, senders);
    const rooms = roomHost(
      { build: undefined, computer, programs, versions, deployment: options.deployment ?? "first" },
      runner,
      owner,
      raw,
    );
    current = rooms;
    const p = commands(runner, computer, senders, programs, owner, raw, rooms);
    const pause = options.pause;
    const { offer, attend } = p.scripts;
    const scripts = {
      offer,
      attend,
      ...ScriptHost.of({
        ...p.scripts,
        dispatch: (issuer, action) =>
          pause && Schema.is(Schema.TaggedStruct("repair", {}))(action.message)
            ? Deferred.succeed(pause, undefined).pipe(Effect.asVoid)
            : p.scripts.dispatch(issuer, action),
      }),
    };
    const registry = yield* rooms
      .recover(p.sendFrom, scripts, {
        ...none,
        installer: Context.make(Tree, options.tree ?? a.tree),
      })
      .pipe(
        Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
        Effect.provideService(RemoteLedger, runner),
      );
    const start = Effect.fnUntraced(function* (plan: typeof a, target = name, key = "start") {
      const spec = Result.getOrThrow(plan.spec(target, room, {}, []));
      const { id } = started(
        yield* registry.start(spec, {
          id: key,
          root: owner,
          caller: { name: "root", pid: Process.Pid.make("root") },
        }),
      );
      return { name: target, id, room, computer: f.computer };
    });
    const submit = (
      to: typeof ProcessLedger.Addressed.fields.to.Type,
      key: string,
      message: Schema.Json,
    ) => p.submit(to, delivery(key), message).pipe(Effect.provideService(SendDoor, sendDoor));
    const child = (owner: typeof Process.Id.Type, slot = 0) =>
      Effect.gen(function* () {
        const name = Script.childName(owner, slot);
        const where = Option.getOrThrow(
          yield* Effect.repeat(Effect.andThen(Effect.yieldNow, registry.whereis(name)), {
            until: Option.isSome,
            times: 2000,
          }),
        );
        return { name, id: where.id!, room, computer: f.computer };
      });
    return { owner, registry, rooms, runner, client, submit, child, start };
  });
  return { ...f, open, name, a, b, make, calls, init, interpreted, delivered };
});

it.effect.prop(
  "V2 every ordered slot is saved before the first callback, including repeated unnamed steps",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* environment(draw);
      const host = yield* f.open([f.a]);
      const to = yield* host.start(f.a);
      const nested = f.a.children[0]!;
      const expected = {
        id: to.id,
        program: root + "/outer",
        version: f.a.version,
        args: {
          source: outer,
          interpreter,
          owned: [
            {
              registration: root + "/task",
              version: nested.version,
              path: [0],
              source: task,
              interpreter,
            },
            { registration: editor, version: version(1), path: [0, 0] },
            { registration: editor, version: version(1), path: [0, 1] },
          ],
        },
      };
      const [claim] = yield* read(f.ledger, ProcessLedger.streamOf(f.name));
      expect(claim!.body).toMatchObject(expected);
      expect(f.init).toEqual([]);
      yield* host.submit(to, "wake", wake);
      const job = yield* host.child(to.id);
      const first = yield* host.child(job.id);
      yield* host.child(job.id, 1);
      expect(f.init[0]).toMatchObject([1, first.id, expected]);
      for (const [to, registration, build] of [
        [job, root + "/task", nested.version],
        [first, editor, version(1)],
      ] as const) {
        const history = [
          ...(yield* read(f.ledger, ProcessLedger.streamOf(to.name))),
          ...(yield* read(f.ledger, "journal/" + to.name + "#" + to.id)),
        ];
        for (const row of history)
          expect(row.metadata.build).toMatchObject({ registration, version: build });
      }
    }).pipe(Effect.scoped),
  depth,
);

for (const reverse of [false, true])
  it.effect.prop(
    "V3 one saved choice selects the original input codec, reversed " + reverse,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* environment(draw);
        const nativeCalls: unknown[] = [];
        const delivered = yield* Deferred.make<void>();
        const old = Program.make("worker").pipe(
          Program.inputs(Schema.Int, (n) =>
            Effect.gen(function* () {
              nativeCalls.push(n);
              yield* Deferred.succeed(delivered, undefined);
            }),
          ),
        );
        const next = Program.make("worker").pipe(
          Program.inputs(Schema.String, (s) =>
            Effect.sync(() => {
              nativeCalls.push(s);
            }),
          ),
        );
        const extra = [
          [old, version(3)],
          [next, version(4)],
        ] as const;
        const original = yield* Effect.scoped(
          Effect.gen(function* () {
            const host = yield* f.open([f.a], { extra: [extra[0]] });
            const to = yield* host.start(f.a);
            const name = Process.Name.make("old");
            const first = started(
              yield* host.registry.start(
                { name, room, program: old, version: version(3) },
                {
                  id: "old",
                  root: host.owner,
                  caller: { name: "root", pid: Process.Pid.make("root") },
                },
              ),
            );
            return { to, worker: { ...to, name, id: first.id } };
          }),
        );
        const host = yield* f.open(reverse ? [f.b, f.a] : [f.a, f.b], {
          extra: reverse ? extra.toReversed() : extra,
          tree: f.b.tree,
        });
        expect((yield* host.submit(original.worker, "bad", "wrong"))._tag).toBe("refused");
        expect((yield* host.submit(original.worker, "good", draw.id))._tag).toBe("accepted");
        yield* Deferred.await(delivered);
        expect(nativeCalls).toEqual([draw.id]);
      }).pipe(Effect.scoped),
    depth,
  );

for (const reverse of [false, true])
  for (const n of [1, 2])
    it.effect.prop(
      "V3 same-text plans dispatch to handler " + n + ", reversed " + reverse,
      draws,
      (draw) =>
        Effect.gen(function* () {
          const f = yield* environment(draw);
          const old = yield* Effect.scoped(
            Effect.flatMap(f.open([f.a]), (host) => host.start(f.a)),
          );
          const host = yield* f.open(reverse ? [f.b, f.a] : [f.a, f.b], { tree: f.b.tree });
          const fresh = yield* host.start(f.b, Process.Name.make("new"), "new");
          const to = n === 1 ? old : fresh;
          yield* host.submit(to, "wake" + n, wake);
          const job = yield* host.child(to.id);
          const writer = yield* host.child(job.id);
          const message = { _tag: "repair", data: { notes: String(draw.word) } };
          const key = "fix" + n;
          const receipt = yield* host.submit(to, key, message);
          expect(receipt._tag).toBe("accepted");
          expect(yield* host.submit(to, key, message)).toEqual(receipt);
          yield* Deferred.await(f.delivered);
          expect(f.calls).toEqual([[n, String(draw.word), writer.id]]);
          expect(yield* read(f.ledger, "inbox/" + writer.name)).toHaveLength(1);
        }).pipe(Effect.scoped),
      depth,
    );

it.effect.prop(
  "P6 cold script dispatch waits for resume and retains the selected child",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* environment(draw);
      const cut = yield* Deferred.make<void>();
      const bound = yield* controls({ project: f.project, place: f.computer }, [f.guest]);
      const { to, job, writer, before } = yield* Effect.scoped(
        Effect.gen(function* () {
          const host = yield* f.open([f.a], { pause: cut });
          const to = yield* host.start(f.a);
          yield* host.submit(to, "wake", wake);
          const job = yield* host.child(to.id);
          const writer = yield* host.child(job.id);
          yield* host.submit(to, "repair", { _tag: "repair", data: { notes: String(draw.word) } });
          yield* Deferred.await(cut);
          const hold = request(to, "pause", "hold");
          expect(
            (yield* bound.forRunner(host.runner, host.owner)(command(hold), "exec", hold))._tag,
          ).toBe("accepted");
          return { to, job, writer, before: yield* read(f.ledger, "inbox/" + job.name) };
        }),
      );
      const host = yield* f.open([f.b, f.a], { tree: f.b.tree });
      const other = yield* host.start(f.b, Process.Name.make("other"), "peer");
      yield* host.submit(other, "peer", wake);
      yield* host.child(other.id);
      expect(yield* read(f.ledger, "inbox/" + job.name)).toEqual(before);
      expect(f.calls).toEqual([]);
      const resume = request(to, "resume", "release");
      expect(
        (yield* bound.forRunner(host.runner, host.owner)(command(resume), "exec", resume))._tag,
      ).toBe("accepted");
      yield* Deferred.await(f.delivered);
      expect(f.calls).toEqual([[1, String(draw.word), writer.id]]);
    }).pipe(Effect.scoped),
  depth,
);

const stepSucceeded = Schema.is(
  Schema.Struct({ record: Schema.Struct({ msg: Schema.TaggedStruct("step_ok", {}) }) }),
);

for (const cut of ["before activation", "after handoff"] as const)
  it.effect.prop(
    "V4 V5 missing descendants hold the whole job " + cut,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* environment(draw);
        const paused = yield* Deferred.make<void>();
        const original = yield* Effect.scoped(
          Effect.gen(function* () {
            const host = yield* f.open([f.a], { pause: paused });
            const to = yield* host.start(f.a);
            if (cut === "before activation") return { to };
            yield* host.submit(to, "wake", wake);
            const job = yield* host.child(to.id);
            const writer = yield* host.child(job.id);
            yield* host.submit(to, "one", { _tag: "repair", data: { notes: String(draw.word) } });
            yield* Deferred.await(paused);
            expect(f.calls).toEqual([]);
            expect(yield* read(f.ledger, "inbox/" + writer.name)).toEqual([]);
            return { to, writer };
          }),
        );
        const { to } = original;
        const stream = "journal/" + to.name + "#" + to.id;
        const before = yield* read(f.ledger, stream);
        const missing = {
          process: to.name,
          id: to.id,
          registration: editor,
          version: version(1),
          path: [0, 0],
        };
        const omit = [...f.a.versions.keys()].find((p) => Program.binding(p).name === editor)!;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const host = yield* f.open([f.a, f.b], { omit, tree: f.b.tree });
            expect(yield* host.registry.whereis(to.name)).toEqual(Option.none());
            const status = yield* host.rooms.availability();
            expect(status).toMatchObject({
              _tag: "waiting",
              missing: expect.arrayContaining([missing, { ...missing, path: [0, 1] }]),
            });
            expect(JSON.stringify(status)).not.toContain("source");
            expect(yield* read(f.ledger, stream)).toEqual(before);
            expect(f.calls).toEqual([]);
            expect((yield* host.submit(to, "absent", wake))._tag).toBe("pending");
            const other = yield* host.start(f.b, Process.Name.make("other"), "independent");
            yield* host.submit(other, "begin", wake);
            const nested = yield* host.child(other.id);
            yield* host.child(nested.id);
            expect(f.calls).toEqual([]);
            const code = yield* read(f.ledger, "os/code");
            const refused = code.find((row) => row.type === "code.refused");
            expect(refused?.body).toMatchObject(missing);
            expect(refused?.metadata.build).not.toMatchObject({
              registration: editor,
              version: version(1),
            });
          }),
        );
        const writer = yield* Effect.scoped(
          Effect.gen(function* () {
            const host = yield* f.open([f.b, f.a], { tree: f.b.tree });
            if (cut === "before activation") {
              yield* host.submit(to, "wake", wake);
              yield* host.submit(to, "one", { _tag: "repair", data: { notes: String(draw.word) } });
            }
            const job = yield* host.child(to.id);
            const writer = yield* host.child(job.id);
            if (original.writer) expect(writer).toEqual(original.writer);
            // The callback can still be cut before its answer is saved. Reopen only
            // after the writer confirms that step, past its earlier init confirmation.
            const journal = "journal/" + writer.name + "#" + writer.id;
            const confirmed = yield* f.ledger.follow(journal, Revision.make(0)).pipe(
              Stream.dropWhile((row) => !stepSucceeded(row.body)),
              Stream.filter((row) => row.type === "confirmed"),
              Stream.runHead,
            );
            expect(Option.isSome(confirmed)).toBe(true);
            expect(f.calls).toEqual([[1, String(draw.word), writer.id]]);
            return writer;
          }),
        );
        const resumed = yield* f.open([f.a, f.b], { tree: f.b.tree });
        expect(yield* read(f.ledger, "inbox/" + writer.name)).toHaveLength(1);
        expect(f.calls).toHaveLength(1);
        expect((yield* resumed.rooms.availability()).required).toContainEqual(missing);
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "V5 each owner retains its steps through child exit until final release and name reuse",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* environment(draw);
      const host = yield* f.open([f.a]);
      const one = yield* host.start(f.a);
      const two = yield* host.start(f.a, Process.Name.make("two"), "two");
      yield* host.submit(one, "activate", wake);
      const first = yield* host.child(one.id);
      const writer = yield* host.child(first.id);
      yield* host.submit(writer, "end", { _tag: "fix", data: { notes: "end" } });
      yield* Effect.repeat(
        Effect.andThen(Effect.yieldNow, read(f.ledger, ProcessLedger.streamOf(writer.name))),
        { times: 2000, until: (rows) => rows.some((row) => row.type === "released") },
      );
      const owners = Effect.map(host.rooms.availability(), (status) =>
        status.required
          .filter((item) => item.registration === editor && item.path.length === 2)
          .map((item) => item.id),
      );
      expect(yield* owners).toEqual([one.id, one.id, two.id, two.id]);
      yield* host.registry.terminateChild(f.name, {
        root: host.owner,
        id: "stop",
        caller: { name: "root", pid: Process.Pid.make("root") },
      });
      expect(yield* owners).toEqual([two.id, two.id]);
      const again = yield* host.start(f.a, f.name, "again");
      expect(again.id).not.toBe(one.id);
      expect(yield* owners).toEqual([two.id, two.id, again.id, again.id]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "V1 V6 claims, immediate refusals, opener, handlers and settlement use the loaded writer across deployments",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* environment(draw);
      const job = Program.make("job", { args: Schema.Int }).pipe(
        Program.init(({ args }) => (args < 0 ? Effect.fail("failed") : Effect.void)),
        Program.inputs(Schema.Int, (n) => (n === 0 ? Effect.fail("refused") : Effect.void)),
      );
      const extra = [[job, version(7)]] as const;
      const caller = { name: "root", pid: Process.Pid.make("root") };
      const start = yield* Effect.scoped(
        Effect.gen(function* () {
          const host = yield* f.open([], { extra });
          const child = { name: f.name, room, program: job, version: version(7) };
          const launch = (args: number, id: string) =>
            host.registry.start({ ...child, args }, { id, root: host.owner, caller });
          expect((yield* launch(Number.NaN, "invalid"))._tag).toBe("not_started");
          expect((yield* launch(-1, "failed"))._tag).toBe("not_started");
          const start = started(yield* launch(draw.id, "works"));
          expect((yield* launch(draw.word, "competitor"))._tag).toBe("already_started");
          const to = { name: f.name, room, id: start.id, computer: f.computer };
          yield* host.submit(to, "invalid", 0);
          yield* host.submit(to, "works", draw.word + 1);
          const stream = "journal/" + f.name + "#" + start.id;
          yield* Effect.repeat(Effect.andThen(Effect.yieldNow, read(f.ledger, stream)), {
            times: 2000,
            until: (rows) => rows.some((row) => JSON.stringify(row.body).includes("works")),
          });
          const key = EntryId.make("forgery");
          yield* host.runner.append("private", key, {
            type: "test",
            body: null,
            metadata: { build: { registration: editor, version: version(1) } },
          });
          expect((yield* read(f.ledger, "private"))[0]?.metadata.build).not.toEqual({
            registration: editor,
            version: version(1),
          });
          expect(
            (yield* Effect.flip(
              host.client.append("os/code", key, { type: "code.loaded", body: null }),
            ))._tag,
          ).toBe("AdmissionRefused");
          return start;
        }),
      );
      const stream = ProcessLedger.streamOf(f.name);
      const journal = "journal/" + f.name + "#" + start.id;
      const before = yield* read(f.ledger, stream);
      const first = { registration: "job", version: version(7), deployment: "first" };
      const loaded = (yield* read(f.ledger, "os/code")).find(
        (row) =>
          row.type === "code.loaded" &&
          Schema.is(Schema.Struct({ registration: Schema.Literal("job") }))(row.body),
      );
      expect(loaded?.body).toMatchObject(first);
      for (const row of [...before, ...(yield* read(f.ledger, journal))]) {
        expect(row.metadata.build, row.type).toEqual(first);
        expect(row.position).toBeGreaterThan(loaded!.position);
      }
      const host = yield* f.open([], { extra, deployment: "second" });
      yield* host.registry.terminateChild(f.name, { root: host.owner, id: "stop", caller });
      const after = yield* read(f.ledger, stream);
      expect(after.slice(0, before.length)).toEqual(before);
      expect(after.at(-1)?.type).toBe("released");
      for (const row of after.slice(before.length))
        expect(row.metadata.build).toEqual({ ...first, deployment: "second" });
      expect((yield* host.rooms.availability()).required).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "V7 ambiguous installations fail without running, changed launches cannot start children",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* environment(draw);
      const duplicate = Program.make(editor).pipe(Program.inputs(Schema.Int, () => Effect.void));
      expect(
        Exit.isFailure(yield* Effect.exit(f.open([f.a], { extra: [[duplicate, version(1)]] }))),
      ).toBe(true);
      expect((yield* read(f.ledger, "os/code")).some((row) => row.type === "code.failed")).toBe(
        true,
      );
      const host = yield* f.open([f.a]);
      const spec = Result.getOrThrow(f.a.spec(f.name, room, {}, []));
      const { owned } = spec.args;
      const [head, ...tail] = owned;
      for (const [i, patch] of [
        { source: task },
        { name: Process.Name.make("other") },
        { room: "other" },
        { owned: tail },
        { owned: [...owned, head!] },
        ...[
          { registration: "/other/edit" },
          { version: version(8) },
          { path: [4] },
          { source: outer },
        ].map((change) => ({ owned: [{ ...head!, ...change }, ...tail] })),
        { interpreter: { ...interpreter, version: version(8) } },
      ].entries()) {
        const answer = yield* host.registry.start(
          { ...spec, args: { ...spec.args, ...patch } },
          {
            root: host.owner,
            id: "bad" + i,
            caller: { name: "root", pid: Process.Pid.make("root") },
          },
        );
        expect(answer._tag).toBe("not_started");
      }
      expect(f.init).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "V4 changed interpreter and nested text each hold the original path",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* environment(draw);
      const to = yield* Effect.scoped(Effect.flatMap(f.open([f.a]), (host) => host.start(f.a)));
      const before = yield* read(f.ledger, ProcessLedger.streamOf(f.name));
      const changed = yield* f.make(1, task + "\n", interpreter.version);
      const other = yield* f.make(1, task, version(92));
      for (const [plan, registration, version] of [
        [changed, root + "/task", f.a.children[0]!.version],
        [other, interpreter.registration, interpreter.version],
      ] as const) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const host = yield* f.open([plan], { tree: plan.tree });
            const status = yield* host.rooms.availability();
            expect(status).toMatchObject({
              _tag: "waiting",
              missing: expect.arrayContaining([
                { process: to.name, id: to.id, registration, version, path: [0] },
              ]),
            });
            expect(yield* read(f.ledger, ProcessLedger.streamOf(f.name))).toEqual(before);
            expect(f.init).toEqual([]);
          }),
        );
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "V4 an accepted line keeps its choice before the shared flow starts a child",
  draws,
  (draw) =>
    Effect.gen(function* () {
      let paused = true;
      const flow = {
        version: version(9),
        program: Program.supervise(
          Program.make("/bin/flow").pipe(
            Program.inputs(Input, (input) => (paused ? Effect.never : decide(input))),
          ),
          { restart: Schedule.recurs(1) },
        ),
      };
      const f = yield* setup(draw, Effect.void, flow);
      const line = yield* Effect.scoped(
        Effect.gen(function* () {
          const host = yield* f.memory();
          expect((yield* host.exec(f.first))._tag).toBe("accepted");
          return (yield* host.run(host.p.find()))[0]!;
        }),
      );
      paused = false;
      f.installed.versions.set(f.program, version(draw.word + 2));
      yield* Effect.scoped(
        Effect.gen(function* () {
          const host = yield* f.memory();
          expect(yield* host.registry.whereis(line.to.name)).toEqual(Option.none());
          expect(yield* host.run(host.p.step(line.send))).toBeUndefined();
          expect(f.starts).toEqual([]);
        }),
      );
      f.installed.versions.set(f.program, f.release);
      const restored = yield* f.memory();
      const decision = yield* Effect.repeat(restored.run(restored.p.step(line.send)), {
        until: (value) => !!value,
      });
      expect(decision?.result._tag).toBe("started");
      expect(f.starts).toEqual([draw.id]);
    }).pipe(Effect.scoped),
  depth,
);

const leafOf = (plan: Effect.Success<ReturnType<typeof environment>>["a"]) =>
  [...plan.versions.keys()].find((program) => Program.binding(program).name === editor)!;

it.effect.prop(
  "V3 a retained plan executes the rebuilt native child and never the stale closure",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* environment(draw);
      const retained = yield* f.make(1, task, interpreter.version, false);
      const to = yield* Effect.scoped(
        Effect.flatMap(f.open([retained]), (host) => host.start(retained)),
      );
      const host = yield* f.open([retained], {
        omit: leafOf(retained),
        extra: [[leafOf(f.a), version(1)]],
      });
      expect((yield* host.rooms.availability())._tag).toBe("ready");
      yield* host.submit(to, "begin", wake);
      const nested = yield* host.child(to.id);
      const editor = yield* host.child(nested.id);
      expect(f.init[0]).toMatchObject([
        1,
        editor.id,
        {
          _tag: "starting",
          id: to.id,
          process: to.name,
          program: root + "/outer",
          version: retained.version,
        },
      ]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "V4 same text without the exact plan waits at the owning path",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* environment(draw);
      const to = yield* Effect.scoped(Effect.flatMap(f.open([f.a]), (host) => host.start(f.a)));
      const host = yield* f.open([f.b], { extra: [[leafOf(f.a), version(1)]], tree: f.b.tree });
      expect(yield* host.rooms.availability()).toMatchObject({
        _tag: "waiting",
        missing: expect.arrayContaining([
          {
            process: to.name,
            id: to.id,
            registration: root + "/outer",
            version: f.a.version,
            path: [],
          },
          {
            process: to.name,
            id: to.id,
            registration: root + "/task",
            version: f.a.children[0]!.version,
            path: [0],
          },
        ]),
      });
      expect(yield* host.registry.whereis(to.name)).toEqual(Option.none());
      const independent = yield* host.start(f.b, Process.Name.make("independent"), "new");
      expect(Option.getOrThrow(yield* host.registry.whereis(independent.name)).id).toBe(
        independent.id,
      );
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "V4 the loaded interpreter factory executes only its own saved choices",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* environment(draw);
      const other = yield* f.make(2, task, version(92));
      const old = yield* Effect.scoped(Effect.flatMap(f.open([f.a]), (host) => host.start(f.a)));
      const host = yield* f.open([other, f.a]);
      const fresh = yield* host.start(other, Process.Name.make("fresh"), "new");
      // A host also looks at the jobs that wait, so a check belongs to the job it was made for.
      const own = new Map<string, string>();
      for (const [to, digest] of [
        [old, interpreter.version],
        [fresh, version(92)],
      ] as const) {
        f.interpreted.length = 0;
        yield* host.submit(to, "wake-" + digest, wake);
        const step = yield* host.child(to.id);
        yield* host.child(step.id);
        own.set(to.name, digest).set(step.name, digest);
        expect(f.interpreted.map(([name]) => name)).toEqual(
          expect.arrayContaining([to.name, step.name]),
        );
        expect(f.interpreted).toEqual(f.interpreted.map(([name]) => [name, own.get(name)]));
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "V3 a changed unused import preserves the accepted choice and its read checks",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* environment(draw);
      const text = outer.replace("use task", "use task, spare");
      const first = yield* f.make(1, task, interpreter.version, true, 6, text);
      const to = yield* Effect.scoped(Effect.flatMap(f.open([first]), (host) => host.start(first)));
      const next = yield* f.make(1, task, interpreter.version, true, 7, text);
      expect(next.choice).toEqual(first.choice);
      const reads: unknown[] = [];
      const tree = Tree.of({
        ...next.tree,
        resume: (proof) =>
          Effect.andThen(
            Effect.sync(() => {
              reads.push(proof);
            }),
            next.tree.resume(proof),
          ),
      });
      const host = yield* f.open([next], { tree });
      expect((yield* host.rooms.availability())._tag).toBe("ready");
      expect(Option.getOrThrow(yield* host.registry.whereis(to.name)).id).toBe(to.id);
      yield* host.submit(to, "wake", wake);
      const job = yield* host.child(to.id);
      const writer = yield* host.child(job.id);
      const { args } = Result.getOrThrow(first.spec(to.name, room, {}, []));
      expect(reads.slice(0, args.selections.length)).toEqual(
        args.selections.map((item) => item.read),
      );
      expect(f.init[0]).toMatchObject([1, writer.id, { id: to.id, args: { source: text } }]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "U7 a room with no undecided input still requires its saved interpreter",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const flow = {
        version: version(draw.id + 1),
        program: Program.supervise(Program.make("/bin/flow").pipe(Program.inputs(Input, decide)), {
          restart: Schedule.recurs(1),
        }),
      };
      const f = yield* setup(draw, Effect.void, flow);
      const to = yield* Effect.scoped(
        Effect.gen(function* () {
          const host = yield* f.memory();
          expect((yield* host.exec(f.first))._tag).toBe("accepted");
          const [line] = yield* host.run(host.p.find());
          const decision = yield* Effect.repeat(host.run(host.p.step(line!.send)), {
            until: (value) => !!value,
          });
          expect(decision?.result._tag).toBe("started");
          return line!.to;
        }),
      );
      f.installed.flow = { ...flow, version: version(draw.id + 2) };
      yield* Effect.scoped(
        Effect.gen(function* () {
          const waiting = yield* f.memory();
          expect(yield* waiting.rooms.availability()).toMatchObject({
            _tag: "waiting",
            missing: expect.arrayContaining([
              {
                id: to.id,
                process: to.name,
                version: flow.version,
                registration: "/bin/flow",
                path: [],
              },
            ]),
          });
          expect(yield* waiting.registry.whereis(to.name)).toEqual(Option.none());
        }),
      );
      f.installed.flow = flow;
      const resumed = yield* f.memory();
      expect(Option.getOrThrow(yield* resumed.registry.whereis(to.name)).id).toBe(to.id);
      expect(f.starts).toEqual([draw.id]);
    }),
  depth,
);

it.effect.prop(
  "F16 an unavailable version can finish while its runner remains open",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* environment(draw);
      const to = yield* Effect.scoped(Effect.flatMap(f.open([f.a]), (host) => host.start(f.a)));
      const host = yield* f.open([f.b], { tree: f.b.tree });
      expect(yield* host.registry.whereis(to.name)).toEqual(Option.none());
      const bound = yield* controls({ project: f.project, place: f.computer }, [f.guest]);
      const ask = job(to, draw.order ? "stop" : "kill", id());
      const submit = () => bound.forRunner(host.runner, host.owner)(line(ask), "prompt", ask);
      expect((yield* submit())._tag).toBe("ending");
      const rows = yield* Effect.repeat(
        Effect.andThen(Effect.yieldNow, read(f.ledger, "processes/" + to.name)),
        { until: (rows) => rows.at(-1)?.type === "released", times: 2000 },
      );
      expect(rows.at(-1)?.type).toBe("released");
      expect(rows.filter((row) => row.type === "started")).toHaveLength(1);
      expect((yield* submit())._tag).toBe("ended");
    }).pipe(Effect.scoped),
  depth,
);

for (const [place, versioned, installed] of [
  ["here", false, false],
  ["here", true, false],
  ["here", true, true],
  ["away", false, false],
  ["away", true, false],
  ["away", true, true],
] as const)
  it.effect.prop(
    `V11 a start of another registry is not the project's need, place ${place}, versioned ${versioned}, installed ${installed}`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* environment(draw);
        const agent = Program.make("agent").pipe(Program.inputs(Schema.Int, () => Effect.void));
        const release = version(7);
        const { own, left } = yield* Effect.scoped(
          Effect.gen(function* () {
            const host = yield* f.open([f.a]);
            const services = yield* Layer.build(
              Layer.merge(JournalLedger.layer(), SupervisorLedger.layer).pipe(
                Layer.provide(Layer.succeed(RemoteLedger, host.runner)),
              ),
            );
            const p = yield* ProcessLedger.recoverOn(host.runner, {
              programs: [agent],
              versions: new Map(versioned ? [[agent, release]] : []),
              place: place === "here" ? f.computer : Process.Place.make("away" + draw.id),
            }).pipe(Effect.provideContext(services));
            const name = Process.Name.make("agent" + draw.id);
            const spec = { name, program: agent, ...(versioned ? { version: release } : {}) };
            const { id } = started(
              yield* p.startChild(spec, { id: "summon" }).pipe(Effect.provideContext(services)),
            );
            // A helper of the agent is no need of the project either.
            const helper = Process.Name.make(name + "/helper");
            const pid = Option.getOrThrow(yield* p.whereis(name)).pid;
            yield* p
              .startChild({ ...spec, name: helper }, { id: "help", caller: { name, pid } })
              .pipe(Effect.provideContext(services));
            return { own: yield* host.start(f.a), left: { id, names: [name, helper] } };
          }),
        );
        const rows = Effect.forEach(left.names, (name) =>
          read(f.ledger, ProcessLedger.streamOf(name)),
        );
        const before = yield* rows;
        for (const _ of [1, 2])
          yield* Effect.scoped(
            Effect.gen(function* () {
              const host = yield* f.open([f.a], installed ? { extra: [[agent, release]] } : {});
              const status = yield* host.rooms.availability();
              expect(status._tag).toBe("ready");
              expect(new Set(status.required.map((item) => item.id))).toEqual(new Set([own.id]));
              expect(Option.getOrThrow(yield* host.registry.whereis(f.name)).id).toBe(own.id);
            }),
          );
        expect(yield* rows).toEqual(before);
        const code = yield* read(f.ledger, "os/code");
        expect(code.filter((row) => row.type === "code.refused")).toEqual([]);
      }).pipe(Effect.scoped),
    depth,
  );
