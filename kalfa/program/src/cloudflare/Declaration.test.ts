import { expect, it } from "@effect/vitest";
import { Duration, Effect, Layer, Schema } from "effect";

import { draws, success, watch, Watches } from "../Declaration.test-support.ts";
import { Program } from "../index.ts";
import { start } from "./index.ts";
import { nameOf, world } from "./Runner.test-support.ts";

const refused = { _tag: "not_started", reason: { _tag: "error", class: "InvalidProgram" } };
const check = { arbitrary: { runs: 15 } };

it.effect.prop(
  "D5 property: the Cloudflare client rejects extra declared args before encoding",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const entry = makeEntries(draw.name, draw.start, draw.offset, []);
      const { args, malformed, wire, program, zero } = entry;
      const calls: Array<unknown> = [];
      const runner = {
        start: (call: unknown) => {
          calls.push(call);
          return Promise.resolve({ _tag: "already_present" });
        },
      };
      const name = nameOf("counter");
      for (const value of malformed) {
        expect(yield* start(runner, { name, program, args: value })).toEqual(refused);
      }
      for (const supplied of [{}, undefined]) {
        expect(yield* start(runner, { name, program: zero, args: supplied } as never)).toEqual(
          refused,
        );
      }
      expect(calls).toEqual([]);
      expect(yield* start(runner, { name, program, args })).toEqual({ _tag: "already_present" });
      expect(yield* start(runner, { name, program: zero })).toEqual({ _tag: "already_present" });
      expect(calls).toEqual([
        { process: name, program: entry.name, args: wire },
        { process: name, program: entry.zeroName },
      ]);
    }),
  check,
);

it.effect.prop(
  "D5 property: the Cloudflare receiver checks incoming and saved args before setup or replay",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const log: Array<string> = [];
      const entry = makeEntries(draw.name, draw.start, draw.offset, log);
      const { wire, program, zero } = entry;
      const w = yield* world({ programs: [program, zero] });
      const name = nameOf("counter");
      const zeroName = nameOf("bare");
      const place = "place";
      const call = { process: name, program: entry.name, args: wire };
      const bare = { process: zeroName, program: entry.zeroName };
      const providers = Layer.succeed(Watches, {
        contract: watch,
        call: () => Effect.succeed({ count: 0 }),
      });
      // The same shape with an older contract must reach the boot guard and stop before init.
      const wrongContract: Program.Operation = { ...watch, version: "older" };
      const wrong = Layer.succeed(Watches, {
        contract: wrongContract as typeof watch,
        call: () => Effect.succeed({ count: 0 }),
      });
      expect(yield* w.start(place, call).pipe(Effect.provide(wrong))).toEqual(refused);
      expect(log).toEqual([]);
      const extra = { ...wire, unexpected: draw.delta };
      const nested = { ...wire, settings: { ...wire.settings, unexpected: draw.delta } };
      for (const input of [
        { ...call, args: extra },
        { ...call, args: nested },
        { ...bare, args: {} },
      ]) {
        expect(yield* w.start(place, input).pipe(Effect.provide(providers))).toEqual(refused);
      }
      expect(yield* w.rows(place)).toEqual([]);
      expect(yield* w.facts(name)).toEqual([]);
      expect(yield* w.facts(zeroName)).toEqual([]);
      expect(log).toEqual([]);

      const placeState = yield* w.at(place);
      const replayWith = (input: typeof call | typeof bare, value: Schema.Json) =>
        Effect.gen(function* () {
          const started = yield* w.start(place, input).pipe(Effect.provide(providers));
          expect(started._tag).toBe("started");
          const key = "hosted/" + input.process;
          const row = placeState.kv.get(key) as object;
          placeState.kv.set(key, { ...row, args: value });
          yield* w.append(input.process, { _tag: "ping", data: {} }, draw.id);
          yield* w.woken(place, "inbox/" + input.process).pipe(Effect.provide(providers));
          expect(log.splice(0)).toEqual(["init"]);
          expect(yield* w.rows(place)).toEqual([]);
        });
      yield* replayWith(call, nested);
      yield* replayWith(bare, {});
    }).pipe(Effect.scoped),
  check,
);

const makeEntries = (suffix: string, initial: number, millis: number, log: Array<string>) => {
  const name = "declared-" + suffix;
  const zeroName = "bare-" + suffix;
  const options = {
    inputs: { ping: Schema.Struct({}).annotate({ actions: [] }) },
    events: {},
    outputs: {},
    startup: { actions: [] },
  };
  const setup = {
    init: () =>
      Effect.sync(() => {
        log.push("init");
      }),
    inputs: {
      ping: () =>
        Effect.sync(() => {
          log.push("ping");
        }),
    },
  };
  const declaration = Program.make(name, {
    ...options,
    args: { settings: Schema.Struct({ initial: Schema.Int }), age: Schema.DurationFromMillis },
    needs: [{ service: Watches, contract: watch }],
  });
  const noArgs = Program.make(zeroName, { ...options, args: {}, needs: [] });
  const program = success(
    Program.bind({ declaration, implementation: Program.implement(declaration, setup) }),
  );
  const zero = success(
    Program.bind({ declaration: noArgs, implementation: Program.implement(noArgs, setup) }),
  );
  const settings = { initial };
  const args = { settings, age: Duration.millis(millis) };
  return {
    name,
    zeroName,
    args,
    malformed: [
      { ...args, unexpected: initial },
      { ...args, settings: { ...settings, unexpected: initial } },
    ],
    wire: { settings, age: millis },
    program,
    zero,
  };
};
