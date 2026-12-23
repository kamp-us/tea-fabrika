import { fileURLToPath } from "node:url";

// The decided `land` script on a real project file, with the real scripts under it and a start file that plays `@config`. A stand-in for each
// program writes down every request it gets, and says an event when the law tells it to. So this shows nothing of what a build or a review does.
import { source } from "@kalfa/fabrika";
import * as ci from "@kalfa/fabrika/ci";
import * as deliver from "@kalfa/fabrika/deliver";
import * as review from "@kalfa/fabrika/review";
import * as assign_ticket from "@kalfa/fabrika/tickets/assign_ticket";
import * as read_ticket from "@kalfa/fabrika/tickets/read_ticket";
import * as plan_work from "@kalfa/fabrika/work/plan_work";
import * as read_change_request from "@kalfa/fabrika/work/read_change_request";
import * as reserve from "@kalfa/fabrika/work/reserve";
import { Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { type Answers, PackRefused, Script, SendDoor, Tree } from "@kalfa/os";
import { assemble, type CompiledPack, loadPack } from "@kalfa/os/build";
import * as Node from "@kalfa/os/node";
import { prepareStartup } from "@kalfa/os/startup";
import { ProgramVersion } from "@kalfa/os/version";
import { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import * as config from "@kampus/etc/config";
import { Context, Duration, Effect, FileSystem, Layer, Schema } from "effect";

import { computer, database, mounted, place, project, type Target } from "./CI.test-support.ts";
import { type Life, stage, standIn, type StartFile } from "./ScriptStage.test-support.ts";

const ROOM = "/packs/fabrika";
const { brief, plan } = plan_work.declaration.events.ready.fields;
/** The interface that ticket 3833 decided for `build_change`, as a stand-in. Law B1 of that ticket holds the real script to it. */
export const build_change = Program.make("build_change", {
  args: {
    ticket: Program.PositiveInt,
    by: Program.ActorName,
    reviewMaxAge: review.declaration.args.reviewMaxAge,
  },
  inputs: {
    write: Schema.Struct({ brief, plan }).annotate({ actions: [] }),
    fix: Schema.Struct({ notes: Schema.String }).annotate({ actions: [] }),
  },
  events: {
    pushed: Schema.Struct({ commit: Program.CommitId }),
    stuck: Schema.Struct({ why: Schema.String }),
  },
  outputs: {},
  startup: { actions: [] },
  needs: [],
});

interface Part {
  readonly room: string;
  readonly from: Program.Declaration;
  /** The way from `land` down to it: which step of each script it is. */
  readonly at: readonly number[];
}
const parts = {
  lookup: { room: "tickets/", from: read_ticket.declaration, at: [0, 0, 0] },
  slot: { room: "work/", from: reserve.declaration, at: [0, 0, 1] },
  owner: { room: "tickets/", from: assign_ticket.declaration, at: [0, 1] },
  change: { room: "work/", from: read_change_request.declaration, at: [0, 2] },
  planner: { room: "work/", from: plan_work.declaration, at: [0, 3, 0] },
  builder: { room: "work/", from: build_change, at: [1] },
  ci: { room: "", from: ci.declaration, at: [2, 0] },
  review: { room: "", from: review.declaration, at: [2, 1] },
  deliver: { room: "", from: deliver.declaration, at: [2, 2] },
} satisfies Record<string, Part>;
/** `after` is the last check, the `ci` that `check_after_land` starts for itself. */
export type Step = keyof typeof parts | "after";
/** The way from a typed script down to its `land`, and to its last check if it has one. */
interface Ways {
  readonly land: readonly number[];
  readonly after?: readonly number[];
}
/** The scripts that a law can type. */
const typed = {
  land: { land: [] },
  check_after_land: { land: [0], after: [1] },
} satisfies Record<string, Ways>;
export type Typed = keyof typeof typed;
const scripts = [
  "land.fab",
  "work/prepare_change.fab",
  "work/pickup.fab",
  "work/plan.fab",
  "work/finish_change.fab",
];

/** `c1`, `c2` and so on are commits of the change, each newer than the one before. `m1` is the merge. */
export type Commit = `c${number}` | "m1";
export const idOf = (commit: Commit) =>
  (commit === "m1" ? "a" : "c") + commit.slice(1).padStart(39, "0");
const nameOf = (id: string) => (id.startsWith("a") ? "m" : "c") + Number(id.slice(1));

const Body = Schema.Struct({
  commit: Schema.optionalKey(Schema.String),
  notes: Schema.optionalKey(Schema.String),
});
const Given = Schema.Struct({
  by: Schema.optionalKey(Program.ActorName),
  reviewMaxAge: Schema.optionalKey(review.declaration.args.reviewMaxAge),
});
/** One request in words: `review.check c1 by @scout`, or `build_change.fix by @forge: the notes`. */
const inWords = (program: string, input: string, body: unknown, args: unknown) => {
  const { commit, notes } = Schema.decodeUnknownSync(Body)(body);
  const { by } = Schema.decodeUnknownSync(Given)(args ?? {});
  return (
    `${program}.${input}` +
    (commit === undefined ? "" : " " + nameOf(commit)) +
    (by ? " by @" + by.name : "") +
    (notes === undefined ? "" : ": " + notes)
  );
};

const age = ProgramVersion.make("c".repeat(64));
/** What a project's own `/etc/config` brings to its installation and to the scripts that borrow it. */
const etc = {
  changes: [
    { _tag: "added", parent: "etc", entry: { kind: "program", name: "config", id: age } },
  ] as const,
  direct: [
    {
      room: "etc",
      path: "/etc/config",
      version: age,
      load: Effect.succeed({ ...config, version: age }),
    },
  ],
  actors: new Map([
    [
      "config",
      {
        declaration: config.declaration,
        version: age,
        room: "etc",
        registration: "/etc/config",
      },
    ],
  ]),
  restart: ProcessLedger.restartAfter([0]),
};
const answers: Answers = [
  {
    program: "/etc/config",
    operation: "reviewMaxAge",
    version: age,
    answer: { _tag: "Millis", value: 300_000 },
    source: "project file",
  },
];

/** The project programs that a script may borrow here. */
export const borrowed = etc.actors;
/** A start file with nothing but `@config`. */
export const configured = Effect.map(
  prepareStartup({ ...etc, packs: [] }),
  (installation): StartFile => ({
    installation,
    source: "from . use config\nsummon config as config",
    answers,
    actors: etc.actors,
  }),
);

/** One project where a person types `land`, or the project's own `check_after_land` over it. */
export const desk = Effect.fnUntraced(function* (file: string, script: Typed = "land") {
  const { land, after }: Ways = typed[script];
  const registration = `${ROOM}/${script}`;
  const fs = yield* FileSystem.FileSystem;
  /** One entry for each request, by its id. A request that comes again after a restart is the same one, as it is for a real host. */
  const calls = new Map<string, string>();
  /** How many minutes old a review may be, as each program that got a request was told. */
  const reviewAges: Record<string, number> = {};
  const pack = yield* assemble("fabrika", [
    ...Object.values<Part>(parts).map(({ room, from }, n) => {
      const version = ProgramVersion.make(String(n + 1).repeat(64));
      const program = standIn(from, (id, input, body, args) => {
        calls.set(id, inWords(from.name, input, body, args));
        const { reviewMaxAge } = Schema.decodeUnknownSync(Given)(args ?? {});
        if (reviewMaxAge) reviewAges[from.name] = Duration.toMinutes(reviewMaxAge);
      });
      const load = Effect.succeed({ ...program, version });
      return { path: `${room}${from.name}.fab.ts`, version, load };
    }),
    ...(yield* Effect.forEach(scripts, (path) =>
      Effect.map(fs.readFile(fileURLToPath(new URL(path, source))), (bytes) => ({ path, bytes })),
    )),
    // Its place is `/etc`, where no script loads in a test. Its imports are whole paths, so its own bytes mean the same in the pack.
    ...(script === "land"
      ? []
      : [
          {
            path: script + ".fab",
            bytes: yield* fs.readFile(
              fileURLToPath(new URL(script + ".fab", import.meta.resolve("@kampus/etc/config"))),
            ),
          },
        ]),
  ]);
  const { open } = yield* stage(
    file,
    pack,
    [registration],
    // No real host says yet who pays for a turn, so in a real project nobody can answer `land` before ticket 4335. Here one does.
    () =>
      Effect.succeed({
        programs: new Map(),
        cost: () => ({ payer: "member", amount: 2 }),
        services: () => Effect.succeed(Context.empty()),
      }),
    { room: ROOM, line: "ci" },
    yield* configured,
  );
  let sent = 0;
  let isNamed = false;
  return {
    /** Opens the project. The first time it also names the builder and the reviewer, beside the stage's own `@scribe`. */
    open: Effect.gen(function* () {
      const life = yield* open;
      if (!isNamed)
        for (const name of ["forge", "scout"])
          yield* life.start(ROOM + "/ci", "ci as " + name, name);
      isNamed = true;
      return life;
    }),
    /** Every request that a program got, in order. */
    calls: () => [...calls.values()],
    reviewAges,
    /** Types the script for ticket 7, with another agent for each part. */
    start: (life: Life, name = "t7") =>
      life.start(
        registration,
        `${script} --ticket 7 --planner @scribe --builder @forge --reviewer @scout as ${name}`,
        "start-" + name,
      ),
    /** A second builder in the same project, which works on another ticket. */
    otherBuilder: (life: Life) =>
      life.start(
        ROOM + "/work/build_change",
        "build_change --ticket 8 --by @forge --reviewMaxAge 5min as other",
        "other",
      ),
    /** What a person types to give these notes to `t7`, the job of ticket 7. */
    fix: (notes: string) => `@t7 fix --notes "${notes}"`,
    /** One of its programs says an event. */
    say: Effect.fnUntraced(function* (
      life: Life,
      job: typeof Target.Type,
      step: Step,
      event: string,
      data: Schema.Json,
    ) {
      const way = step === "after" ? after : [...land, ...parts[step].at];
      if (!way) return yield* Effect.die(`${script} has no step ${step}`);
      let program = job;
      for (const slot of way) program = yield* life.stepOf(program, slot);
      yield* life.send(program, "sent-" + ++sent, { _tag: "say_" + event, data });
    }),
  };
});

/**
 * An opened project with the real pack as it is without `build_change`, and its prompt. `build` is left out too, as it also needs that script.
 * The installation prepares the scripts, and skips one that does not load.
 */
export const withoutBuilder = Effect.fnUntraced(function* (file: string, compiled: CompiledPack) {
  const missing = ["work/build_change.fab", "build.fab"];
  const files = compiled.files.filter(({ path }) => !missing.includes(path));
  const pack = yield* loadPack({ ...compiled, files });
  const { caller } = yield* mounted(file, pack, true);
  const senders = [caller] as const;
  const tree = Tree.layer({ project, computer: place, senders });
  const unloaded: Record<string, unknown> = {};
  const installation = yield* Effect.gen(function* () {
    const db = Sqlite.fromNodeSqlite(yield* database(file));
    const context = yield* Layer.build(tree.pipe(Layer.provide(Sqlite.layer(db))));
    return yield* prepareStartup({
      ...etc,
      packs: [pack],
      script: ({ path }) => {
        const at = path.lastIndexOf("/");
        return Script.prepare(pack, path.slice(0, at), path.slice(at + 1), etc.actors).pipe(
          Effect.provideContext(context),
          Effect.tapError((why) => Effect.sync(() => void (unloaded[path] = why))),
          Effect.mapError(() => new PackRefused({ reason: "missing" })),
        );
      },
    });
  }).pipe(Effect.scoped);
  let reads: Context.Context<Tree> | undefined;
  const runner = yield* Node.openWith(
    { file, computer, programs: [], senders, startup: { installation, grants: () => true } },
    ({ ledger }) =>
      Effect.tap(Layer.build(tree.pipe(Layer.provide(Layer.succeed(Ledger, ledger)))), (context) =>
        Effect.sync(() => void (reads = context)),
      ),
  );
  const context = Context.add(reads!, SendDoor, SendDoor.bound(project, place, senders));
  const prompt = yield* runner.fabsh({}).prompt("/public").pipe(Effect.provideContext(context));
  let typed = 0;
  return {
    /** The room and the name of every program and script of the pack. */
    names: files.map(({ path }) => {
      const parts = `fabrika/${path.replace(/\.fab(\.ts)?$/u, "")}`.split("/");
      return { room: "/packs/" + parts.slice(0, -1).join("/"), name: parts.at(-1)! };
    }),
    /** Every script that did not load, and the checker's own reason. */
    unloaded,
    type: (line: string) =>
      prompt
        .line(line, Program.DeliveryId.make("line-" + ++typed))
        .pipe(Effect.provideContext(context)),
  };
});
