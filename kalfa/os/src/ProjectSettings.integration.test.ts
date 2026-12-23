// Ticket 4371 on an opened project: real SQLite, a real `kalfa.toml`, and the project's own `/etc/config`. C1, C3, C4 and C6.
// By hand in every law here: the member's `use` of `/etc` and `/packs`, which no approved file can give yet
// (https://github.com/kamp-us/tea-fabrika/issues/4432), and the prompt's `@config` and scripts, which a room does not name yet
// (https://github.com/kamp-us/tea-fabrika/issues/4156). So these laws prove the handover, not that a member can reach it today.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { valueText } from "@kalfa/fabsh";
import { EntryId, Ledger, Revision } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Context, Duration, Effect, Logger, Option, Predicate, Schema } from "effect";

import { approve, repository } from "./AccessFile.test-support.ts";
import * as config from "./fixtures/config.fab.ts";
import { configOf } from "./fixtures/config.ts";
import { SendDoor, Tree } from "./index.ts";
import { interpreter } from "./InstalledBindings.ts";
import { host } from "./MiniReceiver.ts";
import { delivery, disk, fileOf, seed } from "./node.test-support.ts";
import { bin, Computer, openWith, roomsOf, setUp } from "./node.ts";
import { native, script, version } from "./Pack.test-support.ts";
import { prepare, type ProjectPrograms, withoutActions } from "./Project.ts";
import { type ProjectPlace } from "./ProjectSetup.ts";
import { reader } from "./Read.ts";
import { read } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { draws, fixture } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 6 }) }, timeout: 60_000 };
const nameOf = Process.Name.make;
const seconds = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
/** Two values that no other draw of a run has, and neither is the declared default of 5 minutes. */
const values = { first: seconds(1, 99), second: seconds(100, 199), given: seconds(200, 299) };
const configVersion = version(7);
const blank = {
  args: {},
  inputs: {},
  events: {},
  outputs: {},
  startup: { actions: [] },
  needs: [],
};
const restart = ProcessLedger.restartAfter([10]);
const refusal = "The project has no accepted settings yet. Supply --reviewMaxAge.";

/** What the step was really given: which job's step, and the age in seconds. */
interface Heard {
  readonly step: string;
  readonly age: number;
  readonly at: "init" | "timer";
}
const asks = "args --reviewMaxAge = @config.reviewMaxAge";
/** Scripts with a step of their own, beside `land`: one that only names `@config`, and five that bring another script. */
const more = {
  plain: ["use @config", "from . use job", "job --age 5sec as b"],
  // Both ask `@config` for the age.
  calls: [
    "use @config",
    "from . use job, land",
    asks,
    "job --age $reviewMaxAge as b",
    "land --reviewMaxAge $reviewMaxAge as c",
  ],
  // Only the caller asks.
  hands: [
    "use @config",
    "from . use job, plain",
    asks,
    "job --age $reviewMaxAge as b",
    "plain as c",
  ],
  // Only the called script asks.
  leaves: [
    "use @config",
    "from . use job, land",
    "job --age 5sec as b",
    "land --reviewMaxAge 5sec as c",
  ],
  // It has another name for the role, and hands it to the called script as `@config`.
  lends: [
    "use @given",
    "from . use job, land",
    "job --age 5sec as b",
    "land --reviewMaxAge 5sec with { config: @given } as c",
  ],
  // It names a script that it never calls.
  holds: ["use @config", "from . use job, land", "job --age 5sec as b"],
};
/** One pack with a script that leaves its age to `@config`, and the step that gets it. */
const programsOf = (heard: Heard[], own = true): ProjectPrograms<ProjectPlace> => {
  const job = Program.make("job", { ...blank, args: { age: Schema.Duration } });
  const other = Program.make("other", blank);
  const fixed = Program.make("fixed", { ...blank, provides: [config.reviewMaxAge] });
  const most = { ...config.reviewMaxAge, operation: "most" };
  const limits = Program.make("limits", { ...blank, provides: [most] });
  // It tells its age again and again, also after a reopen, which runs no init a second time.
  const note = Effect.fnUntraced(function* (at: Heard["at"], age: Duration.Duration) {
    heard.push({
      step: (yield* ProcessLedger.Recipient)!,
      age: Duration.toSeconds(age),
      at,
    });
    yield* Process.startTimer("50 millis");
  });
  const files = [
    native("job", {
      declaration: job,
      implementation: Program.implement(job, {
        init: ({ args }) => note("init", args.age),
        timeout: (_, { args }) => note("timer", args.age),
        inputs: {},
      }),
    }),
    script(
      "land",
      "use @config\nfrom . use job\nargs --reviewMaxAge = @config.reviewMaxAge\njob --age $reviewMaxAge as b",
    ),
    native("other", {
      declaration: other,
      implementation: Program.implement(other, { inputs: {} }),
    }),
    // A second program that answers what `@config` answers.
    native("fixed", {
      declaration: fixed,
      implementation: Program.implement(fixed, { inputs: {} }),
    }),
    // A script that asks another role than `@config`, and the program that would answer it.
    native("limits", {
      declaration: limits,
      implementation: Program.implement(limits, { inputs: {} }),
    }),
    script(
      "limited",
      "use @quota\nfrom . use job\nargs --most = @quota.most\njob --age $most as b",
    ),
    ...Object.entries(more).map(([name, lines]) => script(name, lines.join("\n"))),
    // For an app without a config of its own: a program that offers the same answer, which nobody ever accepted.
    ...(own ? [] : [native("config", { ...config }, configVersion)]),
  ];
  return {
    packs: [{ name: "sample", files }],
    install: () => Effect.succeed(Context.empty()),
    ...(own && {
      config: configOf({
        version: configVersion,
        load: Effect.succeed({ ...config, version: configVersion }),
      }),
    }),
  };
};

/** A project's history on disk, with its programs in its tree and a member who may use them. */
const lab = Effect.fnUntraced(function* (
  draw: Parameters<typeof fixture>[0],
  programs: ProjectPrograms<ProjectPlace>,
) {
  const f = yield* fixture(draw);
  const file = yield* fileOf;
  const folder = dirname(file);
  const computer = Computer.cases.project.make({ project: f.project, place: f.computer });
  const place: ProjectPlace = {
    project: f.project,
    computer: f.computer,
    repository,
    settings: folder,
    git: join(folder, "repository.git"),
  };
  /** The project's own `kalfa.toml`, as `project configure` leaves it. */
  const set = (age: number) =>
    Effect.promise(async () => {
      await mkdir(join(folder, ".kalfa"), { recursive: true });
      await writeFile(
        join(folder, ".kalfa", "kalfa.toml"),
        `[delivery]\nreview-max-age = "${age} seconds"\n`,
      );
    });
  const loaded = yield* prepare(programs, { restart });
  // A project is opened once before it has members, which gives it its root.
  const { host: sender } = f;
  yield* openWith({ file, computer, programs: [], senders: [sender] }, () =>
    Effect.succeed(Context.empty()),
  ).pipe(Effect.scoped);
  return { ...f, sender, file, folder, computer, place, set, loaded };
});
type Lab = Effect.Success<ReturnType<typeof lab>>;

const rowsIn = (ledger: Ledger["Service"], stream: string) => read(ledger, stream);
/** Waits until a stream has the row, however long the project takes to write it. */
const until = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  stream: string,
  done: (rows: Effect.Success<ReturnType<typeof read>>) => boolean,
) {
  for (;;) {
    const rows = yield* rowsIn(ledger, stream);
    if (done(rows)) return rows;
    yield* ledger.wait(stream, rows.at(-1)?.revision ?? Revision.make(0));
  }
});
const ended = (rows: readonly { readonly type: string }[]) =>
  rows.some(({ type }) => type === "released");

/** The project opened for a member, joined as `host` joins it. */
const joined = Effect.fnUntraced(function* (f: Lab, source: string) {
  const rooms = roomsOf(f);
  const installation = yield* rooms.closed(
    f.loaded.withScripts({ interpreter: yield* interpreter, source }),
  );
  let ledger: Ledger["Service"] | undefined;
  const runner = yield* openWith(
    {
      file: f.file,
      computer: f.computer,
      programs: [],
      senders: [f.guest],
      startup: { installation, grants: withoutActions },
    },
    (host) => {
      ledger = host.ledger;
      rooms.follow(host.ledger);
      return Effect.succeed(Context.make(Tree, rooms.tree));
    },
  );
  const accepted = yield* f.loaded.answers(f.place);
  const reports = yield* runner.startup!.deploySource(source, accepted);
  const actual = (name: string) => reports.find((report) => report.name === name)?.actual;
  const wake = (name: string) => {
    const { id, room } = actual(name)!;
    const to = { name: nameOf(name), id, room, computer: f.computer.place };
    return runner.submit(to, delivery("wake-" + name), { _tag: "@wake" });
  };
  return { installation, ledger: ledger!, runner, accepted, reports, actual, wake };
});
/** That project with a room prompt, which knows `@config` and the pack's scripts. */
const opened = Effect.fnUntraced(function* (f: Lab, source: string) {
  const { installation, ledger, runner, accepted, reports, actual, wake } = yield* joined(
    f,
    source,
  );
  const { program, version, room, id } = actual("config")!;
  const to = { name: nameOf("config"), id, room, computer: f.computer.place };
  const { declaration } = installation.entries.get(program)!;
  const prompt = yield* runner
    .fabsh({
      top: (name) =>
        name === "config" ? { to, registration: program, version, declaration } : undefined,
      packs: new Map([["sample", installation.packs[0]!]]),
      script: ({ name }) =>
        Effect.succeed(installation.entries.get("/packs/sample/" + name)!.declaration),
    })
    .prompt("/public");
  const typed = Effect.fnUntraced(function* (line: string) {
    expect(yield* prompt.line(line), line).toMatchObject({ _tag: "accepted" });
  });
  for (const line of ["from /packs/sample use land", "from /bin use help"])
    expect(yield* prompt.line(line)).toEqual({ _tag: "local" });
  /** The process that the prompt's newest line started. */
  const started = Effect.gen(function* () {
    const sent = (yield* runner.find()).filter((row) => row.to.name.startsWith("rooms/")).at(-1)!;
    yield* until(ledger, "os/steps", (rows) =>
      rows.some(({ body }) => JSON.stringify(body).includes(sent.send.local)),
    );
    const step = yield* Effect.repeat(runner.step(sent.send), { until: Predicate.isNotUndefined });
    if (step?.result._tag !== "started") return yield* Effect.die(step);
    return { ...step.result.to, owner: sent.to.id! };
  });
  /** What `help` ends with, typed at the prompt as a person types it. */
  const help = Effect.fnUntraced(function* (process: string) {
    yield* typed(`help --process ${process}`);
    const { owner, ...to } = yield* started;
    yield* until(ledger, ProcessLedger.streamOf(to.name), ended);
    const seen = yield* ledger
      .transaction((tx) => ({
        read: ProcessLedger.publications(tx, {
          ...to,
          owner,
          program: inspector,
          version: bin.versions.get(inspector)!,
        }),
      }))
      .pipe(Effect.flatMap(({ read }) => read));
    return Option.getOrThrow(seen).events.map(({ event }) => event);
  });
  return {
    ledger,
    startup: runner.startup!,
    reports,
    accepted,
    typed,
    started,
    help,
    wake,
  };
});
const inside = (f: Lab) =>
  Effect.provideService(SendDoor, SendDoor.bound(f.project, f.computer.place, [f.guest]));
const began = (heard: readonly Heard[]) => heard.filter(({ at }) => at === "init");
const steady = (heard: readonly Heard[], count: number) =>
  Effect.repeat(Effect.sleep(20), { until: () => began(heard).length >= count }).pipe(
    Effect.timeoutOrElse({
      duration: "30 seconds",
      orElse: () => Effect.die(new Error(`${began(heard).length} of ${count} steps began`)),
    }),
  );
/** The project's tree and its member's rights, written before the project first opens. */
const byHand = Effect.fnUntraced(function* (f: Lab) {
  for (const change of [...f.loaded.changes, ...bin.changes]) yield* f.change(change);
  for (const room of ["etc", "packs"]) yield* f.grant(room, "user", f.them);
  yield* seed(f.file, f.ledger);
});
const inspector = bin.programs.find((each) => Program.binding(each).name === "/bin/help")!;
const start = (...jobs: readonly string[]) =>
  [
    "from . use config",
    "summon config as config",
    "from /packs/sample use land",
    ...jobs.map((job) => `summon land as ${job}`),
  ].join("\n") + "\n";

// C1. Plant: hand over the declared default. C3. Plant: read the default before looking at the line.
it.live.prop(
  "C1 and C3 property: a member's job that leaves its age out runs its step with the project's value, a value on the line wins and saves no default, and help says where each came from",
  { ...draws, ...values },
  ({ first, given, ...draw }) =>
    Effect.gen(function* () {
      const heard: Heard[] = [];
      const f = yield* lab(draw, programsOf(heard));
      yield* byHand(f);
      yield* f.set(first);
      yield* Effect.gen(function* () {
        const { ledger, reports, typed, started, help, wake } = yield* opened(f, start("file"));
        expect(reports.map(({ status }) => status)).toEqual(["started", "started"]);
        yield* typed("land with { config: @config } as left");
        const left = yield* started;
        yield* steady(heard, 1);
        yield* typed(`land --reviewMaxAge ${given}sec with { config: @config } as said`);
        const said = yield* started;
        yield* steady(heard, 2);
        expect((yield* wake("file"))._tag).toBe("accepted");
        yield* steady(heard, 3);
        // The value as the step holds it, not as the job saved it.
        expect(began(heard).map(({ age }) => age)).toEqual([first, given, first]);
        const defaults = (yield* rowsIn(ledger, "os/defaults")).map(({ body }) => body);
        const file = reports.find(({ name }) => name === "file")!.actual!;
        expect(defaults).toMatchObject(
          [left.id, file.id].map((id) => ({
            request: { from: { id }, arg: "reviewMaxAge", version: configVersion },
            answer: { _tag: "Millis", value: first * 1000 },
            source: "project file",
          })),
        );
        // A job of the start file has the name that its line gave it. One from a room has the name that the room saved.
        for (const [process, age, source] of [
          ["file", first, "@config · project file at launch"],
          [JSON.stringify(left.name), first, "@config · project file at launch"],
          [JSON.stringify(said.name), given, "given at launch"],
        ] as const) {
          const value = valueText(Duration.seconds(age));
          expect(yield* help(process), process).toMatchObject([
            { name: "described", data: { args: [{ name: "reviewMaxAge", value, source }] } },
          ]);
        }
      }).pipe(inside(f), Effect.scoped);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

// C1 over the joining that `project serve` runs, where the member wakes the job by hand. Plant: leave the project's rooms out of what
// the installer answers, or let them stay on the closed file.
it.live.prop(
  "C1 property: a start file's script job on the host that project serve opens runs its step with the project's value",
  { ...draws, ...values },
  ({ first, second: _second, given: _given, ...draw }) =>
    Effect.gen(function* () {
      const heard: Heard[] = [];
      const f = yield* lab(draw, programsOf(heard));
      yield* seed(f.file, f.ledger);
      yield* f.set(first);
      const rules = [
        "[access]",
        `repository = "${f.place.repository}"`,
        "roles = []",
        "rooms = []",
        "relationships = []",
        "[access.controls]",
        ...["pause", "resume", "stop", "kill"].map((control) => control + ' = "allow"'),
      ].join("\n");
      const access = yield* setUp({
        file: f.file,
        computer: f.computer,
        sender: f.host,
        approved: approve(rules + "\n"),
        installed: [...f.loaded.changes, ...bin.changes],
      });
      // After the setup, which refuses a right that its file cannot name.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const ledger = yield* disk(f.file);
          for (const room of ["etc", "packs"]) yield* f.grant(room, "user", f.them);
          const granted = (yield* read(f.ledger, Permissions.STREAM)).slice(-2);
          expect(granted).toHaveLength(2);
          for (const { stream, id, type, body, metadata } of granted)
            yield* ledger.append(stream, id, { type, body, metadata });
        }),
      );
      yield* Effect.gen(function* () {
        const source = start("file");
        const { ledger, startup } = yield* host(f.computer, f.host, f.folder, {
          prepared: f.loaded,
          place: f.place,
          access,
          source,
        });
        const reports = yield* startup!.deploySource(source, yield* f.loaded.answers(f.place));
        expect(reports.map(({ status }) => status)).toEqual(["started", "started"]);
        const { id, room } = reports[1]!.actual!;
        const chain = [f.guest] as const;
        const { runner } = yield* stamped(Context.make(Ledger, ledger), chain);
        const scripts = yield* f.loaded
          .withScripts({ interpreter: yield* interpreter, source })
          .pipe(
            Effect.provideService(Ledger, ledger),
            Effect.provideService(Tree, reader(ledger, f.project, f.computer.place, chain)),
          );
        const sent = yield* commands(
          runner,
          f.computer,
          chain,
          scripts.programs,
          Process.Id.make(crypto.randomUUID()),
        )
          .submit(
            { name: nameOf("file"), id, room, computer: f.computer.place },
            delivery("wake"),
            { _tag: "@wake" },
          )
          .pipe(
            Effect.provideService(SendDoor, SendDoor.bound(f.project, f.computer.place, chain)),
          );
        expect(sent).toMatchObject({ _tag: "accepted" });
        yield* steady(heard, 1);
        expect(began(heard).map(({ age }) => age)).toEqual([first]);
      }).pipe(Effect.scoped);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

// C4. Plant: hand over an empty list of answers. Fixed words: they are the lines of 4341.
it.live.prop(
  "C4 property: in an app without a config a job that leaves its age out is refused in the known words, and no step starts",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const heard: Heard[] = [];
      const logged: unknown[] = [];
      const log = Logger.make(({ message }) => void logged.push(message));
      const f = yield* lab(draw, programsOf(heard, false));
      yield* byHand(f);
      expect(yield* f.loaded.answers(f.place)).toBe(undefined);
      yield* Effect.gen(function* () {
        const { ledger, reports, typed, started, wake } = yield* opened(
          f,
          start("file").replace("from . use config", "from /packs/sample use config"),
        );
        expect(reports.map(({ status }) => status)).toEqual(["started", "started"]);
        yield* typed("land with { config: @config } as left");
        const left = yield* started;
        yield* until(ledger, ProcessLedger.streamOf(left.name), ended);
        yield* wake("file");
        yield* until(ledger, ProcessLedger.streamOf(nameOf("file")), ended);
        expect(logged.flat().filter((line) => line === refusal)).toHaveLength(2);
        expect(heard).toEqual([]);
        expect(yield* rowsIn(ledger, "os/defaults")).toEqual([]);
        const [activated] = (yield* rowsIn(ledger, "os/startup")).filter(
          ({ type }) => type === "activated",
        );
        expect(activated?.body).not.toHaveProperty("record.answers");
      }).pipe(inside(f), Effect.scoped, Effect.provide(Logger.layer([log])));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

// C6. Plant: read the setting again at each life of a job. One order of events: start, stop, change, reopen.
it.live.prop(
  "C6 property: after a changed setting and a reopen an old job keeps its age and a new one gets the new age, and an accepted request cannot change its settings",
  { ...draws, ...values },
  ({ first, second, given: _given, ...draw }) =>
    Effect.gen(function* () {
      const heard: Heard[] = [];
      const f = yield* lab(draw, programsOf(heard));
      yield* byHand(f);
      yield* f.set(first);
      const old = yield* Effect.gen(function* () {
        const { reports, wake } = yield* opened(f, start("one"));
        expect(reports.map(({ status }) => status)).toEqual(["started", "started"]);
        yield* wake("one");
        yield* steady(heard, 1);
        return reports[1]!.actual!.id;
      }).pipe(inside(f), Effect.scoped);
      const [{ step }] = heard as [Heard];
      heard.length = 0;
      yield* f.set(second);
      yield* Effect.gen(function* () {
        const source = start("one", "two");
        const { ledger, startup, reports, wake, accepted, help } = yield* opened(f, source);
        expect(reports.map(({ name, status }) => [name, status])).toEqual([
          ["config", "running"],
          ["one", "running"],
          ["two", "started"],
        ]);
        expect(reports[1]!.actual!.id).toBe(old);
        yield* wake("two");
        yield* steady(heard, 1);
        // What a person reads about the old job is what it took then, not what the project says now.
        const age = (seconds: number) => valueText(Duration.seconds(seconds));
        for (const [process, seconds] of [
          ["one", first],
          ["two", second],
        ] as const)
          expect(yield* help(process), process).toMatchObject([
            {
              data: { args: [{ value: age(seconds), source: "@config · project file at launch" }] },
            },
          ]);
        // The old job's step is the same process, and it still holds the first value.
        while (!heard.some((one) => one.step === step)) yield* Effect.sleep(20);
        const ages = (mine: boolean) =>
          new Set(heard.filter((one) => (one.step === step) === mine).map(({ age }) => age));
        expect([ages(true), ages(false)]).toEqual([new Set([first]), new Set([second])]);
        expect((yield* rowsIn(ledger, "os/defaults")).map(({ body }) => body)).toMatchObject(
          [first, second].map((age) => ({ answer: { _tag: "Millis", value: age * 1000 } })),
        );
        const file = { request: EntryId.make("again"), deploy: "again", source };
        const once = yield* startup.deploy({ ...file, answers: accepted! });
        yield* f.set(first);
        const changed = yield* f.loaded.answers(f.place);
        const error = yield* Effect.flip(startup.deploy({ ...file, answers: changed! }));
        expect(error).toMatchObject({ reason: "conflict" });
        expect(yield* startup.deploy({ ...file, answers: accepted! })).toEqual(once);
      }).pipe(inside(f), Effect.scoped);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

const named = "summon config as config";
const renamed = "summon config as settings";
const taken = "summon other as config";
const summon = (name: string, bound = "") => `summon land${bound} as ${name}`;
const bound = " with { config: @settings }";
/** A start file whose jobs run `land`. An app without a config of its own accepts no answers, so there each line gives the age. */
const file = (own: boolean, age: number, ...lines: readonly string[]) =>
  [
    `from ${own ? "." : "/packs/sample"} use config`,
    "from /packs/sample use land, other",
    ...lines.map((line) => (own ? line : line.replace(" land", ` land --reviewMaxAge ${age}sec`))),
  ].join("\n");
const told = ({ reports }: Effect.Success<ReturnType<typeof joined>>) =>
  reports.map(({ line, status, reason }) => [
    line.replace(/ --reviewMaxAge \d+sec/u, ""),
    status,
    ...(reason ? [reason] : []),
  ]);
const nobody =
  'Nobody supplies the role "config". Add a summon line for @config or bind it with "with".';

// C10. Plant: name the scripts' roles from the start file alone.
it.live.prop(
  "C10 property: in a project that never had the name config, a script's line without it is refused by that name, and a line that chooses another one starts",
  { ...draws, ...values },
  ({ first, given, second: _second, ...draw }) =>
    Effect.gen(function* () {
      // A project with a config of its own, and one whose pack brings it.
      for (const own of [true, false])
        for (const lines of [[], [renamed, summon("chosen", bound)]]) {
          const f = yield* lab(draw, programsOf([], own));
          yield* byHand(f);
          yield* f.set(first);
          const project = joined(f, file(own, given, summon("new"), ...lines));
          expect(told(yield* project.pipe(inside(f), Effect.scoped))).toEqual([
            [summon("new"), "refused", nobody],
            ...lines.map((line) => [line, "started"]),
          ]);
        }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

// C16. Plant: look only for a program that has the project's own answers.
it.live(
  "C16: a line that nobody supplies a role for is refused by that role, whichever program would answer it",
  () =>
    Effect.gen(function* () {
      for (const own of [true, false]) {
        const f = yield* lab({ id: 0, word: 0, order: false }, programsOf([], own));
        yield* byHand(f);
        const line = "summon limited as new";
        const project = joined(f, `from /packs/sample use limited\n${line}`);
        expect(told(yield* project.pipe(inside(f), Effect.scoped))).toEqual([
          [line, "refused", nobody.replaceAll("config", "quota")],
        ]);
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth.timeout,
);

/** The start file's lines before and after a person changes it, while `old` runs, and what a person reads of the others. */
const changes = [
  {
    before: [named],
    after: [],
    bound: "",
    read: [],
    why: nobody,
    gone: [named],
    back: ["started"],
  },
  {
    before: [named],
    after: [renamed],
    bound: "",
    read: [[renamed, "started"]],
    why: nobody,
    gone: [named],
    back: ["started"],
  },
  // The process that holds the name keeps it, whatever the line says now. So a new job gets that one.
  {
    before: [named],
    after: [taken],
    bound: "",
    read: [[taken, "changed"]],
    why: undefined,
    gone: [],
    back: ["running"],
  },
  {
    before: [renamed],
    after: [taken],
    bound,
    read: [[taken, "started"]],
    why: 'Role "config" of this script means one program, and @config is not it. What differs: program.',
    gone: [renamed],
    back: ["refused", nobody],
  },
];
// C11. Plant: forget what the project's processes hold.
it.live.prop(
  "C11 property: a start file that no longer names a script's config leaves its running job at work, and so does the line put back",
  { ...draws, ...values },
  ({ first, given, second: _second, ...draw }) =>
    Effect.gen(function* () {
      for (const own of [true, false])
        for (const { before, after, bound, read, why, gone, back } of changes) {
          const heard: Heard[] = [];
          const f = yield* lab(draw, programsOf(heard, own));
          yield* byHand(f);
          yield* f.set(first);
          const old = summon("old", bound);
          yield* Effect.gen(function* () {
            const project = yield* joined(f, file(own, given, ...before, old));
            expect(told(project)).toEqual([...before, old].map((line) => [line, "started"]));
            yield* project.wake("old");
            yield* steady(heard, 1);
          }).pipe(inside(f), Effect.scoped);
          const [{ step }] = heard as [Heard];
          const ticks = Effect.gen(function* () {
            heard.length = 0;
            yield* Effect.repeat(Effect.sleep(20), {
              until: () => heard.filter((one) => one.step === step).length > 1,
            }).pipe(
              Effect.timeoutOrElse({
                duration: "10 seconds",
                orElse: () =>
                  Effect.die(new Error(`the job stopped: ${JSON.stringify({ own, after })}`)),
              }),
            );
          });
          yield* Effect.gen(function* () {
            const project = yield* joined(f, file(own, given, ...after, old, summon("new")));
            yield* ticks;
            expect(told(project)).toEqual([
              ...read,
              [old, "running"],
              [summon("new"), ...(why ? ["refused", why] : ["started"])],
              ...gone.map((line) => [line, "removed"]),
            ]);
          }).pipe(inside(f), Effect.scoped);
          yield* Effect.gen(function* () {
            const project = yield* joined(f, file(own, given, ...before, old, summon("new")));
            yield* ticks;
            expect(told(project).slice(0, 3)).toEqual([
              ...[...before, old].map((line) => [line, "running"]),
              [summon("new"), ...back],
            ]);
          }).pipe(inside(f), Effect.scoped);
        }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { ...depth, timeout: 120_000 },
);

// C13. Plant: forget the names that the project started earlier.
it.live.prop(
  "C13 property: a name that the project started earlier keeps its process for a script's new line, also when the start file gives the name to another program",
  { ...draws, ...values },
  ({ first, given, second: _second, ...draw }) =>
    Effect.gen(function* () {
      for (const own of [true, false]) {
        const f = yield* lab(draw, programsOf([], own));
        yield* byHand(f);
        yield* f.set(first);
        const reports = (...lines: readonly string[]) =>
          joined(f, file(own, given, ...lines)).pipe(Effect.map(told), inside(f), Effect.scoped);
        expect(yield* reports(named)).toEqual([[named, "started"]]);
        expect(yield* reports(taken, summon("new"))).toEqual([
          [taken, "changed"],
          [summon("new"), "started"],
        ]);
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

/** A job of one of the pack's scripts. A line says the age when no accepted answer can fill it. */
const jobOf = (script: string, name: string, age: number | undefined, bound = "") =>
  `summon ${script}${age !== undefined && /land|calls|hands/u.test(script) ? ` --reviewMaxAge ${age}sec` : ""}${bound} as ${name}`;
/** A start file that brings only what its lines start: a script that cannot load would have its import refused. */
const fileOfJobs = (own: boolean, ...lines: readonly string[]) => {
  const started = lines.map((line) => line.split(" ")[1]!).filter((name) => name !== "config");
  return [
    `from ${own ? "." : "/packs/sample"} use config`,
    `from /packs/sample use ${[...new Set(started)].join(", ")}`,
    ...lines,
  ].join("\n");
};
const urgent = "summon fixed as urgent";
/** Opens the project with these lines, and says what a person reads. The jobs in `steps` must be at work meanwhile. */
const working = Effect.fnUntraced(function* (
  f: Lab,
  own: boolean,
  heard: Heard[],
  steps: ReadonlyMap<string, string>,
  lines: readonly string[],
) {
  return yield* Effect.gen(function* () {
    const project = yield* joined(f, fileOfJobs(own, ...lines));
    heard.length = 0;
    const quiet = () =>
      [...steps].flatMap(([name, step]) =>
        heard.filter((one) => one.step === step).length > 1 ? [] : [name],
      );
    yield* Effect.repeat(Effect.sleep(20), { until: () => quiet().length === 0 }).pipe(
      Effect.timeoutOption("10 seconds"),
    );
    console.log(
      "SEEN",
      JSON.stringify([quiet(), project.reports.map((r) => [r.line, r.status, r.reason])]),
    );
    return { quiet: quiet(), told: project.reports.map(({ line, status }) => [line, status]) };
  }).pipe(inside(f), Effect.scoped);
});
/** Opens a new project with these lines, and wakes each job. The answer is the step of each. */
const begun = Effect.fnUntraced(function* (
  f: Lab,
  own: boolean,
  heard: Heard[],
  lines: readonly string[],
  jobs: readonly string[],
) {
  const steps = new Map<string, string>();
  yield* Effect.gen(function* () {
    const project = yield* joined(f, fileOfJobs(own, ...lines));
    expect(project.reports.map(({ line, status }) => [line, status])).toEqual(
      lines.map((line) => [line, "started"]),
    );
    for (const job of jobs) {
      yield* project.wake(job);
      yield* steady(heard, steps.size + 1);
      steps.set(job, began(heard)[steps.size]!.step);
    }
  }).pipe(inside(f), Effect.scoped);
  return steps;
});
const scripts = Arbitrary.schema(
  Schema.Literals(["land", "plain", "calls", "hands", "leaves", "holds"]),
);

// C14. Plant: let the program that one job chose count for every script.
it.live.prop(
  "C14 property: a role that one job chose for itself means the same as before for every other job and every new line",
  {
    ...draws,
    ...values,
    own: Arbitrary.schema(Schema.Boolean),
    one: scripts,
    two: scripts,
    later: Arbitrary.schema(Schema.Boolean),
  },
  ({ first, given, own, one, two, later, second: _second, ...draw }) =>
    Effect.gen(function* () {
      // Two jobs of one script that only names the role, in both orders, and then the drawn scripts.
      const cases = [
        ["plain", "plain", true],
        ["plain", "plain", false],
        [one, two, later],
      ] as const;
      for (const [one, two, later] of cases) {
        const heard: Heard[] = [];
        const f = yield* lab(draw, programsOf(heard, own));
        yield* byHand(f);
        yield* f.set(first);
        const age = own ? undefined : given;
        const normal = jobOf(one, "normal", age);
        const chosen = jobOf(two, "t8", given, " with { config: @urgent }");
        const lines = [named, urgent, ...(later ? [normal, chosen] : [chosen, normal])];
        const steps = yield* begun(f, own, heard, lines, ["normal", "t8"]);
        const running = lines.map((line) => [line, "running"]);
        expect(yield* working(f, own, heard, steps, lines)).toEqual({ quiet: [], told: running });
        const fresh = [jobOf(one, "new", age), jobOf(two, "newer", age)];
        expect(yield* working(f, own, heard, steps, [...lines, ...fresh])).toEqual({
          quiet: [],
          told: [...running, ...fresh.map((line) => [line, "started"])],
        });
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { ...depth, timeout: 120_000 },
);

const bringing = Arbitrary.schema(
  Schema.Literals(["land", "plain", "calls", "hands", "leaves", "holds", "lends"]),
);
const chooses = (script: string, provider: string) =>
  ` with { ${script === "lends" ? "given" : "config"}: @${provider} }`;

// C15. Plants: forget what a running job chose; leave out a called script that does not load by itself; ask that a script and its caller
// mean one program.
it.live.prop(
  "C15 property: jobs that each chose another program for a role stay at work when the project gives the role's name to a program that cannot answer, also when their scripts bring other scripts",
  { ...draws, ...values, own: Arbitrary.schema(Schema.Boolean), one: bringing, two: bringing },
  ({ first, given, own, one, two, second: _second, ...draw }) =>
    Effect.gen(function* () {
      // Two scripts that call the one that asks, under the role's name and under another, and then the drawn scripts.
      const cases = [
        ["lends", "calls"],
        [one, two],
      ] as const;
      for (const [one, two] of cases) {
        const heard: Heard[] = [];
        const f = yield* lab(draw, programsOf(heard, own));
        yield* byHand(f);
        yield* f.set(first);
        const jobs = [
          jobOf(one, "old", own ? undefined : given, chooses(one, "settings")),
          jobOf(two, "t8", given, chooses(two, "urgent")),
        ];
        const steps = yield* begun(f, own, heard, [renamed, urgent, ...jobs], ["old", "t8"]);
        const running = [urgent, ...jobs].map((line) => [line, "running"]);
        expect(yield* working(f, own, heard, steps, [taken, urgent, ...jobs])).toEqual({
          quiet: [],
          told: [[taken, "started"], ...running, [renamed, "removed"]],
        });
        // A new line gets the program that has the name now, also when a running job's script calls the same script for another one.
        const back = [renamed, taken, urgent, ...jobs];
        const fresh = jobOf("plain", "new", undefined);
        expect(yield* working(f, own, heard, steps, [...back, fresh])).toEqual({
          quiet: [],
          told: [[renamed, "running"], [taken, "running"], ...running, [fresh, "started"]],
        });
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { ...depth, timeout: 120_000 },
);
