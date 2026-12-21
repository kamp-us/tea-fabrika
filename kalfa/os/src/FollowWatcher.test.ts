import { expect, it } from "@effect/vitest";
import { EntryId, Ledger, RemoteLedger } from "@kalfa/ledger";
import { Process, Program, State, Tool } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Context, Effect, Exit, Layer, Queue, Schema, Scope } from "effect";
import { TestClock } from "effect/testing";

import { picture, requests } from "./Follow.test-support.ts";
import { delivery, started } from "./node.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { observeOn, stream, success } from "./ScriptOrder.test-support.ts";
import { lab, read } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { installation } from "./Versions.ts";

const room = "public";
const launch = Effect.fnUntraced(function* (
  draw: { id: number; word: number; order: boolean },
  program: Program.Any,
) {
  const programs = [program];
  const versions = new Map([[program, version(1)]]);
  const f = yield* lab(draw, programs);
  const { runner, ledger, computer: place, project, root, guest } = f;
  const p = commands(
    runner,
    { project, place },
    [guest],
    programs,
    root,
    Context.make(Ledger, ledger),
    undefined,
    installation(programs, versions).executable,
  );
  const open = ProcessLedger.recover({ programs, place, versions, sendFrom: p.sendFrom }).pipe(
    Effect.provideService(Program.Follow, p.observer),
    Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
    Effect.provideService(RemoteLedger, runner),
  );
  let scope = yield* Scope.fork(yield* Effect.scope);
  const registry = yield* open.pipe(Scope.provide(scope));
  const name = Process.Name.make("watcher" + draw.id);
  const { id } = started(
    yield* registry.start({ name, program, room, version: version(1) }, { id: "start" }),
  );
  const to = { name, id, room, computer: place };
  const journal = stream(to);
  const saved = (key: string) =>
    observeOn(ledger)(journal, read(ledger, journal), (rows) => {
      const answer = rows.findLast(
        (row) => Schema.is(success)(row.body) && row.body.record.msg.cmd.id === key,
      );
      if (!answer || !Schema.is(success)(answer.body)) return false;
      const applied = Schema.Struct({
        record: Schema.Struct({ sourceId: Schema.Literal(answer.body.record.id) }),
      });
      return rows.some((row) => row.type === "applied" && Schema.is(applied)(row.body));
    });
  const restart = Effect.gen(function* () {
    yield* Scope.close(scope, Exit.void);
    scope = yield* Scope.fork(yield* Effect.scope);
    yield* open.pipe(Scope.provide(scope));
  });
  return { ...f, to, p, saved, restart };
});

it.effect.prop(
  "J6 an open handoff is busy until its answer is applied and never counts as work",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const tokens = yield* Queue.unbounded<{ tool: string; id: string }>();
      const task = Tool.deferred("check", {
        parameters: Schema.Int,
        success: Schema.Int,
        error: Schema.String,
        execute: (_, __, token) => Effect.asVoid(Queue.offer(tokens, token)),
      });
      const worker = Program.make("worker").pipe(
        Program.inputs(Schema.Union([Schema.Int, task.answer]), function* (input) {
          if (typeof input === "number") yield* task(input);
        }),
      );
      const f = yield* launch(draw, worker);
      const q = requests(f.to);
      const first = picture(yield* f.run(f.p.follow(q.open)));
      yield* f.run(f.p.submit(f.to, delivery("ask"), draw.word));
      const token = yield* Queue.take(tokens);
      yield* f.saved("ask");
      const busy = picture(yield* f.run(f.p.follow(q.next(first.through))));
      expect(busy.steps[0]).toMatchObject({ worked: false, activity: "working" });
      expect(busy.changes).toEqual([]);
      yield* f.runner.append("inbox/" + f.to.name, EntryId.make("done"), {
        type: "message",
        body: {
          _tag: "tool_answer",
          token,
          result: draw.order
            ? { _tag: "success", value: draw.id }
            : { _tag: "failure", error: "busy" },
        },
      });
      yield* f.saved("done");
      const idle = picture(yield* f.run(f.p.follow(q.next(busy.through))));
      expect(idle.steps[0]).toMatchObject({ worked: false, activity: "idle" });
      expect(idle.changes).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

const Through = State.make("through", {
  schema: Schema.NullOr(Program.DeliveryId),
  defaultValue: () => null,
});
for (const cut of ["before", "after"] as const)
  it.effect.prop(
    "J8 the registered watcher keeps its original sender across a timer and a restart " +
      cut +
      " save",
    draws,
    (draw) =>
      Effect.gen(function* () {
        const replies = yield* Queue.unbounded<{
          key: string;
          after: Program.DeliveryId | null;
          answer: Exit.Exit<typeof Program.FollowReply.Type>;
        }>();
        let pause = cut === "before";
        const watcher = Program.make("watch").pipe(
          Program.inputs(Schema.Union([Schema.Int, Process.Timeout]), function* (input) {
            const key = (yield* Program.Step).id;
            const after = yield* Through;
            const q = requests({
              id: (yield* ProcessLedger.Recipient)!,
              name: Process.Name.make("watcher" + draw.id),
            });
            const answer = yield* Effect.exit(
              (yield* Program.Follow).call(after ? q.next(after) : q.open),
            );
            yield* Queue.offer(replies, { key, after, answer });
            if (!Exit.isSuccess(answer) || !("steps" in answer.value)) return;
            if (pause && typeof input !== "number") {
              pause = false;
              yield* Effect.never;
            }
            yield* Through.set(answer.value.through);
            if (!after) yield* Process.startTimer(10);
          }),
        );
        const f = yield* launch(draw, watcher);
        const take = Effect.gen(function* () {
          const { key, after, answer } = yield* Queue.take(replies);
          expect(answer._tag, key).toBe("Success");
          return { key, after, reply: picture(yield* answer) };
        });
        yield* f.run(f.p.submit(f.to, delivery("open"), draw.id));
        const first = yield* take;
        expect(first.reply._tag).toBe("opened");
        yield* f.saved(first.key);
        yield* f.restart;
        yield* TestClock.adjust(10);
        const timer = yield* take;
        expect(timer.key.startsWith("timer:")).toBe(true);
        expect(timer.after).toBe(first.reply.through);
        expect(timer.reply).toMatchObject({
          _tag: "updated",
          changes: [],
          steps: [{ worked: false, activity: "idle" }],
        });
        expect(timer.reply.through).not.toBe(first.reply.through);
        if (cut === "after") yield* f.saved(timer.key);
        yield* f.restart;
        if (cut === "before") {
          expect(yield* take).toEqual(timer);
          yield* f.saved(timer.key);
        }
        const other = yield* f.install([f.host]);
        yield* other.run(other.p.submit(f.to, delivery("other"), draw.word));
        const last = yield* take;
        expect(last.key).toBe("other");
        expect(last.after).toBe(timer.reply.through);
        expect(last.reply._tag).toBe("updated");
        yield* f.saved(last.key);
      }).pipe(Effect.scoped),
    depth,
  );
