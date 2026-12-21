import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Door } from "@kalfa/kernel";
import { Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Option, Schedule } from "effect";

import { status } from "./Fabsh.test-support.ts";
import { SendDoor, Tree } from "./index.ts";
import { delivery, disk, fileOf, seed, waitFor } from "./node.test-support.ts";
import { open } from "./node.ts";
import { build, native, version } from "./Pack.test-support.ts";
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
      expect((yield* Effect.flip(Effect.scoped(open(missing)))).reason).toBe("program");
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
          yield* waitFor(() => f.inputs.length === 1);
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
      expect((yield* Effect.flip(Effect.scoped(open({ ...options, flow: shared })))).reason).toBe(
        "program",
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
