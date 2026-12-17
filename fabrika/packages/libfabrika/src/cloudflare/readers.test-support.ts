// P12, fabrika/. The pieces readers.laws.test.ts and readers.origins.laws.test.ts share: the fixture
// config, the in-memory platform world, and T753 L3, which runs by corruption kind in the two files so
// Vitest spreads them over workers. Moved out of readers.laws.test.ts (ticket 3368).
import { DatabaseSync } from "node:sqlite";

import {
  DurableObjectState as ObjectState,
  fromDurableObjectState,
} from "@alchemy.run/cloudflare/Workers/DurableObjectState";
import { WorkerEnvironment } from "@alchemy.run/cloudflare/Workers/WorkerRuntime";
import { Stub } from "@kampus/vitest";
import { Cause, Effect, Exit, Layer, Match } from "effect";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Signature from "effect/crypto/Signature";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Formatter from "effect/Formatter";
import * as fc from "fast-check";
import { expect } from "vitest";

import { nodeSql } from "../ledger/NodeSqlite.ts";
import * as StartsTest from "../settings/StartsTest.ts";
import { Chain } from "../telemetry/Trace.ts";
import { Attached } from "../transport/Wire.ts";
import type { ProjectBinding, RecordBinding } from "./bindings.ts";
import { ConnectionService, connectionRuntime } from "./connection.ts";
import { fetch } from "./fetch.ts";
import { recordPartImplementation } from "./record.ts";
import {
  ProcessService,
  ProjectService,
  processRuntime,
  projectRuntime,
  type Env,
} from "./runtime.ts";

export const config = await Effect.runPromise(
  StartsTest.fixture({
    name: "parse-test",
    person: "person-test",
    founder: "public-test",
    window: null,
    port: 18787,
    build: "test",
  }),
);

/** A fresh Ed25519 public key in JWK's `x` form (base64url), from Effect's Signature on WebCrypto. */
const freshPublicKey = Signature.Signature.use((signature) =>
  signature.generateKeyPair(Signature.ed25519),
).pipe(
  Effect.flatMap(({ publicKey }) => Signature.toBytes(publicKey)),
  Effect.map(Base64Url.encode),
  Effect.provide(Signature.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto))),
);

/** A platform member any call to which fails the law: the world gives only what the readers use. */
export const unexpected = (member: string): never => {
  throw new Error(`the world gives no platform member ${member}`);
};

/** The one member Alchemy's `fromDurableObjectState` reads as it wraps an object, which these objects lack:
 *  `container` answers nothing, and any other member the world did not give fails the law. */
const absent = (member: string) => (member === "container" ? undefined : unexpected(member));

/** A platform member built from plain parts, as workerd's type promises it. */
// SAFETY: each caller hands `fake` the one part the readers use, and the readers use nothing else of it.
const fake = <A>(value: object): A => value as A;

/** A saved value a law has damaged on purpose: workerd's type promises better, so the readers check it. */
// SAFETY: the damage is the law's point. Every reader decodes the value before it uses it.
const saved = <A>(value: unknown): A => value as A;

/** The world's bindings with another `INSTANCE` text, the one binding a law changes. */
const withInstance = (env: Env, instance: string) =>
  Stub.make<Env>(unexpected, {
    INSTANCE: instance,
    PROJECT: env.PROJECT,
    RECORD: env.RECORD,
    MEASUREMENTS: env.MEASUREMENTS,
  });

// M4 (mock sweep slice 1). Every platform object here is a `Stub.make` fake, so a call the world does
// not give fails the law. Plants, each run once: the fake socket's `send` drops its frame (the ready
// law is red: no `bad_row` reply in `sent`); `gatewayLogic` calls `ctx.storage.list()` (`unexpected`
// throws, and the laws that build a connection are red).
/** In-memory platform handles over one SQLite database. The Project stub's `settingsStart` answers
 *  as `settingsStart` says, the good start by default, its `route` answers what `answer` last set, and
 *  the object state's `storage.get` answers `read` says. `sent` holds each frame the socket was sent. */
export const world = (
  settingsStart: (wire: StartsTest.Input) => Promise<unknown> = async () =>
    StartsTest.reply(config),
  read?: (key: string) => Promise<unknown>,
) => {
  const db = new DatabaseSync(":memory:"),
    sql = nodeSql(db);

  let attached: unknown = Attached.cases.online.make({
    client: "client",
    identity: { key: "public", person: "person", as: "agent" },
    version: 1,
    waits: [],
    watching: false,
    busy: false,
  });

  let tags: unknown = ["session", "tab", "key"],
    name: unknown = "gateway",
    answered: unknown = { _tag: "parked", stream: "stream", after: 0 };

  const sent: Array<string> = [];

  const socket = Stub.make<WebSocket>(unexpected, {
    deserializeAttachment: () => attached,
    serializeAttachment: (value: unknown) => {
      attached = value;
    },
    send: (text) => {
      sent.push(String(text));
    },
    close: () => {},
  });

  const ctx = Stub.make<DurableObjectState>(absent, {
    id: Stub.make<DurableObjectId>(unexpected, {
      get name() {
        return saved<string>(name);
      },
    }),
    storage: Stub.make<DurableObjectStorage>(unexpected, {
      // Alchemy's `fromDurableObjectStorage` hands `kv` on as it wraps the storage, and these objects keep nothing in it.
      kv: Stub.make<SyncKvStorage>(unexpected),
      sql: Stub.make<SqlStorage>(unexpected, {
        // workerd answers a cursor, which the readers take with `Array.from`, as they take these rows.
        exec: fake<SqlStorage["exec"]>(sql.exec),
        get databaseSize() {
          return sql.size();
        },
      }),
      transactionSync: sql.transaction,
      ...(read === undefined ? {} : { get: fake<DurableObjectStorage["get"]>(read) }),
    }),
    getWebSockets: () => [socket],
    getTags: () => saved<Array<string>>(tags),
    getWebSocketAutoResponseTimestamp: () => null,
    acceptWebSocket: () => {},
    setWebSocketAutoResponse: () => {},
  });

  const project = Stub.make<DurableObjectStub<ProjectBinding>>(unexpected, {
    settingsStart: fake<DurableObjectStub<ProjectBinding>["settingsStart"]>(settingsStart),
    route: fake<DurableObjectStub<ProjectBinding>["route"]>(async () => answered),
    leave: fake<DurableObjectStub<ProjectBinding>["leave"]>(async () => {}),
    disconnect: fake<DurableObjectStub<ProjectBinding>["disconnect"]>(async () => {}),
    clientConnect: fake<DurableObjectStub<ProjectBinding>["clientConnect"]>(async () => "client"),
    challenge: fake<DurableObjectStub<ProjectBinding>["challenge"]>(async () => "nonce"),
  });

  const env = Stub.make<Env>(unexpected, {
    INSTANCE: JSON.stringify(config),
    PROJECT: Stub.make<Env["PROJECT"]>(unexpected, { getByName: () => project }),
    RECORD: Stub.make<Env["RECORD"]>(unexpected, {
      getByName: () =>
        Stub.make<DurableObjectStub<RecordBinding>>(unexpected, {
          write: fake<DurableObjectStub<RecordBinding>["write"]>(async () => ({ _tag: "written" })),
        }),
    }),
    MEASUREMENTS: Stub.make<R2Bucket>(unexpected),
  });

  return {
    ctx,
    env,
    socket,
    sent,
    db,
    /** What the Project's `route` answers from now on. */
    answer: (value: unknown) => {
      answered = value;
    },
    attached: (value: unknown) => {
      attached = value;
    },
    tags: (value: unknown) => {
      tags = value;
    },
    name: (value: unknown) => {
      name = value;
    },
  };
};

const entryPaths = ["Project", "Process", "Connection", "HTTP", "RecordPart"] as const;

/** Every kind of damage T753 L3 does to a start's settings: the snapshot itself, and each origin StartsTest knows. */
const kinds = ["snapshot", ...StartsTest.originKinds] as const;

/** The kinds `readers.laws.test.ts` runs. `readers.origins.laws.test.ts` runs every other kind, so a kind added to
 *  `StartsTest.originKinds` runs there by itself, and one dropped from it no longer compiles here. */
const inReaders = ["snapshot", "flag"] as const satisfies ReadonlyArray<(typeof kinds)[number]>;

/** Registers T753 L3 over every entry path for one file's share of `kinds`: one law per kind and path, its title,
 *  recipe, choices and seed fixed here. The two shares split `kinds`, so each kind runs in exactly one file. */
export const corruptions = (file: "readers" | "origins"): void => {
  for (const corruption of kinds.filter(
    (kind) => inReaders.some((k) => k === kind) === (file === "readers"),
  )) {
    for (const path of entryPaths) {
      StartsTest.law(
        `T753 L3 ${path} rejects corrupt ${corruption} before consumer construction`,
        fc.tuple(
          StartsTest.recipe,
          fc.array(fc.nat(), { minLength: 8, maxLength: 25 }),
          corruption === "snapshot" ? fc.constant(undefined) : StartsTest.originFault(corruption),
        ),
        ([recipe, choices, origin]) =>
          Effect.gen(function* () {
            let deployment = yield* StartsTest.input(recipe);

            for (const [index, choice] of choices.entries()) {
              // A reopen keeps immutable input; a deployment chooses a fresh start and snapshot.
              const moves = ["deliver", "reopen", "deploy"];
              const move = moves[choice % moves.length];

              if (move === "deploy") {
                deployment = yield* StartsTest.input({
                  ...recipe,
                  start: `${recipe.start}-${index}`,
                  port: 1 + (choice % 65535),
                });
                continue;
              }

              let consumers = 0;
              let settingsCalls = 0;

              const w = yield* Effect.acquireRelease(
                Effect.sync(() =>
                  world(async (wire) => {
                    settingsCalls++;

                    return StartsTest.reply(wire);
                  }),
                ),
                (value) => Effect.sync(() => value.db.close()),
              );

              const bad =
                origin === undefined
                  ? StartsTest.corrupt(deployment, Math.floor(choice / moves.length))
                  : StartsTest.changeOrigin(deployment, origin);

              const sql = w.ctx.storage.sql;

              const ctx = Stub.make<DurableObjectState>(absent, {
                id: Stub.make<DurableObjectId>(unexpected, {
                  name: Match.value(path).pipe(
                    Match.when("Process", () => Formatter.formatJson(["settings-law", "worker"])),
                    Match.when("RecordPart", () =>
                      Formatter.formatJson(["settings-law", "spans/0"]),
                    ),
                    Match.orElse(() => "settings-law"),
                  ),
                }),
                getWebSockets: () => {
                  consumers++;

                  return [];
                },
                getTags: w.ctx.getTags,
                getWebSocketAutoResponseTimestamp: w.ctx.getWebSocketAutoResponseTimestamp,
                acceptWebSocket: w.ctx.acceptWebSocket,
                setWebSocketAutoResponse: w.ctx.setWebSocketAutoResponse,
                // The storage, with each read a consumer could make counted: `get`, and `sql.exec`.
                storage: Stub.make<DurableObjectStorage>(unexpected, {
                  // Alchemy's `fromDurableObjectStorage` hands `kv` on as it wraps the storage, and these objects keep nothing in it.
                  kv: Stub.make<SyncKvStorage>(unexpected),
                  get: fake<DurableObjectStorage["get"]>((...args: ReadonlyArray<unknown>) => {
                    consumers++;

                    return Reflect.apply(w.ctx.storage.get, w.ctx.storage, args);
                  }),
                  transactionSync: w.ctx.storage.transactionSync,
                  sql: Stub.make<SqlStorage>(unexpected, {
                    exec: fake<SqlStorage["exec"]>((...args: ReadonlyArray<unknown>) => {
                      consumers++;

                      return Reflect.apply(sql.exec, sql, args);
                    }),
                    get databaseSize() {
                      return sql.databaseSize;
                    },
                  }),
                }),
              });

              // The world's Project stub counts each `settingsStart` and answers the start it is given.
              const env = withInstance(w.env, Formatter.formatJson(bad));

              const local = {
                ...config,
                name: "settings-law",
                port: recipe.port,
                person: "person_01m6v5270hf3c8x2q7w9z4k5mn",
                founder: yield* freshPublicKey,
                window: config.founding.window,
              };

              let exit: Exit.Exit<unknown, unknown>;

              if (path === "HTTP") {
                exit = yield* Effect.exit(
                  fetch(
                    new Request(`http://127.0.0.1:${recipe.port}/window.js`, {
                      headers: { host: `127.0.0.1:${recipe.port}` },
                    }),
                    env,
                    local,
                    {
                      "/window.js": {
                        hash: "asset",
                        type: "text/javascript",
                        body: "window.fixture = true",
                      },
                    },
                  ),
                );
              } else if (path === "RecordPart") {
                exit = yield* Effect.exit(
                  Effect.gen(function* () {
                    const build = yield* recordPartImplementation;
                    const part = yield* build;

                    return yield* part.read(Chain.cases.spans.make({}), 0, 0);
                  }).pipe(
                    Effect.provideService(WorkerEnvironment, env),
                    Effect.provideService(
                      ObjectState,
                      // SAFETY: `ctx` holds the handles `fromDurableObjectState` reads; only the Request brands of the two types differ.
                      fromDurableObjectState(
                        ctx as unknown as Parameters<typeof fromDurableObjectState>[0],
                      ),
                    ),
                  ),
                );
              } else if (path === "Connection") {
                const runtime = connectionRuntime(ctx, env, local);
                yield* Effect.addFinalizer(() => runtime.disposeEffect);
                exit = yield* Effect.promise(() => runtime.runPromiseExit(ConnectionService));
              } else if (path === "Process") {
                const runtime = processRuntime(ctx, env, {});
                yield* Effect.addFinalizer(() => runtime.disposeEffect);
                exit = yield* Effect.promise(() => runtime.runPromiseExit(ProcessService));
              } else {
                const runtime = projectRuntime(ctx, env, {
                  config: local,
                  programs: {},
                  bootstrap: [{ id: "boot", name: "boot", program: "missing" }],
                  door: () => Effect.die("consumer before start"),
                });

                yield* Effect.addFinalizer(() => runtime.disposeEffect);
                exit = yield* Effect.promise(() => runtime.runPromiseExit(ProjectService));
              }

              expect(Exit.isFailure(exit)).toBe(true);

              if (Exit.isFailure(exit)) {
                expect(Cause.hasDies(exit.cause)).toBe(false);
                expect(Cause.hasFails(exit.cause)).toBe(true);
                expect(Cause.findErrorOption(exit.cause)).toMatchObject({
                  _tag: "Some",
                  value: { _tag: "StartsError", reason: { _tag: "Decode" } },
                });
              }

              expect(consumers).toBe(0);
              // A remote receipt check must not hide a skipped local snapshot check.
              expect(settingsCalls).toBe(0);
            }
          }).pipe(Effect.provide(Digest.layerWebCrypto)),
      );
    }
  }
};
