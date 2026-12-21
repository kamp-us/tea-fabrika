import type * as cf from "@cloudflare/workers-types";
import { RemoteLedger, Revision } from "@kalfa/ledger";
import { ParkedWaits, serve } from "@kalfa/ledger/cloudflare";
import { Stub } from "@kalfa/quality/vitest";
import { Effect, Option, Stream } from "effect";
const unexpected = (method: string): never => {
  throw new Error("unexpected platform call " + method);
};
export const state = (name = "hosted") => {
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
    id: Stub.make<cf.DurableObjectId>(unexpected, { name }),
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

export const serveProject = (ledger: RemoteLedger["Service"]) =>
  serve.pipe(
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
