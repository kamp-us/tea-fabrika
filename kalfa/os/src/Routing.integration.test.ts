import dns from "node:dns";
import { realpath } from "node:fs/promises";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Door } from "@kalfa/kernel";
import { Program, Process, Tool } from "@kalfa/program";
import { Effect, FileSystem, Option, Schedule, Schema, Stream } from "effect";
import { vi } from "vitest";
import { WebSocket } from "ws";

import { type Binding } from "./Gateway.ts";
import { delivery, disk, fileOf, seed, started } from "./node.test-support.ts";
import { Computer, open, prepare } from "./node.ts";
import { issue, place } from "./Routing.test-support.ts";
import { read } from "./Send.test-support.ts";
import { fixture } from "./Tree.test-support.ts";

it.live(
  "R8 scenario: two loopback links reopen three installations after the owner loses completion",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const scratch = Effect.flatMap(fs.makeTempDirectoryScoped(), (path) =>
        Effect.promise(() => realpath(path)),
      );
      const a = yield* scratch;
      const b = yield* scratch;
      const original = dns.lookup;
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          vi.spyOn(dns, "lookup").mockImplementation((host, ...args) => {
            if (host !== "mini.local" && host !== "127.0.0.1")
              throw new Error("unexpected network");
            Reflect.apply(original, dns, ["127.0.0.1", ...args]);
          }),
        ),
        (spy) => Effect.sync(() => spy.mockRestore()),
      );
      const f = yield* fixture({ id: 519, word: 710, order: false });
      const file = yield* fileOf;
      const authorityHome = yield* scratch;
      const project = open({
        computer: Computer.cases.project.make({ project: f.project, place: f.computer }),
        file,
        authorityHome,
        senders: [f.host],
        programs: [],
      });
      yield* Effect.scoped(project);
      yield* seed(file, f.ledger);
      const first = yield* prepare(f.project, f.member, f.other, a);
      const second = yield* prepare(f.project, f.owner, f.device, b);
      const actions: string[] = [];
      const edit = Tool.make("edit", {
        parameters: Schema.String,
        success: Schema.Void,
        execute: (text) =>
          Effect.sync(() => {
            actions.push(text);
          }),
      });
      const program = Program.make("editor").pipe(
        Program.inputs(Schema.String, function* (text) {
          yield* edit(text);
        }),
      );
      const name = Process.Name.make("editor");
      const room = "public";
      const openAt = (path: string, binding: Binding) =>
        open({
          computer: Computer.cases.personal.make({
            project: f.project,
            place,
            owner: binding.sender.actsFor,
          }),
          file: join(path, "history.db"),
          programs: [program],
          senders: [binding.sender],
        });
      const options = { name: "routing", hostname: "mini.local", bind: "127.0.0.1", port: 0 };
      const local = delivery("work");
      const initial = yield* Effect.scoped(
        Effect.gen(function* () {
          const service = (yield* project).gateway!;
          const left = yield* service.register(first);
          const right = yield* service.register(second);
          const input = JSON.stringify(yield* service.setup(options));
          const one = yield* openAt(a, left);
          const two = yield* openAt(b, right);
          const actor = started(
            yield* two.start({ name, room, id: delivery("session") }, { name, program }).pipe(
              Effect.provideService(
                Door,
                Door.of({
                  check: () => Effect.succeed({ project: f.project, sender: right.sender }),
                }),
              ),
            ),
          );
          const to = { name, room, computer: place, id: actor.id };
          const A = yield* one.attach(left, []);
          const B = yield* two.attach(right, [to]);
          const x = yield* A.connect(input);
          const owner = { _tag: "personal", ...right } as const;
          const request = { to, local, message: "remote" };
          expect(yield* issue(A, A.send(owner, request))).toMatchObject({ _tag: "waiting" });
          expect("exchange" in x).toBe(false);
          yield* x.sync;
          expect(yield* issue(B, B.send(owner, { ...request, message: "local" }))).toMatchObject({
            decision: { _tag: "accepted" },
          });
          const y = yield* B.connect(input);
          const send = WebSocket.prototype.send;
          const complete = Schema.decodeUnknownOption(
            Schema.fromJsonString(
              Schema.Struct({
                method: Schema.Literal("call"),
                params: Schema.Struct({
                  value: Schema.Struct({ op: Schema.Struct({ _tag: Schema.Literal("complete") }) }),
                }),
              }),
            ),
          );
          let dropped = 0;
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
                if (Option.isSome(complete(text))) {
                  dropped++;
                  return this.close(1000);
                }
                Reflect.apply(send, this, [frame, ...args]);
              }),
            ),
            (spy) => Effect.sync(() => spy.mockRestore()),
          );
          expect((yield* Effect.flip(y.sync)).reason).toBe("temporary");
          expect(dropped).toBe(1);
          yield* Effect.repeat(
            Effect.sync(() => actions.length),
            { until: (n) => n === 2, schedule: Schedule.spaced("5 millis") },
          );
          return { left, right, to, request, owner };
        }),
      );
      const { left, right, to, request, owner } = initial;
      const saved = yield* Effect.scoped(
        Effect.gen(function* () {
          const ledger = yield* disk(join(b, "history.db"));
          const entries = yield* read(ledger, "inbox/" + name);
          expect(entries).toHaveLength(2);
          const build = (yield* read(ledger, "os/code"))[0]!.metadata.build;
          expect(build).toMatchObject({ registration: "/bin/runner" });
          expect(entries.map((row) => row.metadata.build)).toEqual([build, build]);
          expect(entries[1]!.body).toMatchObject({
            send: { issuer: left.issuer, local },
            to,
            message: "remote",
          });
          expect(yield* Stream.runCollect(ledger.streams("journal/"))).toHaveLength(1);
          return entries[1]!;
        }),
      );
      const service = (yield* project).gateway!;
      const input = JSON.stringify(yield* service.listen(options));
      const one = yield* openAt(a, left);
      const two = yield* openAt(b, right);
      expect(Option.getOrThrow(yield* two.whereis(name)).id).toBe(to.id);
      const A = yield* one.attach(left, []);
      const B = yield* two.attach(right, [to]);
      yield* Effect.forkScoped(A.run(input, () => Effect.void));
      yield* Effect.forkScoped(B.run(input, () => Effect.void));
      const receipt = yield* Effect.repeat(issue(A, A.status(local)), {
        until: (s) => s._tag === "decided",
        schedule: Schedule.spaced("10 millis"),
      });
      expect(receipt).toEqual({
        _tag: "decided",
        decision: {
          _tag: "accepted",
          entry: saved.id,
          stream: saved.stream,
          position: saved.position,
          revision: saved.revision,
        },
      });
      expect(yield* issue(A, A.send(owner, request))).toEqual(receipt);
      expect(actions).toEqual(["local", "remote"]);
      expect(yield* one.whereis(name)).toEqual(Option.none());
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
