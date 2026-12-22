import { expect, it } from "@effect/vitest";
import { child, EntryId, EntryName } from "@kalfa/ledger";
import { Effect, Schema } from "effect";

import { Process } from "../index.ts";
import { cases, family } from "./Registered.family.test-support.ts";
import { started } from "./Registered.test-support.ts";
import { check } from "./Runner.test-support.ts";

const depth = check(3);
it.effect.prop(
  "C4 monitors follow the watched pid and never notify a replacement watcher",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* family(draw);
      const c = yield* w.start(w.child);
      const refs: (typeof Process.Ref.Type)[] = [];
      yield* w.run(
        "watch",
        Effect.gen(function* () {
          refs.push(yield* Process.monitor(w.child));
          refs.push(yield* Process.monitor({ name: w.child, pid: c.pid }));
          refs.push(yield* Process.monitor(w.child));
          yield* Process.demonitor(refs[2]!);
          yield* Process.demonitor(refs[2]!);
          refs.push(yield* Process.monitor(w.other));
          refs.push(yield* Process.monitor({ name: w.child, pid: w.p.pid }));
        }),
      );
      expect(new Set(refs).size).toBe(5);
      const foreign: string[] = [];
      yield* w.act(
        w.child,
        c.id,
        "send",
        Effect.gen(function* () {
          foreign.push((yield* Effect.exit(Process.demonitor(refs[0]!)))._tag);
          yield* Process.send(w.name, "prior").pipe(Effect.orDie);
        }),
      );
      expect(foreign).toEqual(["Failure"]);
      const collision = child(EntryName.make("down"), EntryId.make(refs[0]!));
      yield* w.post(w.name, collision, "unrelated");
      const next = yield* w.restart(w.child, c);
      yield* w.run("late", Process.demonitor(refs[0]!));
      for (let i = 0; i < draw.repeat + 3; i++) yield* w.wake(w.p.id);
      expect(w.controls("down")).toEqual([
        { _tag: "down", ref: refs[3], process: w.other, reason: { _tag: "noproc" } },
        { _tag: "down", ref: refs[4], process: w.child, reason: { _tag: "noproc" } },
        ...refs.slice(0, 2).map((ref) => ({
          _tag: "down",
          ref,
          process: w.child,
          pid: c.pid,
          reason: { _tag: "defect", class: "Stop" },
        })),
      ]);
      const order = w.inputs.map((x) => x.message);
      expect(order.indexOf("prior")).toBeLessThan(
        order.findIndex((x) => Schema.is(Process.Down)(x) && x.ref === refs[0]),
      );
      expect((yield* w.read(w.inbox)).filter((e) => e.type === "down:" + w.p.id)).toHaveLength(4);
      // This runner has no guard, so its messages name only their own source.
      const told = (yield* w.read(w.inbox)).filter((e) => e.type === "down:" + w.p.id);
      expect(told.filter((e) => "operation" in e.metadata)).toEqual([]);
      const written = w.writes.length;
      yield* w.wake(w.p.id);
      expect(w.writes).toHaveLength(written);
      yield* w.run("again", Process.monitor(w.child));
      const old = w.p;
      if (draw.order) {
        yield* w.act(w.child, next.id, "finish", Process.finish);
        w.faults.after = "down:" + old.id;
        yield* w.wake(old.id);
        w.faults.offline = false;
        w.faults.after = "";
      }
      const restarted = yield* w.restart(w.name, old);
      if (!draw.order) yield* w.act(w.child, next.id, "finish", Process.finish);
      yield* w.wake(restarted.id);
      expect(w.controls("down")).toHaveLength(4);
      yield* w.run("new", Process.monitor(w.child));
      yield* w.wake(old.id);
      expect(w.controls("down")).toHaveLength(5);
      const parent = yield* family(draw);
      const children: ReturnType<typeof started>[] = [];
      yield* parent.run(
        "supervised",
        Effect.gen(function* () {
          const child = started(
            yield* Process.startChild({ name: parent.child, program: parent.bounded }),
          );
          children.push(child);
          yield* Process.monitor({ name: parent.child, pid: child.pid });
        }),
      );
      expect(yield* parent.count(parent.child, "starting")).toMatchObject([
        { restart: parent.restartPolicy },
      ]);
      const childLife = children[0]!;
      yield* parent.act(parent.child, childLife.id, "die", Effect.die(new RangeError("transient")));
      parent.actions.set("die", Effect.void);
      yield* parent.wake(childLife.id);
      yield* parent.wake(parent.p.id);
      expect(parent.controls("down")).toMatchObject([
        { pid: childLife.pid, owed: true, reason: { _tag: "defect", class: "RangeError" } },
      ]);
      const successor = (yield* parent.live).find((x) => x.id === childLife.id)!;
      expect(successor.pid).not.toBe(childLife.pid);
      yield* parent.run("kill", Process.exit(successor.pid, "kill"));
      yield* parent.wake(childLife.id);
      expect(yield* parent.count(parent.child, "started")).toHaveLength(2);
      expect(yield* parent.count(parent.child, "released")).toHaveLength(1);
      const blind = yield* family(draw, { blind: true });
      yield* blind.run("unreadable", Process.monitor(blind.child));
      expect(yield* blind.read("signals/program")).toEqual([]);
      expect(yield* blind.count(blind.name, "exited")).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C5 explicit links and direct signals obey Ledger order and exit trapping",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const direction of [
        "none",
        "out",
        "in",
        "unlinked",
        "race",
        "takeover",
        "normal",
        "shutdown",
        "kill",
      ]) {
        const w = yield* family(draw);
        const c = yield* w.start(w.child);
        const answers: unknown[] = [];
        const fromChild =
          direction === "in" || direction === "race" || (direction === "unlinked" && draw.order);
        if (["shutdown", "kill"].includes(direction)) {
          yield* w.act(
            w.child,
            c.id,
            "signal",
            Process.exit(w.p.pid, direction === "kill" ? "kill" : "shutdown"),
          );
        } else {
          const link = Effect.gen(function* () {
            answers.push(yield* Process.link(w.other));
            answers.push(yield* Process.link(fromChild ? w.child : w.name));
            if (direction !== "none") {
              for (let i = 0; i <= draw.repeat; i++)
                answers.push(yield* Process.link(fromChild ? w.name : w.child));
            }
          });
          if (fromChild) yield* w.act(w.child, c.id, "link", link);
          else yield* w.run("link", link);
          expect(answers[0]).toEqual({ _tag: "noproc" });
          expect(answers[1]).toEqual({ _tag: "linked", pid: fromChild ? c.pid : w.p.pid });
          for (const answer of answers.slice(2))
            expect(answer).toEqual({ _tag: "linked", pid: fromChild ? w.p.pid : c.pid });
          if (direction === "unlinked") {
            if (fromChild) yield* w.run("undo", Process.unlink(c.pid));
            else yield* w.act(w.child, c.id, "undo", Process.unlink(w.p.pid));
          }
          if (direction === "race") {
            w.fault.stream = "processes/" + w.child;
            w.fault.beforeRead = async () => {
              await Effect.runPromise(
                w.act(
                  w.child,
                  c.id,
                  "race",
                  Effect.gen(function* () {
                    yield* Process.unlink(w.p.pid);
                    yield* Process.finish;
                  }),
                ),
              );
            };
          } else if (direction === "takeover") {
            yield* w.writer.append("processes/" + w.child, EntryId.make("move"), {
              type: "taken_over",
              body: { _tag: "taken_over", pid: c.pid },
            });
          } else
            yield* w.act(
              w.child,
              c.id,
              "death",
              direction === "normal" ? Process.finish : Effect.die(new RangeError("bad")),
            );
        }
        const linked = direction === "in" || direction === "out";
        const trapped = draw.trap && (linked || direction === "shutdown" || direction === "normal");
        const killed = direction === "kill";
        const fatal = killed || (!draw.trap && (linked || direction === "shutdown"));
        const reason = linked
          ? { _tag: "defect", class: "RangeError" }
          : { _tag: killed ? "killed" : direction };
        if (trapped) w.faults.after = "exit:" + w.p.pid;
        yield* w.wake(w.p.id);
        w.faults.after = "";
        w.faults.offline = false;
        for (let i = 0; i <= draw.repeat; i++) yield* w.wake(w.p.id);
        expect(w.controls("exit"), direction).toEqual(
          trapped ? [{ _tag: "exit", pid: c.pid, reason }] : [],
        );
        expect(yield* w.count(w.name, "exited"), direction).toMatchObject(
          fatal ? [{ pid: w.p.pid, reason }] : [],
        );
        expect((yield* w.live).some((x) => x.pid === w.p.pid)).toBe(!fatal);
        if (direction === "race") expect(w.fault.beforeRead).toBeUndefined();
      }
    }).pipe(Effect.scoped),
  depth,
);
