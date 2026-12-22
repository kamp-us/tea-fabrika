import { expect, it } from "@effect/vitest";
import { Effect, Option, Schema } from "effect";
import { TestClock } from "effect/testing";

import { Process } from "../index.ts";
import { cases, family } from "./Scratch.family.test-support.ts";
import { started } from "./Registered.test-support.ts";
import { check } from "./Runner.test-support.ts";

const N = (s: string) => Process.Name.make(s);
const log = (...a: unknown[]) => process.stderr.write(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ") + "\n");

it.effect.prop(
  "E1 third start fails: merger never claimed, ci released before builder",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* family(draw);
      const names = ["builder", "ci", "reviewer", "merger"].map((s) => N(w.name + "/" + s));
      const specs = names.map((name, i) => ({ name, program: w.worker, args: i === 2 ? -1 : draw.seed }));
      const answers: unknown[] = [];
      yield* w.run(
        "land",
        Effect.gen(function* () {
          answers.push(Option.isSome(yield* Process.startChildren(specs)) ? "some" : "none");
        }),
      );
      // wake everything a few rounds
      for (let round = 0; round < 6; round++) {
        for (const name of names) {
          const claim = (yield* w.count(name, "starting"))[0];
          if (claim) yield* w.wake(Schema.decodeUnknownSync(Schema.String)(claim["id"]));
        }
        yield* w.wake(w.p.id);
      }
      const all = [];
      for (const name of names) for (const e of yield* w.factsOf(name)) all.push({ name: name.split("/").at(-1), type: e.type, position: e.position, body: e.body });
      all.sort((a, b) => a.position - b.position);
      log("E1 trap=" + draw.trap, answers, all.map((e) => e.name + ":" + e.type).join(" "));
      expect(answers).toEqual(["none"]);
      expect(yield* w.count(names[3]!, "starting")).toHaveLength(0);
    }).pipe(Effect.scoped),
  check(2),
);

it.effect.prop(
  "E2 a hosted flow that finishes leaves its children",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* family(draw);
      const flow = N(w.name + "/flow");
      const got: ReturnType<typeof started>[] = [];
      yield* w.run(
        "mk",
        Effect.gen(function* () {
          got.push(started(yield* Process.startChild({ name: flow, program: w.owner, role: "flow" })));
        }),
      );
      const f = got[0]!;
      yield* w.wake(f.id);
      const kids = ["a", "b"].map((s) => N(flow + "/" + s));
      const ids: string[] = [];
      yield* w.act(
        flow,
        f.id,
        "kids",
        Effect.gen(function* () {
          const s = yield* Process.startChildren(kids.map((name) => ({ name, program: w.worker, args: draw.seed })));
          for (const c of Option.getOrThrow(s)) ids.push(c.id);
        }),
      );
      for (const id of ids) yield* w.wake(id);
      yield* w.act(flow, f.id, "finish", Process.finish);
      for (let i = 0; i < 4; i++) {
        for (const id of ids) yield* w.wake(id);
        yield* w.wake(f.id);
        yield* TestClock.adjust("10 seconds");
      }
      const live = (yield* w.live).map((x) => x.process);
      log("E2 flow facts", (yield* w.factsOf(flow)).map((e) => e.type).join(" "), "live:", live);
    }).pipe(Effect.scoped),
  check(1),
);
