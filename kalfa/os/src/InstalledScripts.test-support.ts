// An installed project on disk whose pack has scripts: `prepare`, `setUp` and then `openWith`, as `kalfa project serve` joins them. Each
// open may hold another build of the pack. The steps' one service is a stand-in that counts its calls and answers as many as it is told.
import { Change, Membership, Signed } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { Ledger, RemoteLedger } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Option, Schema, Scope, Stream } from "effect";
import { TestClock } from "effect/testing";

import { approve } from "./AccessFile.test-support.ts";
import { Echo, repeat } from "./fixtures/sample/echo.fab.ts";
import * as pass from "./fixtures/story/pass.fab.ts";
import * as say from "./fixtures/story/say.fab.ts";
import { SendDoor, Tree } from "./index.ts";
import { bin } from "./InspectHost.ts";
import { delivery, fileOf, seed } from "./node.test-support.ts";
import { Computer, openWith, type ProjectHost, setUp } from "./node.ts";
import { limits, native, script, source, version } from "./Pack.test-support.ts";
import { prepare, withoutActions } from "./Project.ts";
import { published, stream } from "./ScriptOrder.test-support.ts";
import { read } from "./Send.test-support.ts";
import { fixture } from "./Tree.test-support.ts";

/** How many `pass` steps each script has after its first step. The first step of a script is the next script, and `say` in the last one. */
export type Graph = readonly [number, ...number[]];
/** What a build does to one of its files. */
type Fault = "changed" | "broken" | "unread" | "circle" | "missing" | "gone" | "lent";
export type Build = Readonly<Record<string, Fault | undefined>>;
export const scriptOf = (k: number) => "script" + k;
const root = "/packs/story/";

const textOf = (graph: Graph, k: number, idle: boolean, fault?: Fault) => {
  const first = k + 1 < graph.length ? scriptOf(k + 1) : "say";
  const passes = Array.from({ length: graph[k]! }, (_, n) => "p" + n);
  const from = (n: number) =>
    n < 0 ? `@first: ${first === "say" ? "said" : "done"}` : `@p${n}: passed`;
  // It sends what its step says to a process that its caller lends it, and nowhere else.
  if (fault === "lent")
    return [
      "from . use " + first,
      "use @provider",
      "args --words",
      first + " --words $words as first",
      "@first: said -> @provider.on",
    ].join("\n");
  return [
    `from . use ${[first, ...(passes.length ? ["pass"] : [])].join(", ")}`,
    ...(idle && k === 0 ? ["from . use spare"] : []),
    ...(fault === "circle" ? ["from . use " + scriptOf(k)] : []),
    ...(fault === "missing" ? ["from . use nowhere"] : []),
    ...(fault === "changed" ? ["// a later build"] : []),
    "args    --words",
    "outputs done { words }",
    `${first} --words $words as first`,
    ...passes.map((name) => "pass as " + name),
    ...passes.map((name, n) => `${from(n - 1)} -> @${name}.on`),
    `${from(passes.length - 1)} -> done!`,
    ...(fault === "broken" ? ["@first: nowhere -> done!"] : []),
    ...(fault === "unread" ? ["))"] : []),
  ].join("\n");
};
const filesOf = (graph: Graph, idle: boolean, build: Build) => {
  const natives = { say, pass, spare: source("spare", "spare", []) };
  return [
    ...graph.flatMap((_, k) => {
      const fault = build[scriptOf(k)];
      return fault === "gone" ? [] : [script(scriptOf(k), textOf(graph, k, idle, fault))];
    }),
    ...Object.entries(natives).flatMap(([name, program], n) =>
      build[name] === undefined
        ? [native(name, program, version(n + 1))]
        : build[name] === "gone"
          ? []
          : [native(name, program, version(n + 101))],
    ),
  ];
};

interface Options {
  /** Whether the member may start jobs at the desk. */
  readonly use?: boolean;
  /** The member's prompts are open here, and not the prompts of the project's own computer. */
  readonly member?: boolean;
  /** A script that the approved file gives a right to push. */
  readonly pusher?: string;
  /** A script that the approved file lets start its own steps. */
  readonly stepRunner?: string;
}
/** One call of the steps' service: the process that asked, the id of its step, and what it asked. */
interface Call {
  readonly process: unknown;
  readonly step: unknown;
  readonly words: string;
}
const Starting = Schema.Struct({
  id: Schema.String,
  process: Schema.String,
  program: Schema.String,
});
const Of = (id: string) => Schema.Struct({ id: Schema.Literal(id) });
const Saved = Schema.Struct({
  body: Schema.Struct({
    record: Schema.Struct({
      msg: Schema.Struct({
        value: Schema.Struct({
          events: Schema.Array(Schema.Json),
        }),
      }),
    }),
  }),
});

const recheck = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults).recheck;
/** The next look at the steps' news, and turns for everything that follows from it. */
export const round = Effect.andThen(
  TestClock.adjust(recheck),
  Effect.promise(() => new Promise<void>((next) => setTimeout(next, 1))),
);
/** Runs this and closes what it opened. A step that waits for its answer is given a shutdown time, so the clock moves on meanwhile. */
export const visit = <A, E, R>(body: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    const exit = yield* Effect.exit(Effect.provideService(body, Scope.Scope, scope));
    yield* Effect.raceFirst(Scope.close(scope, exit), Effect.forever(round));
    return yield* exit;
  });
/** Looks until it is so. The clock moves on with each look, since a script reads what its steps said before a cut only at its next one. */
export const until = <E, R>(what: string, done: Effect.Effect<boolean, E, R>) =>
  Effect.gen(function* () {
    for (let n = 0; n < 2_000; n++) {
      if (yield* done) return;
      yield* round;
    }
    return yield* Effect.die(new Error("never " + what));
  });

export const lab = Effect.fnUntraced(function* (
  draw: { id: number; word: number; order: boolean },
  graph: Graph,
  /** Whether the first script also imports `spare` and has no step of it. */
  idle = false,
) {
  const f = yield* fixture(draw);
  const file = yield* fileOf;
  const computer = Computer.cases.project.make({ project: f.project, place: f.computer });
  yield* openWith({ file, computer, senders: [f.host], programs: [] }, () =>
    Effect.succeed(Context.empty()),
  ).pipe(Effect.scoped);
  yield* seed(file, f.ledger);
  const calls: Call[] = [];
  /** How many calls get an answer from now on. A call after those waits until its host is gone. */
  let answers = 0;
  const call = Effect.fnUntraced(function* (words: string) {
    const step = Context.getOption(yield* Effect.context<never>(), Program.Step);
    const process = yield* ProcessLedger.Recipient;
    calls.push({ process, step: Option.getOrUndefined(step)?.id, words });
    if (answers === 0) return yield* Effect.never;
    answers--;
    return words;
  });
  let revision = 0;
  /** Opens the project with this build, as `serve` does. */
  const open = Effect.fnUntraced(function* (
    build: Build = {},
    { use = true, member = false, pusher, stepRunner }: Options = {},
  ) {
    const prepared = yield* prepare<string>(
      {
        packs: [{ name: "story", files: filesOf(graph, idle, build), documents: [] }],
        hosts: [
          {
            admissions: [],
            install: () => Effect.succeed(Context.make(Echo, { contract: repeat, call })),
          },
        ],
      },
      limits([0], { project: f.project, computer: f.computer }),
    );
    const them = JSON.stringify([f.them]);
    const access = yield* setUp({
      file,
      computer,
      sender: f.host,
      approved: approve(
        [
          "[access]",
          'repository = "sample/one"',
          "roles = []",
          ...(pusher || stepRunner ? [] : ["relationships = []"]),
          'controls = { pause = "allow", resume = "allow", stop = "allow", kill = "allow" }',
          "[[access.rooms]]",
          'id = "desk"',
          'path = "/public/desk"',
          `read = ${them}`,
          `write = ${them}`,
          `use = ${use ? them : "[]"}`,
          ...(pusher
            ? [
                "[[access.relationships]]",
                `subject = "program:story/${pusher}"`,
                'relation = "pusher"',
                'object = "branches:sample/one/work/**"',
              ]
            : []),
          ...(stepRunner
            ? [
                "[[access.relationships]]",
                `subject = "program:story/${stepRunner}"`,
                'relation = "step_runner"',
                `object = "steps:story/${stepRunner}"`,
              ]
            : []),
        ].join("\n"),
        ++revision,
      ),
      installed: [...prepared.changes, ...bin.changes],
      faulty: prepared.faulty,
    });
    const senders = [member ? f.guest : f.host] as const;
    let host: ProjectHost | undefined;
    const runner = yield* openWith(
      {
        file,
        computer,
        access,
        senders,
        programs: [],
        admissions: prepared.admissions,
        startup: { installation: prepared.installation, grants: withoutActions },
      },
      (opened) => {
        host = opened;
        return prepared.install("here", opened).pipe(Effect.orDie);
      },
    );
    const { ledger } = host!;
    const { send } = yield* Effect.all({ send: SendDoor }).pipe(
      Effect.provide(Tree.layer({ project: f.project, computer: f.computer, senders })),
      Effect.provideService(Ledger, ledger),
    );
    const ask = Effect.provideService(SendDoor, send);
    const prompt = yield* Effect.cached(ask(runner.fabsh({}).prompt("/public/desk")));
    let typed = 0;
    /** Someone types this line at the desk. */
    const line = Effect.fnUntraced(function* (text: string) {
      const { line } = yield* prompt;
      return yield* ask(line(text, delivery(`${revision}-${typed++}`)));
    });
    /** The processes that the project ever started of this pack's programs, in their order, with how many events each one saved. */
    const jobs = Effect.gen(function* () {
      const found = [];
      for (const name of yield* Stream.runCollect(ledger.streams("processes/"))) {
        const rows = yield* read(ledger, name);
        for (const { type, body, position } of rows) {
          if (type !== "starting") continue;
          const { id, process, program } = Schema.decodeUnknownSync(Starting)(body);
          if (!program.startsWith(root)) continue;
          const over = rows.some((row) => row.type === "released" && Schema.is(Of(id))(row.body));
          const steps = published(yield* read(ledger, stream({ name: process, id })));
          const events = steps.flatMap(
            (row) => Schema.decodeUnknownSync(Saved)(row).body.record.msg.value.events,
          ).length;
          found.push({
            id,
            name: process,
            program: program.slice(root.length),
            over,
            events,
            position,
          });
        }
      }
      return found.toSorted((a, b) => a.position - b.position);
    });
    /** Takes the member's keys away, as the project's person does. */
    const revoke = Membership.make.pipe(
      Effect.provide(Identity.layer),
      Effect.provideService(RemoteLedger, ledger),
      Effect.flatMap((members) =>
        Effect.flatMap(
          Signed.make(Change.Revoked.make({ project: f.project, key: f.guest.key }), f.other),
          (signed) => members.submit(signed),
        ),
      ),
    );
    return { runner, line, jobs, revoke, prepared, startup: runner.startup! };
  });
  return {
    ...f,
    calls,
    open,
    answer: (n: number) => {
      answers = n;
    },
  };
});
