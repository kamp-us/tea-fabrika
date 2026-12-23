import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { NodeServices } from "@effect/platform-node";
import { ProjectId, HumanId, Sender, Sheet } from "@kalfa/identity";
import { defaults, Ledger, RemoteLedger, EntryId, Revision } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Process, Program, Tool } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Effect, Context, Result, Scope, Layer, Stream, Schema } from "effect";
import { Digest } from "effect/crypto";

import { buildPack, assemble } from "./build-api.ts";
import { lookup } from "./BuiltProof.ts";
import { acquire } from "./Computer.ts";
import { none } from "./Given.test-support.ts";
import { contextOf } from "./Given.ts";
import { installed, Pack } from "./Pack.ts";
import { openStartup } from "./ProjectStart.ts";
import { prepareStartup, StartupHost } from "./startup.ts";
import { ProgramVersion } from "./version.ts";
import { installation } from "./Versions.ts";
import { rules, stamped } from "./Writers.ts";

// A fresh Node process shares Program and the checked loads with the pack.
// All inputs exist before it starts, just as on a read-only installation.
const direct = Program.make("config", {
  args: {},
  startup: { actions: [] },
  inputs: {},
  outputs: {},
  events: {},
  needs: [],
});
const config = {
  declaration: direct,
  implementation: Program.implement(direct, { inputs: {} }),
  version: ProgramVersion.make("b".repeat(64)),
};
const registration = "/packs/fabrika/listener";
const prepare = (pack: Effect.Success<ReturnType<typeof buildPack>>) =>
  prepareStartup({
    changes: [
      {
        _tag: "added",
        parent: "etc",
        entry: { kind: "program", name: "config", id: config.version },
      },
    ],
    packs: [pack],
    restart: ProcessLedger.restartAfter([0]),
    direct: [
      { room: "etc", path: "/etc/config", version: config.version, load: Effect.succeed(config) },
    ],
  });
type Answer = { read: Schema.Json; answer: Schema.Json; hash: string };
type Listener = Parameters<typeof Pack.matches>[1] & {
  readonly Listening: Schema.Top;
  readonly Reader: { readonly key: string };
  readonly fromAsker: Program.Operation;
  readonly read: Program.Operation & {
    readonly input: Schema.Codec<{
      read: Schema.Json;
      token: Tool.Token<"listener.read", Answer, unknown>;
    }>;
  };
  readonly reading: {
    readonly answer: Schema.Codec<Tool.Answer<"listener.read", Answer, unknown>>;
  };
};
const build = Effect.fnUntraced(function* (version: string) {
  const dir = pathToFileURL(join(process.argv[2]!, version, "fabrika") + "/");

  const module: Listener = yield* Effect.promise(
    () => import(new URL("listener.fab.ts", dir).href),
  );
  const prior = ProgramVersion.make("a".repeat(64));
  const pack =
    version === "prior"
      ? yield* assemble("fabrika", [
          {
            path: "listener.fab.ts",
            version: prior,
            load: Effect.succeed({ ...module, version: prior }),
          },
        ])
      : yield* buildPack(dir, "es2022");
  const pair = yield* [...installed(pack)!.values()][0]!.get("listener")!.load!;
  assert.ok(Pack.matches(pair, module));
  const loaded = yield* prepare(pack);
  const entry = loaded.entries.get(registration)!;
  assert.ok(entry);
  assert.equal(entry.declaration, module.declaration);
  assert.equal(entry.version, pair.version);
  return { loaded, pack, pair, module, entry };
});

const test = Effect.gen(function* () {
  const a = yield* build("prior");
  const variant = process.argv[3]!;
  const duplicate = variant === "duplicate";
  const b = yield* build(variant);
  const selected = duplicate ? a : b;
  assert.notEqual(a.entry.version, b.entry.version);
  assert.ok(a.module.Listening !== b.module.Listening);
  assert.ok(!Pack.matches(b.pair, a.module));
  const proof = lookup(b.entry.program, registration, b.entry.version);

  assert.equal(proof?.("hidden"), undefined);
  assert.equal(lookup(b.entry.program, registration, a.entry.version), undefined);
  assert.equal(lookup(b.entry.program, "/etc/listener", b.entry.version), undefined);
  assert.equal(lookup({ ...b.entry.program }, registration, b.entry.version), undefined);
  const opaque = yield* prepare(
    yield* assemble("fabrika", [
      {
        path: "listener.fab.ts",
        version: b.entry.version,
        load: Effect.succeed({ ...b.module, version: b.entry.version }),
      },
    ]),
  );
  assert.equal(
    lookup(opaque.entries.get(registration)!.program, registration, b.entry.version),
    undefined,
  );
  const warm = (yield* prepare(b.pack)).entries.get(registration)!;

  const root = Process.Id.make(crypto.randomUUID());
  const computer = {
    _tag: "project" as const,
    project: ProjectId.make("probe"),
    place: Process.Place.make("probe"),
  };
  const versions = new Map([...a.loaded.versions, ...b.loaded.versions]);
  const programs = [...versions.keys()];
  const admission = rules(programs, undefined, installation(programs, versions).resolve);
  const attempts: unknown[] = [];
  const open = Effect.fnUntraced(function* (
    current: typeof a.loaded,
    replacements: (typeof b.entry)[],
  ) {
    const db = yield* acquire(join(process.argv[2]!, "listener.db"));
    const ledger = Context.get(
      yield* Layer.build(
        Sqlite.layer(Sqlite.fromNodeSqlite(db), defaults, admission.list).pipe(
          Layer.provide(admission.layer),
        ),
      ),
      Ledger,
    );
    const read = (stream: string) => Stream.runCollect(ledger.read(stream, Revision.make(0)));
    const caller = Sender.cases.command.make({
      actsFor: HumanId.make("member"),
      key: (yield* Sheet.make(Sheet.Label.make("command"))).key,
    });
    const { runner } = yield* stamped(Context.make(Ledger, ledger), [caller]);
    const send = (local: string, body: Schema.Json) =>
      runner.append("inbox/changes", EntryId.make(local), { type: "message", body });
    const wait = Effect.fnUntraced(function* (until: () => Effect.Effect<boolean, unknown>) {
      for (let i = 0; i < 300; i++) {
        if (yield* until()) return;
        yield* Effect.sleep(5);
      }
      return yield* Effect.die("condition not observed");
    });
    const p = yield* openStartup({ registration: "/bin/runner", version: "c".repeat(64) }).pipe(
      Effect.provideService(StartupHost, {
        root,
        computer,
        ledger,
        installation: current,
        replacements,
        contracts: new Map([[a.module.Reader.key, a.module.read]]),
        // The installed build's own contract: a host names the members it has by it.
        optional: new Map([
          [a.module.Reader.key, { fromAsker: (current === a.loaded ? a : b).module.fromAsker }],
        ]),
        registry: Effect.fnUntraced(function* ({
          runner,
          programs,
          versions,
          installation,
          checked,
        }: Parameters<StartupHost["Service"]["registry"]>[0]) {
          const provided = yield* Layer.build(
            Layer.merge(JournalLedger.layer(), SupervisorLedger.layer).pipe(
              Layer.provide(Layer.succeed(RemoteLedger, runner)),
            ),
          );
          const all = Context.add(provided, Scope.Scope, yield* Effect.scope);
          return yield* ProcessLedger.recoverOn(runner, {
            programs,
            versions,
            installation: { ...installation, contextOf: contextOf(none, Context.empty(), checked) },
            root,
            place: computer.place,
          }).pipe(Effect.provideContext(all));
        }),
        available: () => true,
        authorize: () => true,
        grants: (_, project, path, actions) =>
          project === computer.project &&
          (path === "root" ? actions.join() === "start" : actions.length === 0),
        supply: (choice, contract) => ({
          contract,
          call: (value) =>
            Effect.sync(() => {
              attempts.push(value);
            }),
          // A stand-in: the one asker here cancels its own watch. Each build asks with a contract of its own.
          fromAsker: {
            contract: (choice.version === b.entry.version ? b : a).module.fromAsker,
            call: () => Effect.succeed(true),
          },
        }),
      }),
    );
    return { p, send, wait, read, ledger };
  });
  const name = Process.Name.make("changes");
  const id = yield* Effect.scoped(
    Effect.gen(function* () {
      const { p, send, read, wait } = yield* open(a.loaded, [b.entry]);
      const report = yield* p.deploy({
        request: EntryId.make("boot"),
        deploy: "listener",
        source:
          "from /packs/fabrika use listener\nfrom . use config\nsummon config as codehost\nsummon listener --repo sample/repo --min-watch-interval 10sec --catch-up-every 5min as changes",
      });
      const actual = report.find((r) => r.name === name)?.actual;
      assert.ok(actual);
      const id = actual.id;
      const journal = "journal/" + name + "#" + id;
      yield* send("watch", {
        _tag: "watch",
        data: { subject: { _tag: "changeRequest", repository: "sample/repo", number: 42 } },
      });
      yield* wait(() => Effect.succeed(attempts.length === 1));
      const first = Schema.decodeUnknownSync(a.module.read.input)(attempts[0]);
      const answer = { title: "kept" };
      const hash = createHash("sha256").update(JSON.stringify(answer)).digest("hex");
      yield* send("received", {
        _tag: "@read",
        data: Schema.encodeSync(Schema.toCodecJson(a.module.reading.answer))(
          Tool.succeed(first.token, { read: first.read, answer, hash }),
        ),
      });
      const saved = Schema.is(
        Schema.Struct({
          record: Schema.Struct({
            state: Schema.Struct({
              states: Schema.Struct({
                listening: Schema.Struct({
                  watches: Schema.Struct({
                    watch: Schema.Struct({
                      seen: Schema.Struct({
                        _tag: Schema.Literal("seen"),
                        answer: Schema.Struct({ title: Schema.Literal("kept") }),
                      }),
                    }),
                  }),
                  catchUp: Schema.Struct({ _tag: Schema.Literal("armed") }),
                }),
              }),
            }),
          }),
        }),
      );
      yield* wait(() => Effect.map(read(journal), (rows) => rows.some((row) => saved(row.body))));

      const emitted = yield* read("outputs/" + name);
      const before = yield* read(journal);
      assert.ok(before.some((row) => saved(row.body)));
      const change = { name, id, registration, from: a.entry.version };
      const result = yield* p.changeService({
        ...change,
        to: b.entry.version,
        request: EntryId.make(variant),
      });
      if (duplicate) {
        assert.equal(result._tag, "refused");
        assert.equal(proof, undefined);
        assert.equal((yield* read(journal)).length, before.length);
      } else {
        assert.equal(result._tag, "selected");
        assert.ok(proof?.("listening") === b.module.Listening);
        assert.ok(
          lookup(warm.program, registration, b.entry.version)?.("listening") === b.module.Listening,
        );
      }
      assert.deepEqual((yield* read(journal)).slice(0, before.length), before);
      assert.deepEqual(yield* read("outputs/" + name), emitted);
      return id;
    }),
  );
  if (!duplicate)
    yield* Effect.scoped(
      Effect.gen(function* () {
        const { p } = yield* open(a.loaded, []);
        const status = yield* p.availability();
        assert.equal(status._tag, "waiting");
        assert.deepEqual(status.missing, [
          { id, version: b.entry.version, process: name, registration, path: [] },
        ]);
      }),
    );
  const { ledger, send, read, wait } = yield* open(selected.loaded, []);
  const history = yield* ledger.transaction((tx) =>
    Result.getOrThrow(ProcessLedger.registration(tx, name, id)),
  );
  assert.equal(history.holder?.id, id);
  assert.equal(history.holder?.version, selected.entry.version);
  assert.equal(history.life.fate._tag, "live");
  const journal = "journal/" + name + "#" + id;
  yield* send("cancel", { _tag: "cancel", data: { watch: "watch" } });
  const cancellation = Schema.is(
    Schema.Struct({
      record: Schema.Struct({
        msg: Schema.Struct({
          _tag: Schema.Literal("step_ok"),
          value: Schema.Struct({
            events: Schema.Tuple([
              Schema.Struct({
                name: Schema.Literal("canceled"),
                data: Schema.Struct({ watch: Schema.Literal("watch") }),
              }),
            ]),
          }),
        }),
      }),
    }),
  );
  yield* wait(() =>
    Effect.map(read(journal), (rows) => rows.some((row) => cancellation(row.body))),
  );
  const entries = yield* read(journal);
  const canceled = entries.filter((row) => cancellation(row.body));
  assert.equal(canceled.length, 1);
  assert.equal(
    Schema.decodeUnknownSync(Schema.Struct({ build: Schema.Struct({ version: ProgramVersion }) }))(
      canceled[0]!.metadata,
    ).build.version,
    selected.entry.version,
  );
  assert.equal(attempts.length, 1);
});
await Effect.runPromise(
  test.pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto))),
);
