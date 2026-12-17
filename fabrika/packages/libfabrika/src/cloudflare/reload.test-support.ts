// P15 slice 1, fabrika/. The brain installs and selects a program's code: laws L8, L9 and L12 of the
// approved plan, on the real Project composition and SQLite. Only the platform's handles are
// supplied: storage over node:sqlite, each Process object as a recorder of what the brain pushed, and
// Worker Loader as a double that answers `describe()` from the candidate's source and counts every
// call made on each isolate. The door is a stub: no law here goes through it.
//
// Test contract (the plan's shapes): `ProjectService` gains
//   codeInstall({id, program, hash, source, from}) -> Installed   (`same`, `failed {reason}`, `loaded {processes}`)
//   codeFailed({program, hash: null, reason, path?, line?})      -> void, appends one `code.failed`
//   code(hash)                                                   -> {hash, source} | null
// both written on `gateway/code` by the brain, and each live process of the program is pushed
// `swap({load, program, hash})` on its Process object. `control.ts` allows `codeInstall` and
// `codeFailed` on the project target only. A source that does not hash to its name fails the call
// with nothing stored. The Project's own boot appends `code.loaded {from: "boot", was: null}` for a
// built-in program with no selection, and pushes the selected hash to live processes on other code.
//
// Generator contract: every walk starts from a booted Project and reads what it has made so far (the
// selected spec, the hashes that failed, the live processes) to pick the next move and its
// parameters: an install generated from the current source, one of the five failures made from it,
// a repeat, a new process, or a Project restart.
import { DatabaseSync } from "node:sqlite";

import { Machine } from "@demlik/tea/effect";
import { expect } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Formatter from "effect/Formatter";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Rec from "effect/Record";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Str from "effect/String";
import * as fc from "fast-check";
import { expectTypeOf } from "vitest";

import { nodeSql } from "../ledger/NodeSqlite.ts";
import { Start } from "../processes/Process.ts";
import { hash, type BuiltProgram } from "../runtime/Built.ts";
import { CodeEvent } from "../runtime/Code.ts";
import { ProgramLoader } from "../runtime/Entry.ts";
import { Program } from "../runtime/Program.ts";
import type { Descriptor } from "../runtime/Runner.ts";
import * as StartsTest from "../settings/StartsTest.ts";
import type { GatewayCalls, ProcessBinding } from "./bindings.ts";
import { type Env, type ProjectDoorOptions, ProjectService, projectLayer } from "./runtime.ts";

const SEED = 119120;

/** A Promise the law awaited rejected: fast-check's failed assertion, or a Response body that did not read. */
class Rejected extends Schema.TaggedError<Rejected, { readonly brand: unique symbol }>()(
  "Rejected",
  {
    cause: Schema.Defect(),
  },
) {}

const rejected = (cause: unknown) => new Rejected({ cause });

const ProcessKey = Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String]));

const EntryBody = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));

export const PROGRAM = "fabrika/counter";

export const BRAIN_BUILD = "brain-build-test";

export const TOKEN = "control-token-test";

// Main's T753: the Project reads its start from the INSTANCE binding and records it in its own ledger.
const START = await Effect.runPromise(
  StartsTest.fixture({
    name: "project-test",
    person: "person_01m6v5270hf3c8x2q7w9z4k5mn",
    // A public key line made from 32 fixed bytes: no private key exists for it.
    founder: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcH",
    window: null,
    port: 18787,
    build: BRAIN_BUILD,
  }),
);

/** Cloudflare's SQLite row limit, from the plan: a source over it is refused as too large. */
const MOST = 2 * 1024 * 1024;

// L12 (type): the door the Project hands its gateway has no code calls.
expectTypeOf<GatewayCalls>().not.toHaveProperty("codeInstall");

expectTypeOf<GatewayCalls>().not.toHaveProperty("codeFailed");

/** A candidate as Worker Loader would run it: its declared name and `v`, or a throw as it loads. */
const Fixture = Schema.Struct({
  name: Schema.String,
  v: Schema.Int,
  k: Schema.Int,
  throws: Schema.Boolean,
  inputPersonOnly: Schema.Boolean,
  eventPersonOnly: Schema.Boolean,
});

type Fixture = typeof Fixture.Type;

/** A fixture's source: plain module text that names its declaration; `pad` makes it as big as asked. */
export const sourceFor = (f: Fixture, pad = 0) =>
  `export default {};\n// fixture ${JSON.stringify(f)}\n${Str.repeat(pad)("/")}`;

export const readFixture = (source: string): Fixture =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Fixture))(
    Str.slice("// fixture ".length)(Str.split(source, "\n")[1]!),
  );

const declaration = (f: Fixture) => {
  const model = Schema.Struct({ count: Schema.Int });

  const machine = Machine.make({
    model,
    msg: Schema.TaggedStruct("inc", {}),
    cmds: [],
    init: (kept) => [kept ?? { count: 0 }, []],
    update: { inc: (s) => [{ count: s.count + f.k }, []] },
  });

  const program = Program.make({
    name: f.name,
    machine,
    state: { v: f.v, upgrades: [] },
    view: (s) => s,
    refuse: () => null,
    inputs: { inc: f.inputPersonOnly ? { description: "Add", personOnly: true as const } : "Add" },
    outputs: {},
    writes: {
      changed: {
        schema: Schema.TaggedStruct("changed", { count: Schema.Int }),
        personOnly: f.eventPersonOnly,
      },
    },
    wake: () => null,
  });

  return ProgramLoader.use((loader) => loader.load(f.name)).pipe(
    Effect.provide(ProgramLoader.layer<never>({ [f.name]: program }, {})),
    Effect.map((loaded) => loaded.declaration),
  );
};

/** What the brain pushed to one Process object, and what that object answers. */
type Pushed = {
  readonly name: string;
  readonly load: string;
  readonly program: string;
  readonly hash: string;
};

expectTypeOf<Omit<Pushed, "name">>().toEqualTypeOf<Parameters<ProcessBinding["swap"]>[0]>();

/** One ledger row as the laws read it. */
const entryOf = (row: Readonly<Record<string, unknown>>) => ({
  stream: String(row.stream),
  id: String(row.id),
  rev: Number(row.rev),
  tag: String(row._tag),
  build: String(row.build),
  body: Schema.decodeUnknownSync(EntryBody)(String(row.body)),
});

/** One booted Project over one SQLite file, with every platform handle recorded. */
export const instance = Effect.fnUntraced(function* (
  builtIn: Fixture,
  others: ReadonlyArray<Fixture> = [],
) {
  const services = yield* Effect.context<never>();
  const parent = yield* Scope.Scope;

  const db = yield* Effect.acquireRelease(
    Effect.sync(() => new DatabaseSync(":memory:")),
    (db) => Effect.sync(() => db.close()),
  );

  const sql = nodeSql(db);
  const values = new Map<string, unknown>();

  const storage = {
    sql: {
      exec: sql.exec,
      get databaseSize() {
        return sql.size();
      },
    },
    transactionSync: sql.transaction,
    get: async (key: string) => values.get(key),
    put: async (key: string, value: unknown) => {
      values.set(key, value);
    },
  };

  // SAFETY: the reload path reads the Project's name, its storage and the tail export, which this fixture gives.
  const ctx = {
    id: { name: "project-test" },
    storage,
    exports: { IsolateTail: () => ({ fetch: () => Promise.resolve(new Response()) }) },
  } as unknown as DurableObjectState;

  const source = sourceFor(builtIn);
  const builtHash = yield* hash(source);
  let bundled = { hash: builtHash, source };
  const pushed: Array<Pushed> = [];
  const completed: Array<Pushed> = [];
  const loadedAtPush: Array<ReadonlyArray<string>> = [];
  const swapGates = new Map<string, Effect.Effect<void>>();

  const swapReplies = new Map<
    string,
    Effect.Effect<void, Effect.Error<ReturnType<ProjectService["Service"]["append"]>>>
  >();

  const descriptors = new Map<string, Pick<Descriptor, "id" | "name" | "build" | "program">>();
  const running = new Map<string, string>();
  const refusing = new Set<string>();
  /** Names whose object cannot be reached: a start to one is saved by the Project and stays pending. */
  const unreachable = new Set<string>();
  /** A delivery to a name waits on its gate, as a `configure` still on its way. */
  const configureGates = new Map<string, Effect.Effect<void>>();
  /** Every call on every isolate, by its Worker Loader id. */
  const isolates = new Map<string, Array<string>>();
  const sources = new Map<string, string>([[builtHash, source]]);
  const otherPrograms: Record<string, BuiltProgram> = {};

  for (const f of others) {
    const source = sourceFor(f);
    const digest = yield* hash(source);
    otherPrograms[f.name] = { hash: digest, source };
    sources.set(digest, source);
  }

  let project: ProjectService["Service"] | undefined;
  let context: Context.Context<ProjectService>;
  let scope: Scope.Closeable;
  let doorPolicy: ProjectDoorOptions["policy"];
  const run = <A, E>(work: Effect.Effect<A, E, ProjectService>) =>
    Effect.suspend(() => Effect.provide(work, context));

  // SAFETY: the composition calls PROJECT's code install, failure and object calls and PROCESS's lifecycle calls, doubled below.
  const env = {
    INSTANCE: Formatter.formatJson(START),
    PROJECT: {
      getByName: () => ({
        codeInstall: (install: unknown) =>
          Effect.runPromiseWith(services)(
            run(Effect.flatMap(ProjectService, (p) => p.codeInstall(install))),
          ),
        codeFailed: (fact: unknown) =>
          Effect.runPromiseWith(services)(
            run(Effect.flatMap(ProjectService, (p) => p.codeFailed(fact))),
          ),
        processObject: (pid: string) =>
          Effect.runPromiseWith(services)(
            run(Effect.flatMap(ProjectService, (p) => p.processObject(pid))),
          ),
      }),
    },
    PROCESS: {
      getByName: (key: string) => {
        const [, name] = Schema.decodeUnknownSync(ProcessKey)(key);

        return {
          configure: async (d: Pick<Descriptor, "id" | "name" | "build" | "program">) => {
            if (unreachable.has(name)) {
              throw new Error("the Process object is unreachable");
            }

            const gate = configureGates.get(name);

            if (gate !== undefined) {
              await Effect.runPromiseWith(services)(gate);
            }

            descriptors.set(name, d);

            if (!running.has(d.id)) {
              running.set(d.id, d.build);
            }
          },
          descriptor: async (pid?: string) => {
            const d = descriptors.get(name)!;

            return { ...d, id: pid ?? d.id, build: running.get(pid ?? d.id) ?? d.build };
          },
          msg: async () => ({ _tag: "accepted", rev: 1, pos: 1 }),
          swap: async (request: Omit<Pushed, "name">) => {
            pushed.push({ name, ...request });
            loadedAtPush.push(
              sql
                .exec("SELECT body FROM entries WHERE stream='gateway/code' AND _tag='code.loaded'")
                .map(
                  (row) =>
                    Schema.decodeUnknownSync(
                      Schema.fromJsonString(
                        Schema.Struct({ hash: CodeEvent.cases["code.loaded"].fields.hash }),
                      ),
                    )(String(row.body)).hash,
                ),
            );
            const gate = swapGates.get(request.hash);

            if (gate !== undefined) {
              await Effect.runPromiseWith(services)(gate);
            }

            const pid = descriptors.get(name)!.id;
            const was = running.get(pid) ?? builtHash;
            completed.push({ name, ...request });

            if (request.hash === was) {
              return { _tag: "same" };
            }

            if (refusing.has(name)) {
              return { _tag: "refused", was, reason: "shape" };
            }

            running.set(pid, request.hash);
            const reply = swapReplies.get(request.hash);

            if (reply !== undefined) {
              await Effect.runPromiseWith(services)(reply);
            }

            return { _tag: "swapped", was };
          },
        };
      },
    },
    CONNECTION: {
      getByName: () => ({ ring: async () => {}, notify: async () => {}, probe: async () => 42 }),
    },
    RECORD: { getByName: () => ({ write: async () => ({ _tag: "written" }) }) },
    MEASUREMENTS: {},
    LOADER: {
      get: (id: string, factory: () => { readonly modules: Readonly<Record<string, string>> }) => {
        const text = factory().modules["program.js"]!;
        const calls = isolates.get(id) ?? [];
        isolates.set(id, calls);
        const fixture = readFixture(text);

        const record =
          (method: string) =>
          async (..._args: ReadonlyArray<unknown>) => {
            calls.push(method);

            return null;
          };

        return {
          getEntrypoint: () => ({
            describe: async () => {
              calls.push("describe");

              if (fixture.throws) {
                throw new Error("a module that throws as it loads");
              }

              return Effect.runPromiseWith(services)(declaration(fixture));
            },
            init: record("init"),
            step: record("step"),
            fold: record("fold"),
            upgrade: record("upgrade"),
            reply: record("reply"),
            admit: record("admit"),
            check: record("check"),
          }),
        };
      },
    },
  } as unknown as Env;

  const door = Rec.fromEntries(
    [
      "connect",
      "challenge",
      "initialize",
      "target",
      "route",
      "knock",
      "grant",
      "disconnect",
      "sign",
      "append",
      "retire",
      "checkDelivery",
    ].map((method) => [
      method,
      () =>
        method === "retire" ? Effect.void : Effect.die(`the door is not under test: ${method}`),
    ]),
  );

  const boot = Effect.fnUntraced(function* () {
    // The real composition, as the app's brain wires it; only the door is stubbed.
    scope = yield* Scope.fork(parent);
    context = yield* Layer.build(
      projectLayer(ctx, env, {
        programs: { [PROGRAM]: bundled, ...otherPrograms },
        bootstrap: [{ name: "counter:1", id: "counter:1", program: PROGRAM }],
        door: (options) => {
          doorPolicy = options.policy;

          // SAFETY: `door` holds each door method the Project calls, built from a list of names, which drops its type.
          return Effect.succeed(door as never);
        },
      }),
    ).pipe(Scope.provide(scope));
    project = Context.get(context, ProjectService);
    // The build forks its configure calls (ticket 762), so a law that reads `descriptors` waits
    // for the Project's record of them, `dev_descriptors.pending`, to clear first.
    yield* Effect.suspend(() =>
      sql.exec("SELECT process FROM dev_descriptors WHERE pending>0").length === 0
        ? Effect.void
        : Effect.fail("a start is not yet delivered to its object"),
    ).pipe(Effect.retry(Schedule.spaced("5 millis")), Effect.timeout("5 seconds"), Effect.orDie);

    return project;
  });

  yield* boot();

  return {
    db,
    env,
    builtHash,
    pushed,
    completed,
    loadedAtPush,
    swapGates,
    swapReplies,
    descriptors,
    running,
    refusing,
    unreachable,
    configureGates,
    policy: (pid: string) => Effect.suspend(() => doorPolicy(pid)),
    isolates,
    sources,
    run,
    get p() {
      return project!;
    },
    /** The Project object restarts: its runtime is given back and built again on the same storage. */
    restart: Effect.gen(function* () {
      yield* Scope.close(scope, Exit.void);
      yield* boot();
    }),
    reopen: Effect.fnUntraced(function* (replacement: Fixture) {
      yield* Scope.close(scope, Exit.void);
      const source = sourceFor(replacement);
      bundled = { hash: yield* hash(source), source };
      sources.set(bundled.hash, source);
      yield* boot();
    }),
    /** `gateway/code` and every other stream, as the ledger holds them, in log order. */
    entries: () =>
      sql.exec("SELECT stream, id, rev, _tag, body, build FROM entries ORDER BY rev").map(entryOf),
    /** The one entry with `id`, read by id: what `entries().find((e) => e.id === id)` gave, without decoding every row. */
    entry: (id: string): ReturnType<typeof entryOf> | undefined =>
      sql
        .exec(
          "SELECT stream, id, rev, _tag, body, build FROM entries WHERE id=? ORDER BY rev LIMIT 1",
          id,
        )
        .map(entryOf)[0],
  };
});

type Instance = Effect.Success<ReturnType<typeof instance>>;

export const code = (i: Instance) => i.entries().filter((e) => e.stream === "gateway/code");

export const install = Effect.fnUntraced(function* (
  i: Instance,
  id: string,
  f: Fixture,
  pad = 0,
  from = "watch",
) {
  const source = sourceFor(f, pad);
  const digest = yield* hash(source);
  i.sources.set(digest, source);
  // SAFETY: no caller passes `from`, so it is always "watch", one of the origins the From schema takes.
  const answer = yield* i.run(
    i.p.codeInstall({ id, program: PROGRAM, hash: digest, source, from: from as never }),
  );

  return { digest, answer };
});

export const checkPolicies = Effect.fnUntraced(function* (
  i: Instance,
  n: number,
  phase: "before" | "after",
) {
  for (const [name, descriptor] of i.descriptors) {
    const code = i.running.get(descriptor.id)!;
    const kept = readFixture(i.sources.get(code)!);

    const expected = {
      inputs: kept.inputPersonOnly ? ["inc"] : [],
      events: kept.eventPersonOnly ? ["changed"] : [],
    };

    expect(yield* i.policy(descriptor.id), `${name}'s running code decides its policy`).toEqual(
      expected,
    );
    const id = `policy-own:${n}:${phase}:${name}`;
    yield* i.run(i.p.own(descriptor.id, id, `app/${name}`, { _tag: "changed" }));
    expect(i.entry(id)?.build).toBe(code);
  }
});

export const fixtures = fc.record({
  k: fc.integer({ min: 1, max: 9 }),
  v: fc.integer({ min: 1, max: 3 }),
  inputPersonOnly: fc.boolean(),
  eventPersonOnly: fc.boolean(),
});

export const baseFixture = (): Fixture => ({
  name: PROGRAM,
  v: 1,
  k: 1,
  throws: false,
  inputPersonOnly: false,
  eventPersonOnly: false,
});

/** The base fixture at `k` with both person-only policies set alike, as the policy walks install it. */
export const policyFixture = (k: number, personOnly: boolean): Fixture => ({
  ...baseFixture(),
  k,
  inputPersonOnly: personOnly,
  eventPersonOnly: personOnly,
});

export const origin: Parameters<ProjectService["Service"]["start"]>[1] = {
  by: "SHA256:brain",
  for: "brain",
  sentAt: "2026-11-11T00:00:00Z",
  seen: 0,
  parent: null,
  traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
  build: BRAIN_BUILD,
};

export const law = (
  body: (g: fc.GeneratorValue) => Effect.Effect<void, unknown, Scope.Scope>,
  runs: number,
) =>
  Effect.gen(function* () {
    const context = yield* Effect.context<never>();
    // edge: fast-check owns the Promise callback; each generated run owns a fresh Effect scope.
    const property = fc.asyncProperty(fc.gen(), (g) =>
      Effect.runPromiseWith(context)(Effect.scoped(body(g))),
    );
    const options = { seed: SEED, numRuns: runs, endOnFailure: true };
    // edge: fast-check answers its assertion through a Promise.
    yield* Effect.tryPromise({ try: () => fc.assert(property, options), catch: rejected });
  });

/** A walk over one booted Project: installs, failures made from the current source, starts and restarts. */
export const walk = Effect.fnUntraced(function* (
  g: fc.GeneratorValue,
  steps: number,
  presses: boolean,
) {
  const builtIn = baseFixture();
  const i = yield* instance(builtIn);
  const failed = new Set<string>();
  const seen = new Set<string>();
  let selected = i.builtHash;
  let current = builtIn;
  let names = 1;

  for (let n = 0; n < steps; n++) {
    const moves = [
      "good",
      "good",
      "same",
      "bundle",
      "compiler",
      "load",
      "name",
      "too_large",
      "restart",
      ...(presses ? ["start", "start", ...(i.descriptors.size > 0 ? ["own"] : [])] : []),
    ];

    const move = moves[g(fc.nat, { max: moves.length - 1 })]!;
    seen.add(move);
    const before = code(i).length;
    const pushes = i.pushed.length;
    const next = { ...current, ...g(() => fixtures) };

    if (move === "good") {
      const { digest, answer } = yield* install(i, `install_${n}`, next);

      if (digest === selected) {
        expect(answer).toEqual({ _tag: "same" });
        continue;
      }

      expect(answer).toMatchObject({ _tag: "loaded" });
      const added = code(i).slice(before);
      expect(added.map((e) => [e.tag, e.body.hash, e.body.was, e.body.from])).toEqual([
        ["code.loaded", digest, selected, "watch"],
      ]);
      const live = [...i.descriptors.keys()];
      expect(i.pushed.slice(pushes).map((p) => [p.name, p.hash, p.program])).toEqual(
        live.map((name) => [name, digest, PROGRAM]),
      );
      selected = digest;
      current = next;
    } else if (move === "same") {
      const { answer } = yield* install(i, `install_${n}`, current);
      expect(answer).toEqual({ _tag: "same" });
      expect(code(i)).toHaveLength(before);
      expect(i.pushed).toHaveLength(pushes);
    } else if (move === "bundle" || move === "compiler") {
      // The watcher's own failures: no bytes reached the brain, so no hash.
      const line = g(fc.integer, { min: 1, max: 400 });
      yield* i.run(
        i.p.codeFailed({
          program: PROGRAM,
          hash: null,
          reason: move,
          path: "fabrika/programs/counter/src/program.ts",
          line,
        }),
      );
      const added = code(i).slice(before);
      expect(added.map((e) => [e.tag, e.body.reason, e.body.hash])).toEqual([
        ["code.failed", move, null],
      ]);
    } else if (move === "restart") {
      const expected = [...i.descriptors.values()]
        .filter((d) => i.running.get(d.id) !== selected)
        .map((d) => [d.name, selected, d.program]);

      yield* i.restart;
      expect(
        i.pushed
          .slice(pushes)
          .map((p) => [p.name, p.hash, p.program])
          .sort(),
      ).toEqual(expected.sort());
    } else if (move === "own") {
      const live = [...i.descriptors.values()];
      const descriptor = live[g(fc.nat, { max: live.length - 1 })]!;
      yield* i.run(
        i.p.own(descriptor.id, `record_${n}`, `app/${descriptor.id}`, {
          _tag: "changed",
          count: n,
        }),
      );
      expect(i.entry(`record_${n}`)?.build).toBe(i.running.get(descriptor.id));
    } else if (move === "start") {
      const name = `counter:${++names}`;
      yield* i.run(
        i.p.start(
          Start.cases.first.make({
            id: `start:${name}`,
            name,
            code: { program: PROGRAM, hash: selected },
          }),
          {
            by: "SHA256:brain",
            for: "brain",
            sentAt: "2026-11-11T00:00:00Z",
            seen: 0,
            parent: null,
            traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
            build: BRAIN_BUILD,
          },
        ),
      );
      // A new process starts on the selected code, never on a failed one.
      expect(i.descriptors.get(name)?.build).toBe(selected);
    } else {
      const bad: Fixture = Match.value(move).pipe(
        Match.when("load", () => ({ ...next, throws: true })),
        Match.when("name", () => ({ ...next, name: "fabrika/other" })),
        Match.orElse(() => next),
      );

      const pad = move === "too_large" ? MOST + 1 : 0;
      const { digest, answer } = yield* install(i, `install_${n}`, bad, pad);
      expect(answer).toEqual({ _tag: "failed", reason: move });
      const added = code(i).slice(before);
      expect(added.map((e) => [e.tag, e.body.reason, e.body.hash])).toEqual([
        ["code.failed", move, digest],
      ]);
      expect(i.pushed, "a failed hash reaches no process").toHaveLength(pushes);
      failed.add(digest);

      if (move === "too_large") {
        expect(yield* i.run(i.p.code(digest)), "nothing stored").toBeNull();
      }
    }

    // Never selected, never pushed, never started on: a failed hash, also after a restart.
    for (const p of i.pushed) {
      expect(failed.has(p.hash), `pushed failed ${p.hash}`).toBe(false);
    }

    for (const d of i.descriptors.values()) {
      expect(failed.has(d.build), `${d.name} started on a failed hash`).toBe(false);
    }

    // The candidate check calls only describe(), never init, a step or a Cmd.
    for (const [id, calls] of i.isolates) {
      if (Str.endsWith("/check")(id)) {
        expect(
          calls.filter((c) => c !== "describe"),
          `${id} ran more than describe`,
        ).toEqual([]);
      }
    }
  }

  return { i, seen, selected, failed };
});

// edge: the control boundary answers with a platform Response.
export const json = (response: Response) =>
  Effect.tryPromise({ try: (): Promise<Schema.Json> => response.json(), catch: rejected });
