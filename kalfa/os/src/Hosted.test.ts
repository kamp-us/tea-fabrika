import type * as cf from "@cloudflare/workers-types";
import { expect, it } from "@effect/vitest";
import { EntryId, RemoteLedger, Revision } from "@kalfa/ledger";
import { ParkedWaits, serve } from "@kalfa/ledger/cloudflare";
import { RunnerObject, start } from "@kalfa/program/cloudflare";
import { Stub } from "@kalfa/quality/vitest";
import { Effect, Layer, Option, Stream } from "effect";

import { depth, draws, fixture } from "./Host.test-support.ts";
import { Host } from "./index.ts";
import { remember } from "./programs/Root.ts";

const unexpected = (method: string): never => {
  throw new Error("unexpected platform call " + method);
};
const state = () => {
  const rows = new Map<string, string>();
  let alarm: number | null = null;
  const kv: cf.SyncKvStorage = {
    get(key) {
      const value = rows.get(key);
      return value === undefined ? undefined : JSON.parse(value);
    },
    list({ prefix = "" } = {}) {
      return [...rows]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, value]) => [key, JSON.parse(value)] as const);
    },
    put(key, value) {
      rows.set(key, JSON.stringify(value));
    },
    delete(key) {
      return rows.delete(key);
    },
  };
  return Stub.make<cf.DurableObjectState>(unexpected, {
    id: Stub.make<cf.DurableObjectId>(unexpected, { name: "hosted" }),
    storage: Stub.make<cf.DurableObjectStorage>(unexpected, {
      kv,
      getAlarm: async () => alarm,
      setAlarm: async (at) => {
        alarm = Number(at);
      },
      deleteAlarm: async () => {
        alarm = null;
      },
    }),
  });
};

it.effect.prop(
  "O5 the same child shows both inputs in order on OS and the hosted runner",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { installed, request, services } = yield* fixture(draw);
      yield* Effect.gen(function* () {
        const ledger = yield* RemoteLedger;
        const calls = yield* serve.pipe(
          Effect.provideService(ParkedWaits, {
            wait: (_reader, stream, after) =>
              Effect.gen(function* () {
                const last = yield* ledger
                  .read(stream, Revision.make(0))
                  .pipe(Stream.runLast, Effect.catchTag("EmptyTypes", Effect.die));
                return Option.isSome(last) && last.value.revision > after
                  ? ({ _tag: "Ready", revision: last.value.revision } as const)
                  : ({ _tag: "Parked" } as const);
              }),
          }),
        );
        const Runner = RunnerObject({
          programs: [remember],
          ledger: () => ({ namespace: { getByName: () => calls }, name: "workspace" }),
        });
        const runner = new Runner(state(), {});
        const { name, id } = request;
        expect((yield* start(runner, { name, program: remember }))._tag).toBe("started");
        const inputs = [
          { name: "left/" + draw.name, id },
          { name: "right/" + draw.room, id: id + "-second" },
        ];
        const host = yield* Host;
        const shown = yield* Effect.forEach(inputs, (input) => host.show(input));
        expect(shown).toEqual(inputs.map((input) => input.name));
        for (const input of inputs) {
          yield* ledger.append("inbox/" + name, EntryId.make(input.id), {
            type: "message",
            body: input.name,
          });
        }
        yield* Effect.promise(async () => runner.alarm());
        const entries = yield* Stream.runCollect(ledger.read("outputs/" + name, Revision.make(0)));
        expect(entries.map((entry) => entry.body)).toEqual(
          inputs.map((input) => ({ _tag: "shown", answers: [input.id], value: input.name })),
        );
      }).pipe(Effect.provide(Host.layer(installed).pipe(Layer.provideMerge(services))));
    }),
  depth,
);
