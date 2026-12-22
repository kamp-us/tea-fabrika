import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Door, Target } from "@kalfa/kernel";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Option, Result, Schedule, Schema } from "effect";

import { readersOf } from "./Access.ts";
import { status } from "./Fabsh.test-support.ts";
import { Script, SendDoor, Tree } from "./index.ts";
import { delivery, disk, fileOf, seed, started } from "./node.test-support.ts";
import { open } from "./node.ts";
import { build, native, root, script, source, version } from "./Pack.test-support.ts";
import { decide, Input } from "./programs/Flow.ts";
import { decisions, facts, mailOf, setup } from "./RoomFlow.test-support.ts";
import { shared } from "./RoomFlow.ts";
import { read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

it.effect.prop(
  "R8 two installed prompts keep the same SQLite choice, step and chain across reopen",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const file = yield* fileOf;
      const options = { ...f.installed, file };
      yield* Effect.scoped(open(options));
      yield* seed(file, f.ledger);
      const { door, sendDoor } = yield* f.bind(f.chain);
      const original = yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* open(options);
          const shell = p.fabsh(f.options);
          const [a, b] = yield* Effect.all([shell.prompt(f.path), shell.prompt(f.path)]);
          const replies = yield* Effect.all([a.line(f.first, f.key), b.line(f.second, f.key)], {
            concurrency: "unbounded",
          });
          for (const r of replies) status(r, "accepted");
          const sends = yield* p.find();
          expect(sends).toHaveLength(2);
          expect(sends[0]!.to).toEqual(sends[1]!.to);
          expect(sends[0]!.send.issuer).not.toBe(sends[1]!.send.issuer);
          const original = yield* Effect.forEach(sends, ({ send }) =>
            Effect.repeat(p.step(send), { until: (result) => result !== undefined }),
          );
          expect(original).toMatchObject([
            { result: { _tag: "started" } },
            { result: { _tag: "refused" } },
          ]);
          const to = original[0]!.to;
          const target = { room: f.room, name: to.name, id: delivery("raw") };
          const refused = yield* Effect.flip(
            p.start(target, {
              name: target.name,
              program: f.program,
              args: { ticket: draw.word },
              version: f.release,
            }),
          );
          expect(refused.reason).toBe("invalid");
          expect(f.starts).toHaveLength(1);
          return original;
        }).pipe(Effect.provideService(SendDoor, sendDoor), Effect.provideService(Door, door)),
      );
      const winner = original[0]!;
      if (winner.result._tag !== "started") return yield* Effect.die("missing winner");
      const child = winner.result.to;
      const ticket = f.starts[0]!;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const ledger = yield* disk(file);
          const [choice] = yield* read(ledger, ProcessLedger.streamOf(winner.to.name));
          expect(choice!.body).toMatchObject({
            id: winner.to.id,
            room: f.room,
            version: shared.version,
            program: "/bin/flow",
            role: "flow",
          });
          const [first] = yield* read(ledger, InboxLedger.streamOf(winner.to.name));
          expect(mailOf(first!).send).toEqual(winner.send);
          expect(first!.metadata.identity).toEqual({ _tag: "stamped", senders: f.chain });
          expect(yield* decisions(ledger, 2)).toEqual(original);
          expect((yield* facts(ledger)).filter((row) => row.type === "starting")).toHaveLength(2);
        }),
      );
      const missing = { ...options, versions: new Map([[f.program, version(draw.word + 2)]]) };
      yield* Effect.scoped(
        Effect.gen(function* () {
          const host = yield* open(missing);
          expect(yield* host.availability()).toMatchObject({
            _tag: "waiting",
            missing: [
              {
                process: child.name,
                id: child.id,
                registration: f.registration,
                version: f.release,
                path: [],
              },
            ],
          });
          expect(yield* host.whereis(child.name)).toEqual(Option.none());
        }),
      );
      const next = yield* f.bind(f.other);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* open({
            ...options,
            senders: f.other,
            rootAvailable: Effect.die("root requested"),
          });
          expect(Option.getOrThrow(yield* p.whereis(child.name)).id).toBe(child.id);
          expect(Option.getOrThrow(yield* p.whereis(winner.to.name)).id).toBe(winner.to.id);
          status(yield* p.fabsh(f.options).exec(f.path, "@after check --commit c1"), "accepted");
          yield* f.received(1);
          expect(f.inputs[0]).toMatchObject({
            child: child.id,
            args: { ticket },
            identity: { _tag: "stamped", senders: f.other },
          });
        }).pipe(Effect.provideService(SendDoor, next.sendDoor)),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* open(options);
          expect(yield* p.step(winner.send)).toEqual(winner);
        }).pipe(Effect.provideService(SendDoor, sendDoor)),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

it.effect.prop(
  "R8 a fresh installation runs a compatible flow and its selected native executable",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const file = yield* fileOf;
      const calls: string[] = [];
      const flow = {
        version: version(7),
        program: Program.supervise(
          Program.make("/bin/flow").pipe(
            Program.inputs(Input, function* (input) {
              calls.push((yield* Program.Step).id);
              yield* decide(input);
            }),
          ),
          { restart: Schedule.recurs(1) },
        ),
      };
      const pack = yield* build([native("ci", f, f.release)]);
      for (const change of pack.changes) yield* f.change(change);
      const { tree, sendDoor } = yield* f.bind(f.chain);
      const selected = yield* pack
        .inspect("/packs/sample", "ci")
        .pipe(Effect.provideService(Tree, tree));
      const loaded = yield* pack.resolve(selected).pipe(Effect.provideService(Tree, tree));
      const options = {
        ...f.installed,
        programs: [loaded.program],
        versions: new Map([[loaded.program, loaded.version]]),
        flow,
        file,
      };
      yield* Effect.scoped(open(options));
      yield* seed(file, f.ledger);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* open(options);
          const prompt = yield* p.fabsh({ packs: new Map([["sample", pack]]) }).prompt(f.path);
          status(yield* prompt.line("from /packs/sample use ci"), "local");
          const receipt = yield* prompt.line(f.first);
          if (receipt._tag !== "accepted") return yield* Effect.die("line refused");
          const [line] = yield* p.find();
          const saved = yield* Effect.repeat(p.step(line!.send), {
            until: (result) => result !== undefined,
          });
          expect(saved?.result).toMatchObject({ _tag: "started" });
          expect(calls).toEqual([receipt.entry]);
          expect(f.starts).toEqual([draw.id]);
        }).pipe(Effect.provideService(SendDoor, sendDoor)),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const host = yield* open({ ...options, flow: shared });
          expect(yield* host.availability()).toMatchObject({
            _tag: "waiting",
            missing: [{ registration: "/bin/flow", version: flow.version, path: [] }],
          });
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

it.effect.prop(
  "R8 a checked mounted script owns its native step and keeps the original activation",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const declaration = Program.make("worker", {
        args: { ticket: Schema.Int },
        inputs: { check: Schema.Struct({ commit: Schema.String }).annotate({ actions: [] }) },
        outputs: {},
        events: { passed: Schema.Struct({ ticket: Schema.Int }).annotate({ final: true }) },
        startup: { actions: [] },
        needs: [],
      });
      const starts: number[] = [];
      const implementation = Program.implement(declaration, {
        init: ({ args }) =>
          Effect.sync(() => {
            starts.push(args.ticket);
          }),
        inputs: { check: () => Effect.void },
      });
      const pack = yield* build([
        native("worker", { declaration, implementation }),
        script(
          "task",
          `from . use worker
args --ticket
outputs done { ticket }
worker --ticket $ticket as job
@job: passed -> done!`,
        ),
      ]);
      for (const change of pack.changes) yield* f.change(change);
      const { tree, sendDoor } = yield* f.bind(f.chain);
      const plan = yield* Script.prepare(pack, root, "task").pipe(
        Effect.provideService(Tree, tree),
      );
      const file = yield* fileOf;
      const options = { ...f.installed, file, programs: plan.programs, versions: plan.versions };
      yield* Effect.scoped(open(options)).pipe(Effect.provideService(Tree, tree));
      yield* seed(file, f.ledger);
      const original = yield* Effect.scoped(
        Effect.gen(function* () {
          const host = yield* open(options);
          const prompt = yield* host
            .fabsh({
              packs: new Map([["sample", pack]]),
              script: () => Effect.succeed(plan.declaration),
            })
            .prompt(f.path);
          status(yield* prompt.line("from /packs/sample use task"), "local");
          const line = "task --ticket " + draw.id + " as after";
          const receipt = yield* prompt.line(line, f.key);
          status(receipt, "accepted");
          const [first] = yield* host.find();
          const decision = yield* Effect.repeat(host.step(first!.send), {
            until: (value) => !!value,
          });
          expect(decision!.result).toMatchObject({ _tag: "started" });
          if (decision?.result._tag !== "started") return yield* Effect.die("missing script");
          const to = decision.result.to;
          expect(yield* prompt.line(line, f.key)).toEqual(receipt);
          const child = Script.childName(to.id, 0);
          const worker = yield* Effect.repeat(host.whereis(child), { until: Option.isSome });
          expect(starts).toEqual([draw.id]);
          const { inspect } = yield* prompt.display;
          if (!inspect) return yield* Effect.die("missing inspection");
          const snapshot = yield* inspect("after");
          expect(snapshot.jobs[0]?.args).toEqual({ ticket: draw.id });
          expect(JSON.stringify(snapshot)).not.toContain("worker --ticket");
          return { to, child, id: Option.getOrThrow(worker).id, owner: first!.to.id };
        }).pipe(Effect.provideService(Tree, tree), Effect.provideService(SendDoor, sendDoor)),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const ledger = yield* disk(file);
          const inbox = yield* read(ledger, InboxLedger.streamOf(original.to.name));
          expect(inbox).toHaveLength(1);
          expect(inbox[0]!.metadata.identity).toEqual({ _tag: "stamped", senders: f.chain });
          expect(mailOf(inbox[0]!)).toMatchObject({
            send: { issuer: original.owner },
            senders: readersOf(f.chain),
            to: original.to,
            message: { _tag: "@wake" },
          });
          const [start] = yield* read(ledger, ProcessLedger.streamOf(original.to.name));
          expect(start!.body).toMatchObject({ role: "flow", parent: { id: original.owner } });
          const [worker] = yield* read(ledger, ProcessLedger.streamOf(original.child));
          expect(worker!.body).toMatchObject({ parent: { id: original.to.id } });
        }),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const reopened = yield* open({ ...options, senders: f.other });
          expect(Option.getOrThrow(yield* reopened.whereis(original.child)).id).toBe(original.id);
          const { sendDoor } = yield* f.bind(f.other);
          const binding = {
            ...plan.children[0]!,
            to: { name: original.child, id: original.id!, room: f.room, computer: f.computer },
          };
          for (const options of [{ local: () => binding }, { top: () => binding }]) {
            const reply = yield* reopened
              .fabsh(options)
              .exec(f.path, "@worker check --commit c1")
              .pipe(Effect.provideService(SendDoor, sendDoor));
            expect(reply).toMatchObject({ _tag: "refused", fault: { code: "unknown-actor" } });
          }
        }).pipe(Effect.provideService(Tree, tree)),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

it.effect.prop(
  "R7 public flow-prefixed workers remain addressable through local and top bindings on reopen",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const file = yield* fileOf;
      const options = { ...f.installed, file };
      yield* Effect.scoped(open(options));
      yield* seed(file, f.ledger);
      const { door, sendDoor } = yield* f.bind(f.chain);
      const names = [
        Process.Name.make("flow/ciworker" + draw.id),
        Script.childName(f.root, draw.word),
      ];
      const bindings = yield* Effect.scoped(
        Effect.gen(function* () {
          const host = yield* open(options);
          return yield* Effect.forEach(names, (name) =>
            Effect.gen(function* () {
              const { id } = started(
                yield* host.start(
                  { name, room: f.room, id: delivery("public") },
                  { name, program: f.program, args: { ticket: draw.id }, version: f.release },
                ),
              );
              return {
                ...f.selected,
                registration: f.registration,
                to: { name, id, room: f.room, computer: f.computer },
              };
            }),
          );
        }).pipe(Effect.provideService(Door, door)),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const host = yield* open(options);
          for (const binding of bindings) {
            for (const source of [{ local: () => binding }, { top: () => binding }])
              status(
                yield* host.fabsh(source).exec(f.path, "@after check --commit c1"),
                "accepted",
              );
          }
          yield* f.received(4);
          expect((yield* host.find()).map(({ to }) => to)).toEqual(
            bindings.flatMap(({ to }) => [to, to]),
          );
        }).pipe(Effect.provideService(SendDoor, sendDoor)),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

it.effect.prop(
  "V7 Node preserves an accepted script answer after its pack changes",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const pack = yield* build([
        native("helper", source("helper", "accepted", []), f.release),
        script("task", "from . use helper\nhelper"),
      ]);
      for (const change of pack.changes) yield* f.change(change);
      const { tree, door } = yield* f.bind(f.chain);
      let replaced = false;
      const installed = Tree.of({
        ...tree,
        open: (path) =>
          Effect.map(tree.open(path), (listing) =>
            replaced
              ? { ...listing, entries: listing.entries.filter((entry) => entry.name !== "task") }
              : listing,
          ),
      });
      const plan = yield* Script.prepare(pack, root, "task").pipe(
        Effect.provideService(Tree, installed),
      );
      const file = yield* fileOf;
      const options = { ...f.installed, file, programs: plan.programs, versions: plan.versions };
      const spec = Result.getOrThrow(plan.spec(Process.Name.make("job"), f.room, {}, []));
      const launch = (id: string) =>
        Effect.gen(function* () {
          const service = yield* open(options);
          return yield* service.start(
            Target.make({ name: spec.name, room: f.room, id: delivery(id) }),
            spec,
          );
        }).pipe(
          Effect.scoped,
          Effect.provideService(Tree, installed),
          Effect.provideService(Door, door),
        );
      const first = yield* launch("accepted");
      expect(first._tag).toBe("started");
      replaced = true;
      expect(yield* launch("accepted")).toEqual(first);
      expect((yield* Effect.flip(launch("new"))).reason).toBe("invalid");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
