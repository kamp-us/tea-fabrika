import { expect, it } from "@effect/vitest";
import { Effect, Option, Result, Schema } from "effect";

import { Process, Program } from "../index.ts";
import { ProcessLedger } from "../ledger.ts";
import { cases, family, object } from "./Registered.family.test-support.ts";
import { started } from "./Registered.test-support.ts";
import { check } from "./Runner.test-support.ts";

const depth = check(3);
it.effect.prop(
  "C1 child starts keep the first result and order across lost replies",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const cut of [
        "none",
        "claim",
        "claimed",
        "dispatch",
        "ready",
        "published",
        "lost",
        "confirm",
      ]) {
        const w = yield* family(draw);
        const { p, child, other, spec, faults } = w;
        faults.before = cut === "claim" ? "starting" : cut === "ready" ? "started" : "";
        faults.after = cut === "claimed" ? "starting" : cut === "published" ? "started" : "";
        faults.dispatch = cut === "dispatch";
        faults.lost = cut === "lost";
        w.fault.cut = cut === "confirm";
        const answers: unknown[] = [];
        const sibling = {
          ...spec,
          name: other,
          room: w.room + "-2",
          version: w.version,
          shutdown: draw.n,
          role: "flow",
        } as const;
        yield* w.run(
          "pair",
          Effect.gen(function* () {
            const pair = yield* Process.startChildren([spec, sibling]);
            answers.push(Option.getOrThrow(pair));
          }),
        );
        const history = yield* w.count(child, "starting");
        if (cut === "claim") expect(history).toHaveLength(0);
        else expect(history).toHaveLength(1);
        const id = history[0]?.["id"];
        if (cut === "lost") expect(w.lookups).toEqual([p.id, id]);
        Object.assign(faults, {
          before: "",
          after: "",
          offline: false,
          dispatch: false,
          lost: false,
        });
        w.fault.cut = false;
        if (id && typeof id === "string" && draw.order) yield* w.wake(id);
        yield* w.wake(p.id);
        const registrations = yield* ProcessLedger.registrationsOn(w.writer);
        const children = registrations.flatMap((r) =>
          r.holder?.parent?.id === p.id ? [r.holder] : [],
        );
        expect(children).toMatchObject([
          {
            process: child,
            program: w.alias,
            room: w.room,
            version: w.version,
            args: draw.seed,
            parent: { process: w.name, id: p.id, pid: p.pid },
          },
          { process: other, room: sibling.room, role: sibling.role, shutdown: draw.n },
        ]);
        const [first, second] = children;
        expect(first!.request).toBe(JSON.stringify([p.id, "tool-1:pair"]));
        expect(answers).toEqual([
          [
            { name: child, id: first!.id },
            { name: other, id: second!.id },
          ],
        ]);
        for (const c of draw.order ? children : children.toReversed()) {
          yield* w.wake(c.id);
          expect(yield* w.count(c.process, "started")).toHaveLength(1);
          expect(
            (yield* w.read("journal/" + c.journal)).filter((e) => e.type === "opened"),
          ).toHaveLength(1);
        }
        expect(w.inits).toEqual([draw.seed, draw.seed]);
        if (cut === "lost" || cut === "confirm")
          expect(w.lookups).toEqual([p.id, first!.id, second!.id]);
        const later: unknown[] = [];
        yield* w.run(
          "compete",
          Effect.gen(function* () {
            later.push(yield* Process.startChild(spec));
            later.push(
              yield* Process.startChild({
                ...spec,
                name: Process.Name.make(child + "/bad"),
                args: draw.seed + 0.5,
              }),
            );
          }),
        );
        expect(later).toMatchObject([
          { _tag: "already_started", id: first!.id },
          { _tag: "not_started" },
        ]);
        expect(yield* w.count(child, "starting")).toHaveLength(1);
        expect(yield* w.count(child, "answered")).toHaveLength(1);
      }
      const shared = yield* family(draw);
      const original = yield* shared.ready;
      const second = yield* shared.start(shared.other);
      const results: unknown[] = [];
      const retry = Effect.gen(function* () {
        const service = yield* Process;
        const options = { caller: { name: shared.other, pid: second.pid }, id: "tool-1:spawn" };
        results.push(yield* service.startChild(shared.spec, options));
      });
      yield* shared.act(shared.other, second.id, "second", retry);
      yield* shared.act(shared.child, original.id, "finish", Process.finish);
      yield* shared.act(shared.other, second.id, "retry", retry);
      expect(results).toEqual(Array(2).fill({ _tag: "already_started", ...original }));
      expect(shared.inits).toEqual([draw.seed]);
      const failed = yield* family(draw, { fail: true });
      const replies: string[] = [];
      yield* failed.run(
        "fail",
        Effect.gen(function* () {
          replies.push((yield* Process.startChild(failed.spec))._tag);
        }),
      );
      expect(replies).toEqual(["not_started"]);
      expect(yield* failed.count(failed.child, "released")).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C2 only the installed proposal can finish after a parent restart",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const committed of [true, false]) {
        const w = yield* family(draw);
        w.faults.before = committed ? "" : "starting";
        w.faults.dispatch = committed;
        yield* w.run("launch", w.spawn);
        expect(w.starts).toEqual([]);
        expect((yield* w.count(w.child, "starting")).length).toBe(committed ? 1 : 0);
        Object.assign(w.faults, { before: "", dispatch: true });
        const next = yield* w.restart(w.name, w.p);
        expect(w.starts).toHaveLength(0);
        w.faults.dispatch = false;
        yield* w.wake(w.p.id);
        expect(w.starts).toHaveLength(1);
        expect(yield* w.count(w.child, "starting")).toMatchObject([
          { parent: { id: w.p.id, pid: committed ? w.p.pid : next.pid } },
        ]);
        expect(w.inits).toEqual([draw.seed]);
        const calls: string[] = [];
        yield* w.run(
          "check",
          Effect.gen(function* () {
            const service = yield* Process;
            const caller = { name: w.name, pid: next.pid };
            const options = {
              id: "key",
              caller,
              beforeClaim: Effect.sync(() => {
                calls.push("checked");
              }),
            };
            const spec = { ...w.spec, name: w.other };
            const first = yield* service.startChild(spec, options);
            const again = yield* service.startChild(spec, options);
            if (first._tag === "started" && again._tag === "started" && first.id === again.id)
              calls.push("same");
            const wrong = [
              service.startChild(
                { ...spec, version: w.version + "x" },
                { ...options, id: "version" },
              ),
              service.startChild({ ...spec, room: "" }, { ...options, id: "empty" }),
              service.startChild(
                { name: w.other, program: Program.make("worker") },
                { ...options, id: "program" },
              ),
              service.startChild(spec, {
                ...options,
                id: "pid",
                caller: { ...caller, pid: w.p.pid },
              }),
              service.startChild(spec, {
                ...options,
                id: "name",
                caller: { ...caller, name: w.child },
              }),
              service.startChild({ ...spec, name: w.child }, options),
              service.startChild({ ...spec, args: draw.seed + 1 }, options),
              service.startChild({ ...spec, room: "elsewhere" }, options),
            ];
            for (const call of wrong) calls.push((yield* Effect.exit(call))._tag);
          }),
        );
        expect(calls).toEqual(["checked", "same", ...Array<string>(8).fill("Failure")]);
        expect(yield* w.count(w.other, "starting")).toHaveLength(1);
      }
      for (const reply of ["wrong", "extra", "leaf"]) {
        const w = yield* family(draw, { leaf: reply === "leaf" });
        w.fault.reply = reply;
        yield* w.run("bad", w.spawn);
        expect(w.starts).toEqual([]);
        expect(w.inits).toEqual(reply === "leaf" ? [] : [draw.seed]);
        expect(yield* w.count(w.child, "starting")).toHaveLength(reply === "leaf" ? 0 : 1);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C3 termination waits for release and keeps its exact target or refusal",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const exact of [false, true]) {
        const w = yield* family(draw);
        const first = yield* w.ready;
        const next = yield* w.restart(w.name, w.p);
        const child = yield* w.restart(w.child, first);
        const caller = { name: w.name, pid: next.pid };
        const wrong = { name: w.child, id: w.p.id };
        const target = exact ? { name: w.child, id: child.id } : w.child;
        const answers: string[] = [];
        const stop = Effect.gen(function* () {
          const process = yield* Process;
          for (const [id, value] of [
            ["wrong", wrong],
            ["missing", w.other],
            ["stop", target],
          ] as const) {
            const result = yield* Effect.result(process.terminateChild(value, { id, caller }));
            answers.push(Result.isFailure(result) ? "refused" : "ended");
          }
        });
        yield* w.run("stop", stop);
        expect(answers).toEqual(["refused", "refused"]);
        w.faults.after = "released";
        yield* w.wake(child.id);
        Object.assign(w.faults, { offline: false, after: "" });
        yield* w.wake(child.id);
        expect(yield* w.count(w.child, "released")).toHaveLength(1);
        expect(yield* w.count(w.child, "exited")).toMatchObject([
          { pid: first.pid },
          { pid: child.pid, reason: { _tag: "shutdown" } },
        ]);
        expect(w.controls("exit")).toEqual(
          draw.trap ? [{ _tag: "exit", pid: next.pid, reason: { _tag: "shutdown" } }] : [],
        );
        const replacement = yield* w.start(w.child);
        yield* w.wake(next.id);
        expect(answers.at(-1)).toBe("ended");
        yield* w.run("another", Process.startChild({ ...w.spec, name: w.other }));
        yield* w.run("repeat", stop);
        expect(answers.slice(-3)).toEqual(["refused", "refused", "ended"]);
        yield* w.wake(replacement.id);
        const owned = (yield* w.live).find((x) => x.process === w.other)!;
        yield* w.run("finish", Process.finish);
        const fresh = yield* w.start();
        const result: string[] = [];
        yield* w.act(
          w.name,
          fresh.id,
          "foreign",
          Effect.gen(function* () {
            for (const name of [w.child, w.other]) {
              result.push((yield* Effect.result(Process.terminateChild(name)))._tag);
            }
          }),
        );
        expect(result).toEqual(["Failure", "Failure"]);
        expect((yield* w.live).map((x) => x.id)).toContain(replacement.id);
        yield* w.wake(owned.id!);
        expect((yield* w.live).map((x) => x.id)).toContain(owned.id);
        const name = Process.Name.make(w.child + "/owned");
        const startedHere: ReturnType<typeof started>[] = [];
        yield* w.act(
          w.name,
          fresh.id,
          "acquire",
          Effect.gen(function* () {
            startedHere.push(started(yield* Process.startChild({ ...w.spec, name })));
          }),
        );
        const last = startedHere[0]!;
        const completion: string[] = [];
        yield* w.act(
          w.name,
          fresh.id,
          "terminate",
          Effect.gen(function* () {
            yield* Process.terminateChild({ name, id: last.id }).pipe(Effect.orDie);
            completion.push("done");
          }),
        );
        expect(completion).toEqual([]);
        yield* w.wake(last.id);
        yield* w.wake(fresh.id);
        expect(completion).toEqual(["done"]);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C7 unavailable child dispatch keeps the pending step and earlier alarm",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* family(draw);
      yield* w.run("timer", Effect.void);
      const due = w.storage(w.p.id).alarm();
      w.faults.dispatch = true;
      yield* w.run("pending", w.spawn);
      expect(w.storage(w.p.id).alarm()).not.toBeNull();
      expect(w.storage(w.p.id).alarm()).toBeLessThanOrEqual(due!);
      expect(yield* w.count(w.name, "exited")).toEqual([]);
      const claim = (yield* w.count(w.child, "starting"))[0]!;
      const id = Schema.decodeUnknownSync(Process.Id)(claim["id"]);
      const saved = object(w.row(w.p.id));
      w.faults.dispatch = false;
      w.faults.offline = true;
      yield* w.wake(w.p.id);
      w.faults.offline = false;
      expect(w.row(w.p.id)).toEqual(saved);
      yield* w.post(w.name, "after");
      yield* w.wake(w.p.id);
      expect(w.starts.map((s) => s.id)).toEqual([id]);
      expect(w.inputs.at(-1)?.message).toBe("after");
      const kv = w.storage(id).state.storage.kv;
      const key = "hosted/" + w.child;
      const live = object(kv.get(key));
      kv.put(key, {
        ...live,
        registration: {
          ...object(live["registration"]),
          parent: { process: w.name, id, pid: w.p.pid },
        },
      });
      yield* w.post(w.child, "bad");
      yield* w.wake(id);
      expect(w.inputs.at(-1)?.message).toBe("after");
      expect(w.inits).toEqual([draw.seed]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C1 a retryable pending start checks the holder again under the same key",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* family(draw);
      const other = yield* w.start(w.other);
      w.faults.dispatch = true;
      yield* w.run("spawn", w.spawn);
      w.faults.dispatch = false;
      const answers: string[] = [];
      const compete = Effect.gen(function* () {
        const process = yield* Process;
        const answer = yield* process.startChild(w.spec, {
          id: "compete",
          caller: { name: w.other, pid: other.pid },
          retryOnPending: true,
        });
        answers.push(answer._tag);
      });
      yield* w.act(w.other, other.id, "first", compete);
      expect(answers).toEqual(["already_present"]);
      yield* w.wake(w.p.id);
      yield* w.act(w.child, w.starts[0]!.id, "finish", Process.finish);
      yield* w.act(w.other, other.id, "retry", compete);
      expect(answers).toEqual(["already_present", "started"]);
      expect(yield* w.count(w.child, "starting")).toHaveLength(2);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C3 a kill checks the original start and confirms its release after name reuse",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* family(draw);
      const first = yield* w.ready;
      const target = { name: w.child, id: first.id };
      const answers: string[] = [];
      const request = "tool-1:spawn";
      const stop = (id: string, startRequest: string) =>
        Effect.gen(function* () {
          const process = yield* Process;
          const result = yield* Effect.result(
            process.terminateChild(target, {
              id,
              caller: { name: w.name, pid: w.p.pid },
              startRequest,
              signal: "kill",
            }),
          );
          answers.push(Result.isFailure(result) ? "refused" : "ended");
        });
      yield* w.run("check", stop("wrong", request + "-wrong"));
      expect(answers).toEqual(["refused"]);
      yield* w.run("end", stop("kill", request));
      expect(answers).toEqual(["refused"]);
      yield* w.wake(first.id);
      expect(yield* w.count(w.child, "exited")).toMatchObject([
        { pid: first.pid, reason: { _tag: "killed" } },
      ]);
      expect(w.controls("exit")).toEqual([]);
      const replacement = yield* w.start(w.child);
      yield* w.wake(w.p.id);
      yield* w.run("recover", stop("again", request));
      yield* w.run("foreign", stop("other", request + "-wrong"));
      expect(answers).toEqual(["refused", "ended", "ended", "refused"]);
      yield* w.wake(replacement.id);
      expect((yield* w.live).map((x) => x.id)).toContain(replacement.id);
    }).pipe(Effect.scoped),
  depth,
);
