// T664, P38 slice 1, fabrika/: L12, L13 and L14 [secrets] of the approved plan, across startup and
// replay. Written before the build.
//
// The shape these tests hold the app and libfabrika to:
// - libfabrika exports `@kampus/libfabrika/node/settings/Load`, `@kampus/libfabrika/settings/Snapshot`
//   and `@kampus/libfabrika/settings/TomlParser` (see `node/settings/Load.test.ts` for `Load.load`).
// - A process start keeps the `Snapshot` it loaded, and saves it encoded by `Snapshot.Snapshot`; a
//   replay reads that saved value back, never the files as they are now.
// - dev.ts takes the port as `--instance.port` (settings.md S5's words), keeps the founding flags
//   it has, listens on that port, and stops naming `instance.port` when the port is taken.
import { existsSync } from "node:fs";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import * as Snapshot from "@kalfa/config/Snapshot";
import * as TomlParser from "@kalfa/config/TomlParser";
import * as Load from "@kampus/libfabrika/node/settings/Load";
import * as StartsTest from "@kampus/libfabrika/settings/StartsTest";
import { Chain } from "@kampus/libfabrika/telemetry/Trace";
import * as SshsigTest from "@kampus/libfabrika/transport/Sshsig.test-support";
import { runsFor } from "@kampus/vitest";
import {
  Array as Arr,
  String as Str,
  Effect,
  Exit,
  FileSystem,
  Formatter,
  Layer,
  Match,
  Order,
  Path,
  Schedule,
  Schema,
} from "effect";
import { Digest, SecureRandom } from "effect/crypto";
import { FetchHttpClient, HttpClient } from "effect/http";
import * as fc from "fast-check";
import { rolldown } from "rolldown";

import { afterExit, readOutput } from "../e2e/child-output.test-support.ts";
import { alive } from "../e2e/suite-root.sweep.ts";
import { SuiteRoot } from "../e2e/suite-root.test-support.ts";
import { build } from "./build.ts";
import { heldPort } from "./port.test-support.ts";
import { killWorkerd, workerdPids } from "./workerd.test-support.ts";

/** The proxy answered, but not yet with the reopened Worker: a reply that is retried. */
class NotReopened extends Schema.TaggedError<NotReopened, { readonly brand: unique symbol }>()(
  "NotReopened",
  {
    status: Schema.Int,
  },
) {}

const SEED = 119120; // the shared seed (AGENTS.md), so a red run repeats

const check = { seed: SEED, numRuns: runsFor({ fast: 10, full: 100 }) };

const DEFAULT = 18787;

const PERSON = "~/.fabrika/fabrika.toml";

const REPO = ".fabrika/fabrika.toml";

const services = Layer.mergeAll(NodeServices.layer, TomlParser.layer, Digest.layerWebCrypto);

/** A folder in the suite root, removed when the scope closes. Main Vitest's sweep removes it if this
 *  worker is killed first. */
const folder = Effect.fnUntraced(function* (prefix: string) {
  const fs = yield* FileSystem.FileSystem;
  const suite = yield* SuiteRoot.provided;

  return yield* Effect.acquireRelease(suite.folder(prefix), (dir) =>
    fs.remove(dir, { recursive: true, force: true }).pipe(Effect.ignore),
  );
});

/** A scoped temp home with the two file places, and a way to write the person's file. */
const home = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem,
    path = yield* Path.Path;

  const root = yield* folder("t664-start-");
  const person = path.join(root, "fabrika.toml");

  const write = (port: number | undefined) =>
    port === undefined
      ? fs.remove(person, { force: true })
      : fs.writeFileString(person, `# the person's\n[instance]\nport = ${port}\n`);

  return {
    places: { person: { path: person, name: PERSON }, repo: { text: null, name: REPO } },
    write,
  };
});

it.effect.prop(
  "T843 load: files, env and flags resolve the saved gateway policy and wrong scope stops startup (50 runs)",
  {
    limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 })),
    window: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100_000 })),
    source: Schema.Literals(["file", "env", "flags", "repo"]),
  },
  ({ limit, window, source }) =>
    Effect.gen(function* () {
      const h = yield* home;
      const fs = yield* FileSystem.FileSystem;
      const policy = `[gateway]\nlimit = ${limit}\nwindow = ${window}\n`;
      yield* fs.writeFileString(h.places.person.path, source === "file" ? policy : "");

      const result = yield* Effect.exit(
        Load.load({
          ...h.places,
          repo: { name: REPO, text: source === "repo" ? policy : "" },
          env:
            source === "env"
              ? { FABRIKA_GATEWAY_LIMIT: String(limit), FABRIKA_GATEWAY_WINDOW: String(window) }
              : {},
          flags:
            source === "flags"
              ? { "gateway.limit": String(limit), "gateway.window": String(window) }
              : {},
          version: "0.0.0",
        }),
      );

      expect(Exit.isFailure(result)).toBe(source === "repo");

      if (source === "repo") {
        expect(Exit.isFailure(result)).toBe(true);
      } else {
        expect(Exit.isSuccess(result)).toBe(true);

        if (Exit.isSuccess(result)) {
          expect(result.value.values).toMatchObject({ gatewayLimit: limit, gatewayWindow: window });
          expect(result.value.snapshot.values).toMatchObject({
            "gateway.limit": limit,
            "gateway.window": window,
          });
        }
      }
    }).pipe(Effect.provide(services)),
  { arbitrary: { seed: SEED, runs: runsFor({ fast: 5, full: 50 }) } },
);

it.effect.prop(
  "T843 startup rejects zero and unsafe policy values before composing an instance (50 runs)",
  {
    bad: Schema.Union([
      Schema.Int.check(Schema.isLessThanOrEqualTo(0)),
      Schema.Literals(["NaN", "Infinity", "1.5", "9007199254740992"]),
    ]),
  },
  ({ bad }) =>
    Effect.gen(function* () {
      const h = yield* home;

      const result = yield* Effect.exit(
        Load.load({
          ...h.places,
          env: {},
          flags: { "gateway.limit": String(bad) },
          version: "0.0.0",
        }),
      );

      expect(Exit.isFailure(result)).toBe(true);
    }).pipe(Effect.provide(services)),
  { arbitrary: { seed: SEED, runs: runsFor({ fast: 5, full: 50 }) } },
);

const action = fc.oneof(
  fc.record({
    _tag: fc.constant("change" as const),
    port: fc.option(fc.integer({ min: 1, max: 65535 }), { nil: undefined }),
  }),
  fc.record({ _tag: fc.constant("start" as const) }),
  fc.record({ _tag: fc.constant("replay" as const), which: fc.nat() }),
  fc.record({
    _tag: fc.constant("new-process" as const),
    env: fc.option(fc.integer({ min: 1, max: 65535 }), { nil: undefined }),
  }),
);

describe("L13, each process start keeps the exact settings and hash it began with", () => {
  it("a replay after file changes reads the saved snapshot, and a new process reads the files now", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(action, { minLength: 1, maxLength: 12 }), async (actions) => {
        await Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const h = yield* home;
              let file: number | undefined;

              const processes: Array<{
                readonly port: number;
                readonly held: Snapshot.Snapshot;
                readonly saved: string;
              }> = [];

              const begin = (env: number | undefined) =>
                Effect.gen(function* () {
                  const loaded = yield* Load.load({
                    ...h.places,
                    flags: {},
                    env: env === undefined ? {} : { FABRIKA_INSTANCE_PORT: String(env) },
                    version: "0.0.0",
                  });

                  const port = env ?? file ?? DEFAULT;
                  expect(loaded.values.port).toBe(port);
                  expect(loaded.snapshot.values["instance.port"]).toBe(port);
                  processes.push({
                    port,
                    held: loaded.snapshot,
                    saved: yield* Schema.encodeEffect(Schema.fromJsonString(Snapshot.Snapshot))(
                      loaded.snapshot,
                    ),
                  });
                });

              for (const a of actions) {
                if (a._tag === "change") {
                  file = a.port;
                  yield* h.write(a.port);
                } else if (a._tag === "start") {
                  yield* begin(undefined);
                } else if (a._tag === "new-process") {
                  yield* begin(a.env);
                } else if (processes.length > 0) {
                  const p = processes[a.which % processes.length]!;
                  const replayed = yield* Schema.decodeEffect(
                    Schema.fromJsonString(Snapshot.Snapshot),
                  )(p.saved);
                  expect(replayed.values["instance.port"]).toBe(p.port);
                  // The process's own value never moves, though files changed since it began.
                  expect(p.held.values["instance.port"]).toBe(p.port);
                  expect(p.held.hash).toBe(replayed.hash);
                }
              }

              // One hash per value, whatever source and process gave it.
              for (const a of processes) {
                for (const b of processes) {
                  expect(a.held.hash === b.held.hash).toBe(a.port === b.port);
                }
              }
            }),
          ).pipe(Effect.provide(services)),
        );
      }),
      check,
    );
  });
});

/** Every form a secret may take in text: raw, JSON-escaped and URL-encoded. */
const forms = (secret: string) => [
  secret,
  Str.slice(1, -1)(JSON.stringify(secret)),
  encodeURIComponent(secret),
];

const secret = fc
  .tuple(fc.stringMatching(/^[A-Za-z0-9]{6,12}$/), fc.constantFrom('"', "/", " ", "+", "&"))
  .map(([word, mark]) => `sk-${word}${mark}${Str.slice(0, 3)(word)}`);

/** Where the files hold the secret: nowhere, at an unknown key, or nested under a declared key. */
const placed = (port: number, word: string) => {
  const s = JSON.stringify(word);

  return fc.constantFrom(
    { person: `[instance]\nport = ${port}\n`, repo: "", refused: false },
    { person: `[instance]\nport = ${port}\nfounder = ${s}\n`, repo: "", refused: true },
    { person: `[instance.port]\nfounder = ${s}\n`, repo: "", refused: true },
    { person: `[instance]\nport = { founder = ${s} }\n`, repo: "", refused: true },
    { person: `[instance]\nport = [${s}]\n`, repo: "", refused: true },
    {
      person: `[instance]\nport = ${port}\n`,
      repo: `[fabrika-version]\nfounder = ${s}\n`,
      refused: true,
    },
    { person: `[instance]\nport = ${port}\n`, repo: `fabrika-version = [${s}]\n`, refused: true },
  );
};

describe("L14 [secrets], a start saves and says only declared settings", () => {
  it("secrets in unrelated env fields, founding input, unknown file fields and under declared keys stay out of the saved start", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc
          .tuple(secret, fc.integer({ min: 1, max: 65535 }))
          .chain(([word, port]) =>
            fc.tuple(fc.constant(word), fc.constant(port), placed(port, word)),
          ),
        fc.constantFrom(
          "FABRIKA_FOUNDER",
          "FABRIKA_WINDOW",
          "FABRIKA_PERSON",
          "FABRIKA_TOKEN",
          "GITHUB_TOKEN",
        ),
        async ([word, _port, place], field) => {
          const exit = await Effect.runPromiseExit(
            Effect.scoped(
              Effect.gen(function* () {
                const h = yield* home;
                const fs = yield* FileSystem.FileSystem;
                yield* fs.writeFileString(h.places.person.path, place.person);

                // The founding facts reach dev.ts as flags; none is a setting, so none is a source.
                const loaded = yield* Load.load({
                  ...h.places,
                  repo: { name: REPO, text: place.repo },
                  flags: { founder: word, window: word, person: word },
                  env: { [field]: word },
                  version: "0.0.0",
                });

                return yield* Schema.encodeEffect(Schema.fromJsonString(Snapshot.Snapshot))(
                  loaded.snapshot,
                );
              }),
            ).pipe(Effect.provide(services)),
          );

          expect(Exit.isSuccess(exit)).toBe(!place.refused);
          const outputs = Exit.isSuccess(exit) ? [exit.value] : [String(exit.cause)];

          for (const output of outputs) {
            for (const form of forms(word)) {
              expect(output).not.toContain(form);
            }
          }
        },
      ),
      check,
    );
  });
});

// Real processes, as instance-wire.test.ts starts them: workerd, sockets and a fresh FABRIKA_HOME.
// Each one, its home and its held port are acquired in the test's scope, which gives them back
// (decision 0061).

/** A port nobody else is given while the scope is open. */
const held = Effect.acquireRelease(heldPort(), (h) => h.release);

/**
 * One real local instance in the test's scope, started through the suite root so its workerd is noted
 * there. Its brain file is `entry`, bundled over the real build, which `entry` imports as
 * `./original.mjs`. All settings and consumer code is the real bundle.
 */
const instrumented = Effect.fnUntraced(function* (
  start: string,
  entry: (facts: { readonly hash: string; readonly build: string }) => string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* folder("t753-worker-");
  const port = yield* held;
  const key = yield* SshsigTest.identity;
  const built = yield* build({ out: path.join(home, "dist") });

  const input = {
    ...(yield* StartsTest.input({
      port: port.port,
      start,
      build: built.build,
      revision: null,
      origin: "flag",
    })),
    founding: { person: "person_01m6v5270hf3c8x2q7w9z4k5mn", founder: key.line, window: key.raw },
  };

  yield* fs.copyFile(built.brain, path.join(home, "original.mjs"));
  const source = path.join(home, "entry.mjs");
  yield* fs.writeFileString(source, entry({ hash: input.settings.hash, build: built.build }));

  const bundle = yield* Effect.acquireRelease(
    Effect.promise(() =>
      rolldown({ input: source, external: [/^cloudflare:/], platform: "neutral" }),
    ),
    (owned) => Effect.promise(() => owned.close()),
  );

  const brain = path.join(home, "instrumented.mjs");
  yield* Effect.promise(() => bundle.write({ file: brain, format: "esm" }));

  return yield* SuiteRoot.instance({ ...built, brain }, { ...input, home });
});

it.live(
  "scenario: T753 L13 real Worker retries the same HTTP owner, shares warm gates and reopens",
  () =>
    // scenario: Alchemy, workerd's object bridge and isolate lifetime require one real local instance.
    // Run only in the lead's isolated container. No socket or Docker allowance is requested by this law.
    Effect.gen(function* () {
      // The test changes platform answers and SQL failure cuts.
      const { instance } = yield* instrumented(
        "instance-start-scenario",
        ({ hash, build }) => `
      import worker, { Project as OriginalProject, Process, Connection, RecordPart, Control } from "./original.mjs";
      export { Process, Connection, RecordPart, Control };
      export class Project extends OriginalProject {
        constructor(ctx, env) {
          let fail = false;
          const counts = { reads: 0, appends: 0 };
          // workerd needs the real object state; intercept only SQL execution.
          const sql = ctx.storage.sql;
          const exec = sql.exec.bind(sql);
          sql.exec = (query, ...args) => {
            if (/SELECT \\* FROM entries WHERE stream = \\? AND rev > \\?/i.test(query)) counts.reads++;
            if (/INSERT INTO entries/i.test(query)) {
              counts.appends++;
              if (fail) throw new Error("injected settings storage failure");
            }
            if (fail && /SELECT \\* FROM entries WHERE stream/i.test(query)) throw new Error("injected settings storage failure");
            return exec(query, ...args);
          };
          super(ctx, env);
          this.testStorage = ctx.storage;
          this.testCounts = counts;
          this.testFault = value => { fail = value; };
        }
        async settingsStart(input) {
          if (!await this.testStorage.get("test-settings-armed")) return super.settingsStart(input);
          const phase = await this.testStorage.get("test-settings-phase") ?? 0;
          await this.testStorage.put("test-settings-phase", phase + 1);
          if (phase === 0) return { _tag: "Refused" };
          this.testFault(phase === 1);
          try { return await super.settingsStart(input); }
          finally { this.testFault(false); }
        }
        async settingsProbe() {
          const exists = this.testStorage.sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='entries'").toArray().length > 0;
          const rows = exists ? this.testStorage.sql.exec("SELECT * FROM entries").toArray().filter(row => {
            const body = JSON.parse(row.body);
            return body.settings?.hash === ${JSON.stringify(hash)} && body.build === ${JSON.stringify(build)};
          }) : [];
          return { calls: await this.testStorage.get("test-settings-phase") ?? 0, ...this.testCounts, rows };
        }
        async settingsArm() { await this.testStorage.put("test-settings-armed", true); return true; }
      }
      export default { fetch(request, env, ctx) {
        if (new URL(request.url).pathname === "/__settings_arm") return env.PROJECT.getByName("settings-law").settingsArm().then(value => Response.json(value));
        if (new URL(request.url).pathname === "/__settings_probe") return env.PROJECT.getByName("settings-law").settingsProbe().then(value => Response.json(value));
        return worker.fetch(request, env, ctx);
      } };
    `,
      );

      yield* HttpClient.get(`${instance.url}/__settings_arm`);

      const probe = Effect.gen(function* () {
        const response = yield* HttpClient.get(`${instance.url}/__settings_probe`);

        return yield* response.json.pipe(
          Effect.flatMap(
            Schema.decodeUnknownEffect(
              Schema.Struct({
                calls: Schema.Int,
                reads: Schema.Int,
                appends: Schema.Int,
                rows: Schema.Array(
                  Schema.Struct({
                    id: Schema.String,
                    body: Schema.String,
                    sentAt: Schema.String,
                    traceId: Schema.String,
                  }),
                ),
              }),
            ),
          ),
        );
      });

      const request = HttpClient.get(`${instance.url}/`);
      expect((yield* request).status).toBeGreaterThanOrEqual(500);
      expect((yield* probe).calls).toBe(1);
      expect((yield* request).status).toBeGreaterThanOrEqual(500);
      expect((yield* probe).calls).toBe(2);
      expect((yield* request).status).toBe(200);
      const cold = yield* probe;
      expect(cold.calls).toBe(3);
      expect(cold.rows).toHaveLength(1);
      const saved = cold.rows[0];
      expect(saved).toBeDefined();

      for (let n = 0; n < 4; n++) {
        expect((yield* request).status).toBe(200);
      }

      expect(yield* probe).toEqual(cold);
      // Every RecordPart method shares one successful activation context.
      const { write, read, content, deleteContent } = instance.record("settings-law", "spans/57");

      // The stub's type leaves each method optional; a missing one is a broken binding, never a pass.
      if (
        write === undefined ||
        read === undefined ||
        content === undefined ||
        deleteContent === undefined
      ) {
        return yield* Effect.die(new Error("record binding is missing a method"));
      }

      const record = Effect.fnUntraced(function* (
        method: "write" | "read" | "content" | "deleteContent",
      ) {
        const chain = Chain.cases.spans.make({});

        return yield* Match.value(method).pipe(
          Match.when("write", () => Effect.promise(() => write(chain, 57, []))),
          Match.when("read", () => Effect.promise(() => read(chain, 57, 0))),
          Match.when("content", () => Effect.promise(() => content(chain, 57, "absent"))),
          Match.orElse(() =>
            Effect.promise(() =>
              deleteContent(chain, 57, "absent", { by: "test-person", at: 0, reason: "requested" }),
            ),
          ),
        );
      });

      for (const method of ["write", "read", "content", "deleteContent"] as const) {
        yield* record(method);
      }

      const recordCold = yield* probe;
      expect(recordCold.calls - cold.calls).toBe(1);
      expect(recordCold.reads - cold.reads).toBe(1);
      expect(recordCold.appends - cold.appends).toBe(0);

      for (const method of ["write", "read", "content", "deleteContent"] as const) {
        yield* record(method);
      }

      expect(yield* probe).toEqual(recordCold);
      yield* killWorkerd(process.pid);
      // The proxy can reply 502 while workerd reopens, so retry non-200 replies too.
      yield* request.pipe(
        Effect.filterOrFail(
          (response) => response.status === 200,
          (response) => NotReopened.make({ status: response.status }),
        ),
        Effect.retry({ times: 100, schedule: Schedule.spaced("100 millis") }),
      );
      expect((yield* request).status).toBe(200);
      const reopened = yield* probe;
      expect(reopened.rows).toEqual(cold.rows);
      expect(reopened.calls).toBeGreaterThan(recordCold.calls);
    }).pipe(
      Effect.provide([
        NodeServices.layer,
        Digest.layerWebCrypto,
        SecureRandom.layerWebCrypto,
        FetchHttpClient.layer,
      ]),
    ),
);

it.live(
  "scenario: requests that reach a fresh Worker while its first read of the start is under way all answer",
  () =>
    // scenario: one fixed shape on the real runtime, because only it gives each request to a Worker its
    // own I/O context and cancels as hung a request that waits on work another request started. The
    // Project answers each settings start 300 ms late, so every request arrives before any read ends.
    Effect.gen(function* () {
      const { instance } = yield* instrumented(
        "instance-start-at-once",
        () => `
      import worker, { Project as OriginalProject, Process, Connection, RecordPart, Control } from "./original.mjs";
      export { Process, Connection, RecordPart, Control };
      export class Project extends OriginalProject {
        async settingsStart(input) {
          await new Promise(done => setTimeout(done, 300));
          return super.settingsStart(input);
        }
      }
      export default worker;
    `,
      );

      const request = HttpClient.get(`${instance.url}/`);
      const answers = yield* Effect.forEach(Array.from({ length: 24 }), () => request, {
        concurrency: "unbounded",
      });
      expect(Arr.map(answers, (response) => response.status)).toEqual(Arr.map(answers, () => 200));
      // A read has finished, so a later request answers from it.
      expect((yield* request).status).toBe(200);
    }).pipe(
      Effect.provide([
        NodeServices.layer,
        Digest.layerWebCrypto,
        SecureRandom.layerWebCrypto,
        FetchHttpClient.layer,
      ]),
    ),
);

/** Whether the suite root holds a note for `pid`. */
const notedIn = (root: SuiteRoot, pid: number) => existsSync(join(root.path, "pids", String(pid)));

it.live(
  "scenario: W3 a real instance's workerd is noted in the suite root while it runs, a restart's new one replaces it, and both are gone and forgotten after the scope closes",
  () =>
    // scenario: only the real stack shows the event crossing Alchemy's provider layers with the real
    // workerd's pid. W1 holds the same rules on generated events first.
    Effect.gen(function* () {
      const root = yield* SuiteRoot.provided;

      const [old, replacement] = yield* Effect.scoped(
        Effect.gen(function* () {
          const { workerd } = yield* instrumented(
            "instance-start-noted",
            () => `
      import worker, { Project, Process, Connection, RecordPart, Control } from "./original.mjs";
      export { Project, Process, Connection, RecordPart, Control };
      export default worker;
    `,
          );

          const running = yield* workerdPids(process.pid);
          expect(running, "one workerd runs below this process").toHaveLength(1);
          expect(
            Arr.sort(workerd(), Order.Number),
            "workerd names every workerd below this process",
          ).toEqual(running);
          expect(
            Arr.map(running, (pid) => notedIn(root, pid)),
            "each one is noted",
          ).toEqual([true]);

          const killed = yield* killWorkerd(process.pid);
          // Alchemy restarts it on the same ports; its new pid is heard once the new one listens.
          const next = yield* Effect.sync(() =>
            Arr.findFirst(workerd(), (pid) => pid !== killed),
          ).pipe(
            Effect.flatMap(Effect.fromOption),
            Effect.retry({ times: 300, schedule: Schedule.spaced("100 millis") }),
          );

          expect(Arr.sort(workerd(), Order.Number), "workerd names only the restarted one").toEqual(
            [next],
          );
          expect(
            yield* workerdPids(process.pid),
            "the restarted workerd is the one running",
          ).toEqual([next]);
          expect(notedIn(root, killed), "the killed workerd's note is gone").toBe(false);
          expect(notedIn(root, next), "the new workerd is noted").toBe(true);

          return [killed, next] as const;
        }),
      );

      expect(
        Arr.map([old, replacement], alive),
        "both workerd processes are gone after the scope",
      ).toEqual([false, false]);
      expect(
        Arr.map([old, replacement], (pid) => notedIn(root, pid)),
        "neither is noted after the scope",
      ).toEqual([false, false]);
    }).pipe(
      Effect.provide([
        NodeServices.layer,
        Digest.layerWebCrypto,
        SecureRandom.layerWebCrypto,
        FetchHttpClient.layer,
      ]),
    ),
);

/** One dev.ts in its own home in the suite root, its output read as it comes. Scope close kills it.
 *  Its home and its pid are the suite root's, so main Vitest sweeps both if this worker is killed. */
const dev = Effect.fnUntraced(function* (port: number, extra: Readonly<Record<string, string>>) {
  const path = yield* Path.Path;

  const root = yield* SuiteRoot.provided;
  const home = yield* folder("t664-dev-");
  const app = path.resolve(import.meta.dirname, "..");
  const key = yield* SshsigTest.identity;

  // Noted in the suite root as it starts; scope close stops it, then drops the note.
  const child = yield* root.spawn(
    process.execPath,
    [
      path.join(app, "dev.ts"),
      "--instance.port",
      String(port),
      "--name",
      "t664-start",
      "--person",
      "person_01m6v5270hf3c8x2q7w9z4k5mn",
      "--founder",
      key.line,
      "--window",
      key.raw,
    ],
    {
      cwd: app,
      extendEnv: true,
      env: {
        FABRIKA_HOME: home,
        DO_NOT_TRACK: "1",
        TYPESAFE_API_KEY: undefined,
        FABRIKA_FOREGROUND: undefined,
        CLOUDFLARE_API_TOKEN: undefined,
        FABRIKA_INSTANCE_PORT: undefined,
        ...extra,
      },
    },
  );

  // stdout and stderr together, read as they come.
  const output = yield* readOutput(child.all);

  // Its exit code, then its output once the reader has read the last byte, bounded after the exit.
  return { child, output: output.text, ended: afterExit(child.exitCode, output) };
});

describe("L12, startup uses the selected port, and a taken port stops naming instance.port", () => {
  it.live("scenario: one instance on an explicit port, then a second on the same port", () =>
    // scenario: Alchemy's strict port and the kernel's port table are what is under test, so the
    // processes and ports are real ones (plan L12). A secret in an unrelated env field rides along
    // for L14: no printed line may hold it.
    Effect.gen(function* () {
      const { port } = yield* held;
      const word = "sk-T664unrelated/+&secret";
      const first = yield* dev(port, { UNRELATED_TOKEN: word });
      const ready = `{"ready":${Formatter.formatJson(`http://127.0.0.1:${port}`)},"build":`;

      for (let n = 0; !Str.includes(ready)(yield* first.output); n++) {
        expect(yield* first.child.isRunning, `dev.ts stopped: ${yield* first.output}`).toBe(true);
        expect(n, `no ready line on port ${port}: ${yield* first.output}`).toBeLessThan(1200);
        yield* Effect.sleep("100 millis");
      }

      const answer = yield* HttpClient.get(`http://127.0.0.1:${port}`);
      expect(answer.status).toBe(200);

      const second = yield* dev(port, { UNRELATED_TOKEN: word });
      const { exit: code, text: said } = yield* second.ended;
      expect(code).not.toBe(0);
      expect(said).toContain("instance.port");
      // It never takes another port in its place.
      expect(said).not.toContain('{"ready":');

      for (const output of [yield* first.output, said]) {
        for (const form of forms(word)) {
          expect(output).not.toContain(form);
        }
      }
    }).pipe(Effect.provide([NodeServices.layer, FetchHttpClient.layer])),
  );
});
