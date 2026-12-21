import type * as cf from "@cloudflare/workers-types";
import { expect, it } from "@effect/vitest";
import { start as dispatch } from "@kalfa/kernel";
import { EntryId, RemoteLedger, Revision } from "@kalfa/ledger";
import { ParkedWaits, serve } from "@kalfa/ledger/cloudflare";
import { RunnerObject, start } from "@kalfa/program/cloudflare";
import { Stub } from "@kalfa/quality/vitest";
import { Effect, Layer, Option, Stream } from "effect";
import { vi } from "vitest";

import { depth, draws, fixture } from "./Host.test-support.ts";
import { Host } from "./index.ts";
import { remember } from "./programs/Root.ts";
import { provider } from "./Writers.ts";

vi.mock("@kalfa/kernel", { spy: true });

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
        const { runner: ledger, client } = yield* provider([remember], [installed.caller]);
        const calls = yield* serve.pipe(
          Effect.provideService(RemoteLedger, ledger),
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
        const { name, id } = request;
        const child = { name, program: remember };
        const Runner = RunnerObject({
          programs: [child.program],
          ledger: () => ({ namespace: { getByName: () => calls }, name: "workspace" }),
        });
        const runner = new Runner(state(), {});
        expect((yield* start(runner, child))._tag).toBe("started");
        const inputs = [
          { name: "left/" + draw.name, id },
          { name: "right/" + draw.room, id: id + "-second" },
        ];
        const host = yield* Host;
        const local = vi.mocked(dispatch);
        local.mockClear();
        const shown = yield* Effect.forEach(inputs, (input) => host.show(input));
        expect(local.mock.calls.map(([, program]) => Object.is(program, child.program))).toEqual([
          true,
          true,
        ]);
        expect(shown).toEqual(inputs.map((input) => input.name));
        for (const input of inputs) {
          yield* client.append("inbox/" + name, EntryId.make(input.id), {
            type: "message",
            body: input.name,
          });
        }
        yield* Effect.promise(async () => runner.alarm());
        const entries = yield* Stream.runCollect(ledger.read("outputs/" + name, Revision.make(0)));
        for (const [kind, role] of [
          ["processes", "runner"],
          ["outputs", "runner"],
          ["inbox", "client"],
        ] as const) {
          const kept = yield* Stream.runCollect(client.read(kind + "/" + name, Revision.make(0)));
          expect(kept.length).toBeGreaterThan(0);
          for (const row of kept)
            expect(row.metadata).toMatchObject({
              writer: { _tag: role },
              identity: { _tag: "stamped", senders: [installed.caller] },
            });
        }
        expect(entries.map((entry) => entry.body)).toEqual(
          inputs.map((input) => ({ _tag: "shown", answers: [input.id], value: input.name })),
        );
      }).pipe(
        Effect.scoped,
        Effect.provide(Host.layer(installed).pipe(Layer.provideMerge(services))),
      );
    }),
  depth,
);
