import { expect, it } from "@effect/vitest";
import { type Entry, EntryId, RemoteLedger, Revision } from "@kalfa/ledger";
import { type Calls, ParkedWaits, Reader, serve, stub } from "@kalfa/ledger/cloudflare";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Recorder, SecretName, StoreId, Version } from "@kalfa/secrets";
import * as SecretsLedger from "@kalfa/secrets/ledger";
import { tracer } from "@kalfa/telemetry";
import * as Spans from "@kalfa/telemetry/memory";
import {
  ConfigProvider,
  DateTime,
  Effect,
  Layer,
  Random,
  Result,
  Stream,
  type Tracer,
} from "effect";

import * as LedgerWriter from "./LedgerWriter.ts";
import * as Record from "./Record.ts";
import { AskerName } from "./Settings.ts";

const first = { revision: "1".repeat(40), version: "1.2.3-test+one" };
const second = { revision: "2".repeat(40), version: "2.3.4-test+two" };
const decoy = { revision: "3".repeat(40), version: "3.4.5-test+decoy" };
const build = ({ revision, version }: typeof first) => ({
  "vcs.ref.head.revision": revision,
  "service.version": version,
});

const source = (revision: string | undefined, version: string) => {
  let configReads = 0;
  let manifestReads = 0;
  const manifest = {
    get version() {
      manifestReads++;
      return version;
    },
  };
  const provider = ConfigProvider.make((path) =>
    Effect.sync(() => {
      if (path.length !== 1 || path[0] !== "FABRIKALFA_COMMIT") return undefined;
      configReads++;
      return revision === undefined ? undefined : ConfigProvider.makeValue(revision);
    }),
  );
  return {
    start: Effect.suspend(() => LedgerWriter.start(manifest)),
    provider,
    reads: () => [configReads, manifestReads],
    useDecoy: () => {
      ({ revision, version } = decoy);
    },
  };
};

const at = DateTime.makeUnsafe("2026-01-01T00:00:00Z");
const asker = AskerName.make("test-asker");
const decision = Record.Decided.make({
  ask: Record.AskId.make("1".repeat(32)),
  asker,
  at,
  for: {
    subject: "asker:test-asker",
    permission: "grant",
    object: "repository:kamp-us/tea-fabrika",
  },
  result: "allowed",
});
const variable = Record.VariableWriteStarted.make({
  ask: Record.AskId.make("2".repeat(32)),
  asker,
  at,
  repository: "kamp-us/tea-fabrika",
  name: "CI_CONFIG",
  old: { _tag: "Missing" },
  next: Record.hash("a".repeat(64)),
});
const fetched = Recorder.Fetched.make({
  name: SecretName.make("test-key"),
  store: StoreId.make("test"),
  version: Version.make("old"),
});
const writes = Effect.gen(function* () {
  yield* Record.keep(decision, 1);
  yield* Record.keepVariable(variable, Revision.make(0));
  yield* Recorder.Recorder.use((recorder) => recorder.record(fetched)).pipe(
    Effect.provide(SecretsLedger.layer),
    Random.withSeed("2223-fetched-id"),
  );
});
const controls = Effect.gen(function* () {
  const raw = yield* RemoteLedger;
  yield* raw.append("test/controls", EntryId.make("absent"), { type: "Control", body: null });
  yield* raw.append("test/controls", EntryId.make("foreign"), {
    type: "Control",
    body: null,
    metadata: { build: "foreign" },
  });
});

type Wrap = (inner: Layer.Layer<RemoteLedger>) => Layer.Layer<RemoteLedger>;
const schedule = Effect.fnUntraced(function* (
  wrap: Wrap,
  watch: Tracer.Tracer,
  withControls = false,
) {
  const trace = Effect.withTracer(watch);
  const inner = yield* Layer.build(MemoryLedger.layer()).pipe(trace);
  const provider = yield* RemoteLedger.pipe(Effect.provide(inner));
  expect(yield* Stream.runCollect(provider.streams("")), "fresh provider starts empty").toEqual([]);

  // These laws never wait: a parked wait is the Ledger object's, so a wait here dies.
  const parked = Layer.succeed(
    ParkedWaits,
    ParkedWaits.of({ wait: () => Effect.die(new Error("no parked wait here")) }),
  );
  const calls = yield* serve.pipe(
    Effect.provide(Layer.merge(Layer.succeedContext(inner), parked)),
    trace,
  );
  const wire: Array<Parameters<Calls["append"]>[0]> = [];
  yield* Effect.suspend(() => {
    const raw = stub(
      {
        getByName: () => ({
          ...calls,
          append: (call) => {
            wire.push(call);
            return calls.append(call);
          },
        }),
      },
      "fabrikalfa",
    ).pipe(Layer.provide(Reader.layer("fabrikalfa-laws")));
    return Effect.provide(writes, wrap(raw), { local: true }).pipe(
      Effect.andThen(withControls ? Effect.provide(controls, raw, { local: true }) : Effect.void),
    );
  }).pipe(trace);

  const kept = yield* provider.streams("").pipe(
    Stream.flatMap((stream) => provider.read(stream, Revision.make(0))),
    Stream.runCollect,
  );
  return { kept: kept.toSorted((a, b) => a.position - b.position), wire };
}, Effect.scoped);

const appWrites = ["Decided", "VariableWriteStarted", "Fetched"];
const buildSlots = (entries: ReadonlyArray<Entry>) =>
  entries.map(({ type, metadata }) => [type, metadata.build]);
const expectedSlots = (source: typeof first) => appWrites.map((type) => [type, build(source)]);

it.effect(
  "W1 scenario: Init captures both inputs before building and each Init owns its pair",
  () =>
    Effect.gen(function* () {
      const recording = Spans.make();
      const watch = tracer(recording.store);
      for (const [input, builds] of [
        [first, 2],
        [second, 1],
      ] as const) {
        const current = source(input.revision, input.version);
        yield* Effect.gen(function* () {
          const started = yield* current.start.pipe(Effect.withTracer(watch));
          expect(current.reads(), "both inputs captured before building").toEqual([1, 1]);
          current.useDecoy();
          for (let i = 0; i < builds; i++) {
            const { kept } = yield* schedule(started.wrap, watch);
            expect(buildSlots(kept), "all app paths keep this Init's pair").toEqual(
              expectedSlots(input),
            );
          }
          expect(current.reads(), "no source reads during independent builds or writes").toEqual([
            1, 1,
          ]);
        }).pipe(Effect.provideService(ConfigProvider.ConfigProvider, current.provider));
      }
    }),
);

it.effect("W2 scenario: bad revision Config stops Init; the valid commit is the one kept", () =>
  Effect.gen(function* () {
    const recording = Spans.make();
    const watch = tracer(recording.store);
    for (const [kind, revision] of [
      ["missing", undefined],
      ["short", "a".repeat(39)],
      ["long", "a".repeat(41)],
      ["non-hex", "g".repeat(40)],
      ["uppercase", "A".repeat(40)],
    ] as const) {
      const current = source(revision, first.version);
      const result = yield* current.start.pipe(
        Effect.provideService(ConfigProvider.ConfigProvider, current.provider),
        Effect.withTracer(watch),
        Effect.result,
      );
      expect(
        Result.mapError(result, (error) => error._tag),
        kind,
      ).toEqual(Result.fail("ConfigError"));
      expect(current.reads(), `${kind}: version is not read`).toEqual([1, 0]);
    }
    const validRevision = "abcdef0123".repeat(4);
    const valid = source(validRevision, first.version);
    const started = yield* valid.start.pipe(
      Effect.provideService(ConfigProvider.ConfigProvider, valid.provider),
      Effect.withTracer(watch),
    );
    expect(started.commit, "Init returns the decoded commit").toBe(validRevision);
    const { kept } = yield* schedule(started.wrap, watch);
    expect(buildSlots(kept), "returned commit agrees with kept build metadata").toEqual(
      expectedSlots({ revision: started.commit, version: first.version }),
    );
  }),
);

it.effect(
  "W3 scenario: only the writer stamps before the stub; the receiver keeps controls and the stamp adds no span",
  () =>
    Effect.gen(function* () {
      const recording = Spans.make();
      const watch = tracer(recording.store);
      const current = source(first.revision, first.version);
      const started = yield* current.start.pipe(
        Effect.provideService(ConfigProvider.ConfigProvider, current.provider),
        Effect.withTracer(watch),
      );
      const { kept, wire } = yield* schedule(started.wrap, watch, true);
      const expectedMetadata = [
        { build: build(first) },
        { build: build(first) },
        { build: build(first) },
        {},
        { build: "foreign" },
      ];
      expect(
        wire.map(({ metadata }) => JSON.parse(metadata)),
        "metadata crossing the stub",
      ).toEqual(expectedMetadata);
      expect(
        kept.map(({ metadata }) => metadata),
        "metadata kept by the receiver",
      ).toEqual(expectedMetadata);
      const spans = yield* recording.read;
      expect(spans.map(({ name, kind }) => [name, kind])).toEqual(
        [...appWrites, "absent", "foreign"].flatMap(() => [
          ["ledger.append", "internal"],
          ["ledger.append", "client"],
        ]),
      );
    }),
);
