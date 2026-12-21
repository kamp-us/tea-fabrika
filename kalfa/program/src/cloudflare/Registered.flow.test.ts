import { expect, it } from "@effect/vitest";
import { Effect, Option, Schema } from "effect";

import { Process, State, Tool } from "../index.ts";
import { ProcessLedger } from "../ledger.ts";
import { cases, family, object } from "./Registered.family.test-support.ts";
import { check } from "./Runner.test-support.ts";

const progress = State.make("progress", {
  schema: Schema.Array(
    Schema.Struct({
      source: Process.Id,
      position: Schema.Int,
      revision: Schema.Int,
      index: Schema.Int,
    }),
  ),
  defaultValue: () => [],
});

it.effect.prop(
  "C6 each wake resumes saved occurrences and retries only outstanding tokens",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* family(draw);
      yield* w.wake(w.p.id);
      expect(w.deferred).toHaveLength(0);
      yield* w.run("ask", Effect.void);
      const calls = [...w.deferred];
      expect(calls).toHaveLength(draw.repeat);
      for (let i = 0; i < draw.repeat; i++) {
        const before = w.deferred.length;
        yield* w.wake(w.p.id);
        expect(w.deferred.slice(before)).toEqual(calls);
      }
      const success = Schema.encodeSync(Schema.toCodecJson(w.ask.answer));
      const first = success(Tool.succeed(calls[0]!.token, draw.n));
      yield* w.post(w.name, "wrong", {
        ...object(first),
        token: { tool: "ask", id: crypto.randomUUID() },
      });
      for (const { token, n } of calls) {
        const answer = success(Tool.succeed(token, draw.n));
        yield* w.post(w.name, "answer-" + n, answer);
        yield* w.post(w.name, "duplicate-" + n, answer);
        yield* w.wake(w.p.id);
      }
      yield* w.wake(w.p.id);
      const attempts = w.deferred.length;
      yield* w.wake(w.p.id);
      expect(w.deferred).toHaveLength(attempts);
      expect(w.inputs.filter((i) => i.id.startsWith("answer-"))).toHaveLength(draw.repeat);
      expect(w.inputs.some((i) => i.id === "wrong" || i.id.startsWith("duplicate-"))).toBe(false);

      const names = draw.order ? [w.child, w.other] : [w.other, w.child];
      const sources: {
        name: typeof w.name;
        id: typeof w.p.id;
        owner: typeof w.p.id;
        selection: string;
        program: typeof w.source;
        version: string;
      }[] = [];
      yield* w.run(
        "launch",
        Effect.gen(function* () {
          const children = yield* Process.startChildren(
            names.map((name) => ({ name, program: w.source })),
          );
          for (const child of Option.getOrThrow(children))
            sources.push({
              ...child,
              owner: w.p.id,
              program: w.source,
              version: w.version,
              selection: w.alias + "/source",
            });
        }),
      );
      expect(sources).toHaveLength(2);
      const a = sources[0]!;
      const b = sources[1]!;
      const read = ProcessLedger.hostedPublications(w.writer, sources);
      for (const [index, target] of [a, b, a].entries()) {
        yield* w.post(target.name, "tick-" + index, { _tag: "go", data: index === 2 ? 0 : draw.n });
        if (index === 1) w.fault.answer = "tick-1";
        yield* w.wake(target.id);
        if (index === 1) {
          expect(w.faults.offline).toBe(true);
          expect(Option.isNone(yield* read)).toBe(true);
          w.faults.offline = false;
          w.fault.answer = "";
          yield* w.wake(target.id);
        }
      }
      yield* w.start(a.name);
      for (const change of [
        { owner: a.id },
        { id: b.id },
        { selection: w.alias },
        { version: "wrong" },
      ]) {
        expect(
          Option.isNone(
            yield* ProcessLedger.hostedPublications(w.writer, [{ ...a, ...change }, b]),
          ),
        ).toBe(true);
      }
      const events = Option.getOrThrow(yield* read);
      expect(events.map((e) => [e.source, e.index, e.event._tag])).toEqual([
        [a.id, 0, "event"],
        [a.id, 1, "event"],
        [b.id, 0, "event"],
        [b.id, 1, "event"],
        [a.id, 0, "event"],
        [a.id, 1, "event"],
        [a.id, 0, "ended"],
      ]);
      const turns: number[] = [];
      const route = Tool.make("route", {
        parameters: Schema.Int,
        execute: (n) =>
          Effect.sync(() => {
            turns.push(n);
          }),
      });
      const advance = Effect.gen(function* () {
        const saved = yield* progress;
        const occurrences = Option.getOrThrow(yield* Effect.orDie(read));
        const next = occurrences.find(
          (e) =>
            !saved.some(
              (c) =>
                c.source === e.source &&
                c.position === e.position &&
                c.revision === e.revision &&
                c.index === e.index,
            ),
        );
        if (!next) return;
        const { source, position, revision, index } = next;
        yield* progress.set([...saved, { source, position, revision, index }]);
        yield* route(saved.length);
      });
      for (let i = 0; i <= events.length; i++) {
        if (i === 1) w.fault.answer = "advance-1";
        yield* w.run("advance-" + i, advance);
        if (i === 1) {
          expect(w.faults.offline).toBe(true);
          w.faults.offline = false;
          w.fault.answer = "";
        }
        yield* w.wake(w.p.id);
      }
      expect(turns).toEqual(events.map((_, i) => i));
    }).pipe(Effect.scoped),
  check(3),
);
