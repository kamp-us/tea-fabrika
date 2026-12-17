import { expect, it } from "@effect/vitest";
import {
  type Entry,
  EntryId,
  Ledger,
  LedgerMiddleware,
  type NewEntry,
  Revision,
} from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Effect, Layer, Option, Result, Stream } from "effect";

import { tracer } from "./index.ts";
import { BuildStamp, buildLayer } from "./Ledger.ts";
import { make } from "./MemoryStore.ts";

const revision = "1111111111111111111111111111111111111111";
const version = "1.2.3-test+local";
const expectedBuild = { "vcs.ref.head.revision": revision, "service.version": version };
const stream = "telemetry/build";
const callerSpan = "test.build-writer";
const view = ({ id, type, body, metadata }: Entry) => ({ id, type, body, metadata });

const moves = ["plain", "plain-with-slots", "step", "step-with-slots"].map((label, at) => {
  const id = EntryId.make(label);
  const type = at < 2 ? "Plain" : "InStep";
  const other = at % 2 === 0 ? undefined : { caller: label };
  const entry: NewEntry = {
    type,
    body: { at },
    ...(other && { metadata: { build: "caller-build", ...other } }),
  };
  const expected = { id, type, body: { at }, metadata: { ...other, build: expectedBuild } };
  return { id, entry, expected };
});

const schedule = Effect.gen(function* () {
  const recording = make();
  const trace = Effect.withTracer(tracer(recording.store));
  let revisions = 0;
  let versions = 0;
  const stamp = yield* Effect.sync(() =>
    buildLayer({
      get revision() {
        return ++revisions === 1 ? revision : "decoy-revision";
      },
      get version() {
        return ++versions === 1 ? version : "decoy-version";
      },
    }),
  ).pipe(trace);
  const beforeBuild = [revisions, versions];
  const raw = yield* Layer.build(MemoryLedger.layer()).pipe(trace);
  const provider = yield* Ledger.pipe(Effect.provide(raw));
  const read = Stream.runCollect(provider.read(stream, Revision.make(0)));
  expect(yield* read).toEqual([]);

  const step = yield* Effect.suspend(() =>
    Effect.gen(function* () {
      const ledger = yield* Ledger;
      for (const { id, entry } of moves.slice(0, 2)) {
        yield* ledger.append(stream, id, entry);
      }
      const inStep = moves.slice(2);
      return yield* ledger.transaction((tx) => {
        const appended = inStep.map(({ id, entry }) =>
          Result.isSuccess(tx.append(stream, id, entry)),
        );
        const pending = inStep.map(({ id }) => Option.map(tx.get(stream, id), view));
        return { answer: "kept", appended, pending };
      });
    }).pipe(
      Effect.withSpan(callerSpan),
      Effect.provide(
        LedgerMiddleware.wrap(BuildStamp).pipe(
          Layer.provide([stamp, Layer.succeed(Ledger, provider)]),
        ),
        {
          local: true,
        },
      ),
    ),
  ).pipe(trace);

  return {
    beforeBuild,
    afterWrites: [revisions, versions],
    step,
    kept: (yield* read).map(view),
    spans: yield* recording.read,
  };
}).pipe(Effect.scoped);

it.effect(
  "L1 scenario: the captured build fills only its slot on plain and synchronous transaction appends",
  () =>
    Effect.gen(function* () {
      const { beforeBuild, afterWrites, step, kept } = yield* schedule;
      expect(beforeBuild, "one read of each field before building").toEqual([1, 1]);
      expect(afterWrites, "no more reads while building or stamping").toEqual([1, 1]);
      expect(step, "the plain step sees both successful appends and stamped entries").toEqual({
        answer: "kept",
        appended: [true, true],
        pending: moves.slice(2).map(({ expected }) => Option.some(expected)),
      });
      expect(kept, "committed entries preserve the type, body and other metadata").toEqual(
        moves.map(({ expected }) => expected),
      );
    }),
);

it.effect(
  "L2 scenario: capture, layer construction and stamping add no span or build data to spans",
  () =>
    Effect.gen(function* () {
      const { kept, spans } = yield* schedule;
      expect(kept[0]?.metadata.build, "the recording window exercised the stamp").toEqual(
        expectedBuild,
      );
      expect(
        spans.map(({ name }) => name),
        "complete finished span sequence",
      ).toEqual(["ledger.append", "ledger.append", "ledger.transaction", callerSpan]);
      expect(spans.slice(0, -1).map(({ parent }) => parent?.spanId)).toEqual(
        Array.from({ length: 3 }, () => spans.at(-1)?.spanId),
      );
      const payload = JSON.stringify(spans, (_key, value: unknown) =>
        typeof value === "bigint" ? value.toString() : value,
      );
      for (const word of [...Object.keys(expectedBuild), ...Object.values(expectedBuild)]) {
        expect(payload).not.toContain(word);
      }
    }),
);
