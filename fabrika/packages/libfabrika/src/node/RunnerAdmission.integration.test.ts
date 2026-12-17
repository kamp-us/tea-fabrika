// P13 slice 2, fabrika/. Real SQLite files and ledger services for runtime's admission laws (0062).
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import * as TestDatabase from "@kampus/vitest/TestDatabase";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as RateLimiter from "effect/persistence/RateLimiter";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";
import * as fc from "fast-check";
import { vi } from "vitest";

import type { Envelope } from "../access/SessionManager.ts";
import * as ProjectAuditTest from "../cloudflare/ProjectAuditTest.ts";
import type { ProjectDoorOptions } from "../cloudflare/runtime.ts";
import { Gateway } from "../gateway/Gateway.ts";
import * as RateLimiterSql from "../gateway/RateLimiterSql.ts";
import * as Id from "../Id.ts";
import { Doorbell } from "../ledger/Ledger.ts";
import * as LedgerSql from "../ledger/LedgerSql.ts";
import * as LedgerTransactionSql from "../ledger/LedgerTransactionSql.ts";
import { nodeSql } from "../ledger/NodeSqlite.ts";
import { Mailbox } from "../processes/Mailbox.ts";
import { Owner, Recipient } from "../processes/Process.ts";
import { ProcessManager } from "../processes/ProcessManager.ts";
import type { Incoming } from "../runtime/Entry.ts";
import { Sent } from "../runtime/Runner.ts";
import * as RunnerAdmissionTest from "../runtime/RunnerAdmissionTest.ts";
import { BRAIN, type Harness } from "../runtime/RunnerRepliesTest.ts";
import { Written } from "../telemetry/Records.ts";

/** A promise the test waits on rejected: the test's own failure, with the rejection as its cause. */
class TestFailure extends Schema.TaggedError<TestFailure, { readonly brand: unique symbol }>()(
  "TestFailure",
  {
    cause: Schema.Unknown,
  },
) {}

/** Waits on a promise inside the test's Effect, as `Effect.tryPromise` in its object form. */
const promised = <A>(run: () => PromiseLike<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => TestFailure.make({ cause }) });

const quiet = Layer.succeed(Doorbell, { ring: () => Effect.void });

// T843: the gateway needs a sender budget; this one is far above what the audit laws send.
const RATE_LIMIT = { limit: 100_000, window: 60_000 };

const files = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = yield* fs.makeTempDirectoryScoped({ prefix: "p13-admission-" });

  return (name: string) =>
    TestDatabase.make(path.join(folder, `${name}.sqlite`)).pipe(Effect.map(nodeSql));
}).pipe(Effect.provide(NodeServices.layer), Effect.orDie);

const services: Harness["services"] = (inbox, manager) =>
  Layer.mergeAll(
    Mailbox.layer.pipe(
      Layer.provideMerge(
        LedgerSql.layer(inbox, { reader: "admission-fixture" }).pipe(Layer.provide(quiet)),
      ),
    ),
    ProcessManager.layer(
      {
        by: BRAIN,
        owner: Owner.cases.brain.make({}),
        recipient: Recipient.cases.client.make({
          client: "fixture",
          session: "process_0000000000e008000000000003",
        }),
      },
      Id.Generator.use((ids) => ids.next(Id.Process)).pipe(
        Effect.provide(Id.Generator.layer),
        Effect.orDie,
      ),
    ).pipe(Layer.provide(LedgerTransactionSql.layer(manager).pipe(Layer.provide(quiet)))),
  );

const register = <A>(
  name: string,
  tape: fc.Arbitrary<Array<A>>,
  check: (cells: ReadonlyArray<A>) => Effect.Effect<void, unknown, Scope.Scope>,
  options: { readonly seed: number; readonly numRuns: number; readonly endOnFailure?: boolean },
  reached: Set<string>,
  required: ReadonlyArray<string>,
) => {
  it.live(
    name,
    () =>
      Effect.gen(function* () {
        yield* promised(() =>
          fc.assert(
            fc.asyncProperty(tape, (cells: Array<A>) =>
              Effect.runPromise(
                Effect.scoped(check(cells)).pipe(Effect.provide(TestClock.layer())),
              ),
            ),
            options,
          ),
        );
        expect([...reached]).toEqual(expect.arrayContaining([...required]));
      }),
    600_000,
  );
};

RunnerAdmissionTest.suite({ files, services }, register);

const environment: ProjectAuditTest.Harness["environment"] = (
  box: Parameters<ProjectAuditTest.Harness["environment"]>[0],
  accept: () => number,
  usage: Parameters<ProjectAuditTest.Harness["environment"]>[2],
  loaded: Parameters<ProjectAuditTest.Harness["environment"]>[3],
) => {
  const unused = vi.fn((): never => {
    throw new Error("unused platform call");
  });

  const namespace = <Get extends (...args: never[]) => void>(getByName: Get) => ({
    getByName,
    newUniqueId: unused,
    idFromName: unused,
    idFromString: unused,
    get: unused,
    jurisdiction: unused,
  });

  return {
    PROJECT: namespace(unused),
    CONNECTION: namespace(unused),
    LOADER: {
      get: (
        key: string,
        code: Parameters<ReturnType<ProjectAuditTest.Harness["environment"]>["LOADER"]["get"]>[1],
      ) => {
        loaded(key, code());

        return { getEntrypoint: vi.fn().mockReturnValue(box), getDurableObjectClass: unused };
      },
      load: unused,
    },
    PROCESS: namespace(
      vi.fn().mockImplementation((object: string) => ({
        configure: () => Promise.resolve(undefined),
        usage: (rows: Parameters<typeof usage>[1]) => Promise.resolve(usage(object, rows)),
        msg: async (input: Incoming) => {
          const message = input.envelope.input;
          const stamped = Predicate.isObject(message)
            ? { ...message, parent: input.envelope.id }
            : message;

          if ((await box.admit(stamped)) !== true) {
            return Sent.cases.refused.make({ reason: "bad_msg" });
          }

          const rev = accept();

          return Sent.cases.accepted.make({ rev, pos: rev });
        },
      })),
    ),
    RECORD: namespace(
      vi.fn().mockReturnValue({ write: () => Promise.resolve(Written.cases.written.make({})) }),
    ),
    MEASUREMENTS: {
      head: unused,
      get: unused,
      put: unused,
      createMultipartUpload: unused,
      resumeMultipartUpload: unused,
      delete: unused,
      list: unused,
    },
  };
};

const door: ProjectAuditTest.Harness["door"] =
  (url: string, input: Parameters<ProjectAuditTest.Harness["door"]>[1]) =>
  (options: ProjectDoorOptions) =>
    Gateway.pipe(
      Effect.provide(
        Gateway.layer({
          ...options,
          name: "p13-project",
          url,
          origins: ["https://fabrika.test"],
          versions: [1],
          location: "test",
          build: "build-a",
          waiting: { most: 20, ttl: 600_000 },
          ping: { min: 10_000, max: 60_000 },
          inputCap: 1000,
          spentCap: 1000,
          rateLimit: RATE_LIMIT,
          deliver: (
            pid: Parameters<ProjectDoorOptions["deliver"]>[0],
            _envelope: Envelope<typeof input.Type>,
            _span: { readonly traceId: string; readonly spanId: string },
            incoming: Parameters<ProjectDoorOptions["deliver"]>[1],
          ) => options.deliver(pid, incoming),
          inputs: {
            schema: input,
            raw: [],
            personOnly: [],
            name: (m: typeof input.Type) =>
              Option.getOrUndefined(Schema.decodeUnknownOption(Schema.String)(m["_tag"])),
          },
          events: { personOnly: [] },
        }).pipe(
          Layer.provide(
            RateLimiter.layer.pipe(
              Layer.provide(
                RateLimiterSql.layer(options.sql, { build: "build-a", policy: RATE_LIMIT }),
              ),
            ),
          ),
        ),
      ),
    );

ProjectAuditTest.suite(
  {
    open: files.pipe(Effect.flatMap((open: Effect.Success<typeof files>) => open("project-audit"))),
    tail: () => ({ fetch: () => Promise.resolve(new Response()) }),
    environment,
    door,
  },
  register,
);
