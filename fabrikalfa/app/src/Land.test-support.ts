import { fileURLToPath } from "node:url";

// The decided `land` script on a real project file, with the real scripts under it and a start file that plays `@config`. A stand-in for each
// program writes down every request it gets, and says an event when the law tells it to. So this shows nothing of what a build or a review does.
import { source } from "@kalfa/fabrika";
import * as changerequest from "@kalfa/fabrika/changerequest";
import * as ci from "@kalfa/fabrika/ci";
import * as deliver from "@kalfa/fabrika/deliver";
import * as review from "@kalfa/fabrika/review";
import * as assign_ticket from "@kalfa/fabrika/tickets/assign_ticket";
import * as read_ticket from "@kalfa/fabrika/tickets/read_ticket";
import * as check_plan from "@kalfa/fabrika/work/check_plan";
import * as check_push from "@kalfa/fabrika/work/check_push";
import * as edit from "@kalfa/fabrika/work/edit";
import * as plan_work from "@kalfa/fabrika/work/plan_work";
import * as push from "@kalfa/fabrika/work/push";
import * as read_change_request from "@kalfa/fabrika/work/read_change_request";
import * as reserve from "@kalfa/fabrika/work/reserve";
import * as verify from "@kalfa/fabrika/work/verify";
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
import {
  type Life,
  type Said,
  stage,
  standIn,
  type StartFile,
} from "./ScriptStage.test-support.ts";

const ROOM = "/packs/fabrika";
const BUILDER = ROOM + "/work/build_change";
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
  /** The paid builder, the first step of `build_change`. */
  builder: { room: "work/", from: edit.declaration, at: [1, 0] },
  ci: { room: "", from: ci.declaration, at: [2, 0] },
  review: { room: "", from: review.declaration, at: [2, 1] },
  deliver: { room: "", from: deliver.declaration, at: [2, 2] },
} satisfies Record<string, Part>;
/**
 * What stands behind `build_change`. `real` is the script itself. `declared` is one program with the arguments, inputs and events that the
 * script's own declaration has, for the long rows: the script passes five steps for each push, and hears each of them ten seconds late (ticket
 * 4608), so over it those rows do not fit in a law's time.
 */
export type Builder = "real" | "declared";
/** What `build_change` does after an edit. Each answers by itself. */
const beside: readonly Pick<Part, "room" | "from">[] = [
  { room: "work/", from: verify.declaration },
  { room: "work/", from: push.declaration },
  { room: "", from: changerequest.declaration },
  { room: "work/", from: check_push.declaration },
];
/** `after` is the last check, the `ci` that `check_after_land` starts for itself. `checked` is the plan check of `build`. */
export type Step = keyof typeof parts | "after" | "checked";
type Ways = Partial<Record<Step, readonly number[]>>;
const under = (land: readonly number[]): Ways =>
  Object.fromEntries(Object.entries(parts).map(([step, { at }]) => [step, [...land, ...at]]));
/** A script that a law can type: which agents a person names for it, and the way from it down to each step. */
interface Line {
  readonly names: string;
  readonly ways: Ways;
}
const ALL = "--planner @scribe --builder @forge --reviewer @scout";
const typed = {
  land: { names: ALL, ways: under([]) },
  check_after_land: { names: ALL, ways: { ...under([0]), after: [1] } },
  try_once: {
    names: "--builder @forge",
    ways: { lookup: [0, 0, 0], slot: [0, 0, 1], checked: [0, 1], builder: [0, 2, 0], ci: [1] },
  },
} satisfies Record<string, Line>;
export type Typed = keyof typeof typed;
const packFile = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) =>
    Effect.map(fs.readFile(fileURLToPath(new URL(path, source))), (bytes) => ({ path, bytes })),
  );
/** The file of one that is the project's own. Its place is `/etc`, where no script loads in a test. */
const ownFile = Effect.fnUntraced(function* (script: Exclude<Typed, "land">) {
  const at = new URL(script + ".fab", import.meta.resolve("@kampus/etc/config"));
  // Its imports are whole paths, so its own bytes mean the same in the pack.
  const bytes = yield* (yield* FileSystem.FileSystem).readFile(fileURLToPath(at));
  return { path: script + ".fab", bytes };
});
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
/** One request in words: `review.check c1 by @scout`, or `builder.fix by @forge: the notes`. */
const inWords = (who: string, input: string, body: unknown, args: unknown) => {
  const { commit, notes } = Schema.decodeUnknownSync(Body)(body);
  const { by } = Schema.decodeUnknownSync(Given)(args ?? {});
  return (
    `${who}.${input}` +
    (commit === undefined ? "" : " " + nameOf(commit)) +
    (by ? " by @" + by.name : "") +
    (notes === undefined ? "" : ": " + notes)
  );
};

/** An edit of the builder that leaves these commits, oldest first, as `edit` says it. A real one has the whole line of its job. */
const editOf = (commits: readonly Commit[]) => ({
  made: 1,
  edit: {
    job: "job",
    turn: "turn of " + commits.at(-1),
    request: "request for " + commits.at(-1),
    parent: "b".repeat(40),
    commits: commits.map((commit) => ({ commit: idOf(commit), tree: "tree of " + commit })),
    tree: "tree of " + commits.at(-1),
  },
});
/** What the programs between an edit and its receipt answer when nothing is wrong, by program and input. The first edit opens the change. */
const good: Record<string, (body: never, id: string) => Said> = {
  "verify.check": ({ edit }: { edit: edit.Edit }, id) => ["verified", { edit, check: id }],
  "push.submit": ({ edit: { job, turn, parent, commits } }: { edit: edit.Edit }) => {
    const [last, before] = commits.toReversed();
    const from = { job, turn, commits: [last!.commit] };
    return before
      ? ["push", { ...from, parent: before.commit }]
      : ["propose", { ...from, base: parent }];
  },
  "changerequest.propose": (body, id) => published(body, id),
  "changerequest.push": (body, id) => published(body, id),
  "check_push.pushed": ({ commit }: { commit: string }) => ["pushed", { commit }],
};
const published = (
  { job, turn, commits }: { job: string; turn: string; commits: readonly string[] },
  request: string,
): Said => [
  "pushed",
  {
    repository: "example/app",
    change: 1,
    patchSet: 1,
    commit: commits.at(-1),
    asker: { job, turn, request },
    account: "example",
  },
];

const age = ProgramVersion.make("c".repeat(64));
/** What a project's own `/etc/config` brings to its installation. */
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

/** A start file with nothing but `@config`. */
export const configured = Effect.map(
  prepareStartup({ ...etc, packs: [] }),
  (installation): StartFile => ({
    installation,
    source: "from . use config\nsummon config as config",
    answers,
  }),
);

/** The declaration that the project makes of `build_change`, from its own file over the real programs. */
const declared = Effect.fnUntraced(function* (file: string) {
  const programs = beside.concat(parts.builder).map(({ room, from }, n) => {
    const version = ProgramVersion.make((n + 1).toString(16).padStart(64, "0"));
    const load = Effect.succeed({ ...standIn(from, () => undefined), version });
    return { path: `${room}${from.name}.fab.ts`, version, load };
  });
  const pack = yield* assemble("fabrika", [...programs, yield* packFile("work/build_change.fab")]);
  const { caller } = yield* mounted(file, pack, true);
  const tree = Tree.layer({ project, computer: place, senders: [caller] }).pipe(
    Layer.provide(Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(file)))),
  );
  const { declaration } = yield* Script.prepare(pack, ROOM + "/work", "build_change").pipe(
    Effect.provide(tree),
  );
  return declaration;
}, Effect.scoped);

/** One project where a person types `land`, or one of the project's own scripts around it. */
export const desk = Effect.fnUntraced(function* (
  file: string,
  script: Typed = "land",
  builder: Builder = "real",
) {
  const { names, ways }: Line = typed[script];
  const isReal = builder === "real";
  const registration = `${ROOM}/${script}`;
  /** One entry for each request, by its id. A request that comes again after a restart is the same one, as it is for a real host. */
  const calls = new Map<string, string>();
  /** How many minutes old a review may be, as each program that got a request was told. */
  const reviewAges: Record<string, number> = {};
  // `build` and its plan check are in the pack only where a row needs them: the project reads its whole tree again and again.
  const building = script === "try_once";
  const { builder: editor, ...others } = parts;
  const steps = [
    ...Object.values<Pick<Part, "room" | "from">>(others),
    ...(isReal
      ? [editor, ...beside]
      : [{ room: "work/", from: yield* declared(file + ".declared") }]),
    ...(building ? [{ room: "work/", from: check_plan.declaration }] : []),
  ];
  const pack = yield* assemble("fabrika", [
    ...steps.map(({ room, from }, n) => {
      const isBuilder = from.name === (isReal ? editor.from.name : "build_change");
      const version = ProgramVersion.make((n + 1).toString(16).padStart(64, "0"));
      const program = standIn(from, (id, input, body, args) => {
        const { reviewMaxAge } = Schema.decodeUnknownSync(Given)(args ?? {});
        if (reviewMaxAge) reviewAges[from.name] = Duration.toMinutes(reviewMaxAge);
        const answer = good[`${from.name}.${input}`];
        if (answer) return answer(body as never, id);
        calls.set(id, inWords(isBuilder ? "builder" : from.name, input, body, args));
        return undefined;
      });
      const load = Effect.succeed({ ...program, version });
      return { path: `${room}${from.name}.fab.ts`, version, load };
    }),
    ...(yield* Effect.forEach(
      [
        ...scripts,
        ...(isReal ? ["work/build_change.fab"] : []),
        ...(building ? ["build.fab"] : []),
      ],
      packFile,
    )),
    ...(script === "land" ? [] : [yield* ownFile(script)]),
  ]);
  const { open } = yield* stage(
    file,
    pack,
    // A second job of the builder is typed too.
    isReal ? [registration, BUILDER] : [registration],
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
  /** One builder leaves an edit whose last commit is this one, and its `build_change` takes it to the receipt. */
  const edits = Effect.fnUntraced(function* (
    life: Life,
    builder: typeof Target.Type,
    commits: readonly Commit[],
  ) {
    yield* life.send(builder, "sent-" + ++sent, { _tag: "say_edited", data: editOf(commits) });
  });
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
      life.start(registration, `${script} --ticket 7 ${names} as ${name}`, "start-" + name),
    /** A second builder in the same project, which works on another ticket. */
    otherBuilder: (life: Life) =>
      life.start(
        BUILDER,
        "build_change --ticket 8 --by @forge --reviewMaxAge 5min as other",
        "other",
      ),
    /** That builder says it pushed these commits. */
    otherPushes: (life: Life, other: typeof Target.Type, commits: readonly Commit[]) =>
      Effect.flatMap(life.stepOf(other, 0), (editor) => edits(life, editor, commits)),
    /** What a person types to give these notes to `t7`, the job of ticket 7. */
    fix: (notes: string) => `@t7 fix --notes "${notes}"`,
    /** Everything that the `build_change` of a typed `land` said, in order. */
    built: (life: Life, job: typeof Target.Type) =>
      Effect.flatMap(life.stepOf(job, 1), (it) => life.said(BUILDER, it)),
    /**
     * One of its programs says an event. For the real `build_change` that is its first step, and its `pushed` is an edit up to that commit,
     * which the script takes to it.
     */
    say: Effect.fnUntraced(function* (
      life: Life,
      job: typeof Target.Type,
      step: Step,
      event: string,
      data: Schema.Json,
    ) {
      const way = step === "builder" && !isReal ? ways[step]?.slice(0, -1) : ways[step];
      if (!way) return yield* Effect.die(`${script} has no step ${step}`);
      let program = job;
      for (const slot of way) program = yield* life.stepOf(program, slot);
      if (isReal && step === "builder" && event === "pushed") {
        const last = Number(nameOf(Schema.decodeUnknownSync(Body)(data).commit!).slice(1));
        // The new commit, on the one before it if there is one. That is all the stand-ins read, and the scripts read these rows again and again.
        const line: Commit[] = last > 1 ? [`c${last - 1}`, `c${last}`] : ["c1"];
        return yield* edits(life, program, line);
      }
      yield* life.send(program, "sent-" + ++sent, { _tag: "say_" + event, data });
    }),
  };
});

/** What these programs need, with nobody behind it. */
export const silence = (declarations: readonly Program.Declaration[]) =>
  declarations
    .flatMap(({ needs }) => needs)
    .reduce<Context.Context<never>>(
      (all, { service, contract }) =>
        Context.add(all, service, { contract, call: () => Effect.never }),
      Context.empty(),
    );
const silent = silence(
  [...Object.values<Pick<Part, "from">>(parts), ...beside].map(({ from }) => from),
);
/** One project with the real pack, where a person types this script. No host ever answers, so nothing goes on after the start. */
export const realDesk = Effect.fnUntraced(function* (
  file: string,
  compiled: CompiledPack,
  script: Exclude<Typed, "try_once">,
) {
  const own = script === "land" ? [] : [yield* ownFile(script)];
  const pack = yield* loadPack({ ...compiled, files: [...compiled.files, ...own] });
  const registration = `${ROOM}/${script}`;
  const { open, prepared } = yield* stage(
    file,
    pack,
    [registration],
    () => Effect.succeed({ programs: new Map(), services: () => Effect.succeed(silent) }),
    { room: ROOM, line: "ci" },
    yield* configured,
  );
  return {
    script: prepared.get(registration)!,
    open,
    start: (life: Life) =>
      life.start(
        registration,
        `${script} --ticket 7 ${ALL.replace(/@\w+/gu, "@scribe")} as t7`,
        "start",
      ),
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
        return Script.prepare(pack, path.slice(0, at), path.slice(at + 1)).pipe(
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
