import { EntryId } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Context, Duration, Effect, Logger, Result, Schema } from "effect";

import { blank, world } from "./Bindings.test-support.ts";
import { native, version } from "./Pack.test-support.ts";
import { read } from "./Send.test-support.ts";
import type { Answers } from "./StartLedger.ts";
import { openStartup, prepareStartup, StartupHost } from "./startup.ts";
import { projectWriter } from "./Writers.ts";

type World = Effect.Success<ReturnType<typeof world>>;
type Draw = Parameters<typeof world>[0];
type Options = NonNullable<Parameters<typeof world>[1]>;
const wait = Duration.seconds(30);
export const recheck = Duration.seconds(8);
export const wake = { _tag: "@wake" } as const;

/** The operation `@config` serves in this bed. */
export const operation = "maxAge";
export const registration = "/etc/config";
/** The version of `/etc/config` the scripts were checked with, and a later one. */
export const A = version(9);
export const B = version(10);
export const sources = [
  "start flag",
  "project environment",
  "project file",
  "declared default",
] as const;
type Source = (typeof sources)[number];
/** How a duration is saved. */
export const wire = (seconds: number) => ({ _tag: "Millis", value: seconds * 1000 });
export const answer = (
  seconds: number,
  source: Source = "project file",
  at: typeof A = A,
): Answers[number] => ({
  program: registration,
  operation,
  version: at,
  answer: wire(seconds),
  source,
});

/** The operation of a second argument. */
export const second = "minAge";
export const maxAge = {
  operation,
  version: "1",
  input: Schema.Struct({}),
  answer: Schema.Duration,
  events: {},
};
const files = {
  land: `use @config
from . use build
inputs go b.go
args --age = @config.maxAge
build --age $age as b`,
  two: `use @config
from . use build
args --age = @config.maxAge
     --least = @config.minAge
build --age $age as b
build --age $least as c`,
  // Three callers of `land`: one leaves its age out twice, one passes its own, and one reads first and passes that.
  pair: `from . use land
land as one
land as two`,
  given: `from . use land
land --age 45sec as one`,
  passes: `use @config
from . use land
args --age = @config.maxAge
land --age $age as one`,
};
type Script = keyof typeof files;

/**
 * Accept a start file with these answers. Absent, the file is accepted with none. Nothing is started from it: the jobs run on the bed's own
 * registry.
 */
export const accepting = Effect.fnUntraced(function* (
  f: Pick<World, "project" | "computer" | "root" | "ledger">,
) {
  const startup = yield* openStartup.pipe(
    Effect.provideService(StartupHost, {
      computer: { _tag: "project", project: f.project, place: f.computer },
      root: f.root,
      ledger: f.ledger,
      installation: yield* prepareStartup({
        packs: [],
        changes: [],
        direct: [],
        restart: ProcessLedger.restartAfter([]),
      }),
      registry: () => Effect.succeed({} as never),
      contracts: new Map(),
      available: () => true,
      authorize: () => true,
      grants: () => true,
      supply: () => undefined,
    }),
  );
  return (request: string, answers?: Answers) =>
    startup.deploy({
      request: EntryId.make(request),
      deploy: request,
      source: "",
      ...(answers && { answers }),
    });
});

/** A project with `/etc/config` in a room of its own, which the guest may use until their grant goes. */
const bed = Effect.fnUntraced(function* (
  draw: Draw,
  options: Options & {
    readonly root?: Script;
    /** The type of an age, for the service that answers it and the step that takes it. */
    readonly age?: Schema.Codec<Duration.Duration, unknown>;
  } = {},
) {
  const { root = "land", age = Schema.Duration, ...rest } = options;
  const answers = { ...maxAge, answer: age };
  /** The numbers each `build` was sent. */
  const heard: number[] = [];
  const build = Program.make("build", {
    ...blank,
    args: { age },
    inputs: { go: Schema.Struct({ n: Schema.Int }).annotate({ actions: [] }) },
  });
  const configs = [0, 1].map((at) => {
    const declaration = Program.make("config", {
      ...blank,
      inputs: { note: Schema.Struct({ at: Schema.Literal(at) }).annotate({ actions: [] }) },
      provides: [answers, { ...answers, operation: second }],
    });
    const implementation = Program.implement(declaration, { inputs: { note: () => Effect.void } });
    return Program.supervise(
      Result.getOrThrow(Program.bind({ declaration, implementation }, { name: registration })),
      { restart: ProcessLedger.restartAfter([]) },
    );
  });
  const f: World = yield* world(draw, {
    wait,
    recheck,
    owned: true,
    hosted: true,
    natives: [
      native("build", {
        declaration: build,
        implementation: Program.implement(build, {
          inputs: { go: ({ n }) => Effect.sync(() => void heard.push(n)) },
        }),
      }),
    ],
    scripts: { root, files, actors: { config: 0 } },
    extra: {
      programs: configs.slice(0, 1),
      declared: configs.map(
        (program) => [registration, Program.binding(program).declaration!] as const,
      ),
      services: Context.empty(),
    },
    ...rest,
  });
  yield* f.add("public", f.room, f.name, "own");
  yield* f.setup(f.room);
  const grant = (type: "Write" | "Delete") =>
    Effect.orDie(Effect.asVoid(f.grant(f.room, "user", f.them, type)));
  yield* grant("Write");
  let installed = A;
  /** Start `@config` at a version, in its room. A computer has one version of a program, so another one opens it anew. */
  const config = Effect.fnUntraced(function* (at: typeof A = A) {
    const program = configs[at === A ? 0 : 1]!;
    if (installed !== at) yield* f.reinstall(program, at);
    installed = at;
    return yield* f.start("config", program, f.room, true);
  });
  const service = yield* config();
  let changes = 0;
  /** Save that `@config` runs another version from here on, under the id it has, as the project's runner does between messages. */
  const change = Effect.fnUntraced(function* (from: typeof A, to: typeof A) {
    const { name, id } = service;
    const writer = yield* projectWriter(f.ledger, f.project, { registration: "/bin/runner" });
    const at = "change" + changes++;
    yield* writer.transaction((tx) =>
      Result.getOrThrow(
        tx.append(ProcessLedger.streamOf(name), EntryId.make("selected:" + at), {
          type: "selected",
          body: ProcessLedger.Selected.make({
            process: name,
            id,
            program: registration,
            change: at,
            from,
            version: to,
            waits: [],
            journalRevision: tx.head("journal/" + name + "#" + id).revision,
            inboxRevision: tx.head(InboxLedger.streamOf(name)).revision,
          }),
        }),
      ),
    );
  });
  const borrowed = [{ _tag: "process", role: "config", to: service }] as const;
  const activate = yield* accepting(f);
  /** The saved defaults, oldest first. */
  const pins = Effect.map(read(f.ledger, "os/defaults"), (rows) => rows.map((row) => row.body));
  /** What the first step of this job was started with, one item for each start of it. */
  const ages = (id: typeof Process.Id.Type, slot = 0) =>
    Effect.map(f.rows(Process.Name.make("flow/" + id + "/" + slot)), (rows) =>
      rows.flatMap((row) => {
        const { args } = row.body as { readonly args?: { readonly age?: unknown } };
        return row.type === "starting" ? [args?.age] : [];
      }),
    );
  /** Wait for a job's first step, or answer how it failed to come: the job's end, or no movement at all. */
  const settled = (
    to: { readonly name: typeof Process.Name.Type; readonly id: string },
    slot = 0,
  ) =>
    Effect.raceFirst(
      Effect.as(f.child(Process.Name.make("flow/" + to.id + "/" + slot)), "started"),
      Effect.raceFirst(
        Effect.as(f.released(to.name), "ended"),
        Effect.as(
          Effect.promise(() => new Promise<void>((done) => setTimeout(done, 10_000))),
          "stuck",
        ),
      ),
    );
  return {
    ...f,
    config,
    change,
    service,
    borrowed,
    activate,
    pins,
    ages,
    settled,
    heard,
    /** End the guest's use of the room `@config` runs in, and give it back. */
    lose: grant("Delete"),
    regain: grant("Write"),
  };
});
export type Bed = Effect.Success<ReturnType<typeof bed>> & {
  /** Every line the host logged about a default. */
  readonly told: readonly string[];
};
/** Run one law on a bed of its own. */
export const on = <A, E, R>(
  draw: Draw,
  options: Parameters<typeof bed>[1],
  law: (f: Bed) => Effect.Effect<A, E, R>,
) => {
  const told: string[] = [];
  const logger = Logger.map(Logger.formatStructured, ({ message }) => {
    const text = Array.isArray(message) ? message.join(" ") : String(message);
    if (text.includes("--")) told.push(text);
  });
  return bed(draw, options).pipe(
    Effect.flatMap((f) => law({ ...f, told })),
    Effect.provide(Logger.layer([logger])),
    Effect.scoped,
  );
};
