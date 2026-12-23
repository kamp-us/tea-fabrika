// The laws of ticket 4561: a script loads with no program for its roles, and a job uses the programs its own start saved.
import { expect, it } from "@effect/vitest";
import { type Entry, StorageFailed, type Transaction } from "@kalfa/ledger";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Effect, Exit, Logger, Option, Redacted, Result, Schema } from "effect";
import { TestClock } from "effect/testing";

import type { Answers } from "./Defaults.ts";
import { Script } from "./index.ts";
import { version } from "./Pack.test-support.ts";
import { read } from "./Send.test-support.ts";
import { drive, type Job } from "./ServiceBinding.test-support.ts";
import { StartupFailed } from "./Start.ts";
import { until } from "./StartActs.test-support.ts";
import { key, lab, name, type Part, stop } from "./Startup.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

type Lab = Effect.Success<ReturnType<typeof lab>>;
const pack = "/packs/fabrika/";
const urgent = pack + "tickets/providers/urgent";
const imports = `from . use config
from /packs/fabrika use land, split, over, follow, hears, calls, listener
from /packs/fabrika/tickets/providers use urgent, local
`;
const answer = (program: string, at: number, seconds: number): Answers[number] => ({
  program,
  operation: "maxAge",
  version: version(at),
  answer: { _tag: "Millis", value: seconds * 1000 },
  source: "project file",
});
/** What a step of a started job was given, as its own start says it. */
const givenTo = Effect.fnUntraced(function* (f: Lab, job: Pick<Job, "id">, slot: number) {
  const rows = read(f.ledger, ProcessLedger.streamOf(Script.childName(job.id, slot)));
  yield* until(Effect.map(rows, (all) => all.length > 0));
  return ((yield* rows)[0]!.body as { args?: unknown }).args;
});
/** What a saved turn of a job answered: the word, whose it was, and that a line took it. */
const Taken = Schema.Struct({
  record: Schema.Struct({
    msg: Schema.Struct({
      value: Schema.Struct({
        writes: Schema.Struct({
          script: Schema.Struct({
            choice: Schema.Struct({
              trigger: Schema.Struct({
                source: Schema.String,
                event: Schema.Union([
                  Schema.TaggedStruct("ended", {}),
                  Schema.Struct({ name: Schema.String }),
                ]),
              }),
              branches: Schema.NonEmptyArray(Schema.Struct({ branch: Schema.Literal("take") })),
            }),
          }),
        }),
      }),
    }),
  }),
});
const age = (seconds: number) => ({ age: { _tag: "Millis", value: seconds * 1000 } });
const shuffled = <A>(items: readonly A[], by: readonly number[]) =>
  items
    .map((item, i) => ({ item, at: by[i % by.length]! }))
    .sort((a, b) => a.at - b.at)
    .map(({ item }) => item);
const order = Arbitrary.array(
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 99 }))),
  { minLength: 9, maxLength: 9 },
);

const picks = ["none", "config", "quota"] as const;
/** Every way a start line can choose the two roles of `split`: each by its name, or by a `with` to either process. */
const choices = picks.flatMap((config) => picks.map((quota) => ({ config, quota })));
// Plants: take a role's program from the script and not from the launch; take it from the launch of another job of the script.
it.effect.prop(
  "R1 property: every job of one script asks the programs its own start line chose for its two roles, in any order of the lines, also when it first wakes after a reopen, a changed file or a file without its programs",
  { ...draws, order, awake: order },
  ({ id, order, awake }) =>
    Effect.gen(function* () {
      const f = yield* lab(id, 0, "default");
      const d = yield* drive(f);
      const seconds = { config: 10 + id, quota: 200 + id };
      const answers = [answer("/etc/config", 1, seconds.config), answer(urgent, 3, seconds.quota)];
      const providers = ["summon config as config", "summon urgent as quota"];
      const jobs = choices.map(({ config, quota }, i) => {
        const bound = Object.entries({ config, quota })
          .filter(([, by]) => by !== "none")
          .map(([role, by]) => `${role}: @${by}`);
        return {
          name: "job" + i,
          line: `summon split ${bound.length ? `with { ${bound.join(", ")} } ` : ""}as job${i}`,
          expected: [
            seconds[config === "none" ? "config" : config],
            seconds[quota === "none" ? "quota" : quota],
          ],
        };
      });
      const lines = (...lines: string[]) => imports + lines.join("\n");
      const all = lines(...providers, ...shuffled(jobs, order).map(({ line }) => line));
      const first = yield* d.deploy(all, answers);
      expect(first.map(({ status }) => status)).toEqual(Array(11).fill("started"));
      const starts = new Map(first.map((report) => [String(report.name), report.actual!]));
      const check = Effect.fnUntraced(function* (some: typeof jobs) {
        for (const { name, expected, line } of some) {
          const job = starts.get(name)!;
          expect(yield* d.woken(job), line).toBe("started");
          for (const [slot, seconds] of expected.entries())
            expect(yield* givenTo(f, job, slot), line).toEqual(age(seconds));
        }
      });
      const [early, late] = [0, 1].map((n) => jobs.filter((_, i) => awake[i]! % 2 === n));
      yield* check(early!);
      yield* d.reopen;
      const again = yield* d.deploy(all, answers);
      expect(again.map(({ status }) => status)).toEqual(Array(11).fill("running"));
      // Another file gives `@quota` to a program that cannot answer, and has no `@config`. Both processes run on.
      const [other, fresh] = yield* d.deploy(
        lines("summon local as quota", "summon split as fresh"),
        answers,
      );
      expect(other).toMatchObject({ status: "changed" });
      expect(fresh).toMatchObject({
        status: "refused",
        reason:
          'Nobody supplies the role "config". Add a summon line for @config or bind it with "with".',
      });
      yield* d.reopen;
      yield* check(late!);
      const rest = yield* d.deploy(all, answers);
      expect(rest.map(({ status }) => status)).toEqual(Array(11).fill("running"));
    }).pipe(Effect.scoped),
  depth,
);

/** Lines that must not start, with why. `config` runs with an accepted answer, `spare` can answer and has none, `poor` answers nothing. */
const refusals = [
  ["land with { config: @poor }", "@poor does not answer maxAge, so --age cannot ask for it."],
  [
    "land --age 45sec with { config: @poor }",
    "@poor does not answer maxAge, so --age cannot ask for it.",
  ],
  ["over with { config: @poor }", "@poor does not answer maxAge, so --age cannot ask for it."],
  ["split", "@quota does not answer maxAge, so --limit cannot ask for it."],
  [
    "split with { quota: @spare }",
    "@spare has no accepted answer for maxAge, so --limit cannot ask it. Supply --limit.",
  ],
  [
    "land with { config: @spare }",
    "@spare has no accepted answer for maxAge, so --age cannot ask it. Supply --age.",
  ],
  [
    "over with { config: @spare }",
    "@spare has no accepted answer for maxAge, so --age of l cannot ask it.",
  ],
] as const;
// Plants: check the needs only of a role that a `with` fills; leave a default's check out of the start line; leave the accepted answer out; check only a program that differs from an earlier one.
it.effect.prop(
  "R2 property: a line whose program cannot answer, has no accepted answer or lacks a need is refused before it starts, by its role or its choice, and the lines beside it start",
  { ...draws, order },
  ({ id, order }) =>
    Effect.gen(function* () {
      const f = yield* lab(id, 0, "default");
      const d = yield* drive(f);
      const bad = shuffled(refusals, order);
      const reports = yield* d.deploy(
        [
          imports + "summon config as config",
          "summon urgent as spare",
          "summon local as poor",
          "summon local as quota",
          "summon local as provider",
          ...bad.map(([line], i) => `summon ${line} as bad${i}`),
          "summon follow --age 30sec with { provider: @config } as need",
          "summon follow --age 30sec as unnamed",
          "summon land as good",
          "summon land --age 45sec with { config: @spare } as given",
          "summon split --limit 45sec with { quota: @spare } as half",
        ].join("\n"),
        [answer("/etc/config", 1, 10 + id)],
      );
      const of = (name: string) => reports.find((report) => report.name === name)!;
      for (const [i, [line, reason]] of bad.entries())
        expect(of("bad" + i), line).toMatchObject({ status: "refused", reason });
      // By its choice, and by a role that its line does not name.
      for (const [need, by] of [
        ["need", "config"],
        ["unnamed", "provider"],
      ] as const) {
        expect(of(need), need).toMatchObject({ status: "refused" });
        for (const word of ["provider", "watch", "@" + by])
          expect(of(need).reason, need).toContain(word);
      }
      for (const good of ["good", "given", "half"])
        expect(of(good), good).toMatchObject({ status: "started" });
      for (const refused of [...bad.keys()].map((i) => "bad" + i).concat("need", "unnamed"))
        expect(yield* read(f.ledger, ProcessLedger.streamOf(name(refused))), refused).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: start the job and listen to no process it was given; listen to the start file's own `config` whatever the `with` says.
it.effect.prop(
  "R3 property: a script with a line to its role, and one that calls it, start, and the line in each hears the end of the very process its own start line chose, and of no other",
  draws,
  ({ id, order }) =>
    Effect.gen(function* () {
      const f = yield* lab(id, 0, "default");
      const d = yield* drive(f);
      const jobLines = [
        "summon hears as own",
        "summon calls as called",
        "summon hears with { config: @spare } as chosen",
        "summon land as good",
      ];
      const reports = yield* d.deploy(
        [
          imports + "summon config as config",
          "summon urgent as spare",
          ...(order ? jobLines : jobLines.toReversed()),
        ].join("\n"),
        [answer("/etc/config", 1, 10 + id)],
      );
      expect(reports.map(({ status }) => status)).toEqual(Array(6).fill("started"));
      const of = (job: string) => reports.find((report) => report.name === job)!.actual!;
      expect(yield* d.woken(of("good"))).toBe("started");
      /** The words that the lines of this runner took, and the process that said each. */
      const took = ({ name, id }: Pick<Job, "name" | "id">) =>
        Effect.map(read(f.ledger, "journal/" + name + "#" + id), (rows) =>
          rows.flatMap(({ body }) =>
            Option.toArray(Schema.decodeUnknownOption(Taken)(body)).map(({ record }) => {
              const { source, event } = record.msg.value.writes.script.choice.trigger;
              return [source, "_tag" in event ? event._tag : event.name];
            }),
          ),
        );
      const jobs = ["own", "called", "chosen"];
      // The steps run first, so the lines are there.
      for (const job of jobs) expect(yield* d.woken(of(job)), job).toBe("started");
      const below = Script.childName(of("called").id, 0);
      const facts = yield* f.ledger.transaction((tx) => ProcessLedger.registration(tx, below));
      const inner = { name: below, id: Result.getOrThrow(facts).holder!.id };
      expect(yield* d.woken(inner)).toBe("started");
      const ends = order ? (["spare", "config"] as const) : (["config", "spare"] as const);
      const lines = {
        spare: [[of("chosen"), of("spare").id, "ended"]],
        config: [
          [of("own"), of("config").id, "ended"],
          [inner, of("config").id, "ended"],
        ],
      } as const;
      const over: string[] = [];
      for (const end of ends) {
        yield* stop(d.project(), f.host.root, of(end));
        over.push(end);
        for (const [job, ...word] of lines[end]) {
          // A waiting job looks again at the recheck.
          const heard = Effect.map(took(job), (all) => all.length > 0);
          yield* until(Effect.andThen(TestClock.adjust("5 seconds"), heard));
          expect(yield* took(job), job.name).toEqual([word]);
        }
        for (const other of ends)
          if (!over.includes(other))
            for (const [job] of lines[other]) expect(yield* took(job), job.name).toEqual([]);
      }
    }).pipe(Effect.scoped),
  depth,
);

/** The same row, with the old field in the launch it holds. */
const withChosen = (value: unknown, chosen: readonly string[]): unknown =>
  Array.isArray(value)
    ? value.map((item) => withChosen(item, chosen))
    : value !== null && typeof value === "object"
      ? {
          ...Object.fromEntries(
            Object.entries(value).map(([key, item]) => [key, withChosen(item, chosen)]),
          ),
          ...("borrowed" in value && { chosen }),
        }
      : value;
// Plant: leave the old field out of the launch's schema.
for (const listed of ["none", "one", "both"] as const)
  it.effect.prop(
    `R4 property: a launch an earlier kalfa saved with the roles its \`with\` chose opens again and runs with the programs it saved, whatever roles are listed (${listed})`,
    draws,
    ({ id }) =>
      Effect.gen(function* () {
        const f = yield* lab(id, 0, "default");
        const d = yield* drive(f);
        const answers = [answer("/etc/config", 1, 10 + id), answer(urgent, 3, 200 + id)];
        const text =
          imports +
          "summon config as config\nsummon urgent as quota\nsummon split with { config: @quota } as mine";
        const chosen = { none: [], one: ["config"], both: ["config", "quota"] }[listed];
        const { change } = f.state;
        f.state.change = (tx: Transaction) => ({
          ...tx,
          append: (stream, key, row, ...rest) => {
            const old = JSON.stringify(row.body).includes('"borrowed"');
            if (stream !== "os/startup" || row.type !== "requested" || !old)
              return tx.append(stream, key, row, ...rest);
            f.state.change = change;
            // The host stops here, so the next one goes on with the saved row.
            f.state.ack = Effect.suspend(() => {
              f.state.ack = Effect.void;
              return Effect.die("stopped");
            });
            const body = withChosen(row.body, chosen) as Entry["body"];
            return tx.append(stream, key, { ...row, body }, ...rest);
          },
        });
        expect(Exit.isFailure(yield* Effect.exit(d.deploy(text, answers)))).toBe(true);
        yield* d.reopen;
        const mine = (yield* d.deploy(text, answers)).find((report) => report.name === "mine")!;
        expect(mine).toMatchObject({ status: "running" });
        const [start] = yield* read(f.ledger, ProcessLedger.streamOf(name("mine")));
        expect(start!.body).toMatchObject({ args: { chosen } });
        yield* d.reopen;
        expect(yield* d.woken(mine.actual!)).toBe("started");
        for (const slot of [0, 1])
          expect(yield* givenTo(f, mine.actual!, slot)).toEqual(age(200 + id));
      }).pipe(Effect.scoped),
    depth,
  );

const back = 'Go back to the earlier kalfa, or give the line a new name after "as".';
const other = (name: string) =>
  `${name} is not running: this kalfa has another version of it. ${back}`;
const step = (name: string) =>
  `${name} is not running: this kalfa has another version of a program it runs. ${back}`;
const parts = ["land", "build", "config", "urgent", "listener"] as const satisfies readonly Part[];
/**
 * The jobs of one file: how far each has come, how deep its first wakes go, and what it still needs in the order it is told: a part of
 * itself, or the helper that a role still means. A default that was asked already is no need.
 */
const held: Readonly<
  Record<string, { line: string; wakes: number; own: readonly Part[]; helpers: readonly Part[] }>
> = {
  asleep: { line: "land", wakes: 0, own: ["build"], helpers: ["config"] },
  given: { line: "land --age 45sec", wakes: 0, own: ["build"], helpers: ["config"] },
  begun: { line: "land", wakes: 1, own: ["build"], helpers: [] },
  outer: { line: "over", wakes: 0, own: ["land", "build"], helpers: ["config"] },
  nested: { line: "over", wakes: 1, own: ["land", "build"], helpers: ["config"] },
  deep: { line: "over", wakes: 2, own: ["land", "build"], helpers: [] },
  two: {
    line: "split with { quota: @spare }",
    wakes: 0,
    own: ["build"],
    helpers: ["config", "urgent"],
  },
  both: { line: "split with { quota: @spare }", wakes: 1, own: ["build"], helpers: [] },
  // The step asks its listener for as long as it runs.
  asks: {
    line: "follow --age 30sec with { provider: @changes }",
    wakes: 0,
    own: [],
    helpers: ["listener"],
  },
  asking: {
    line: "follow --age 30sec with { provider: @changes }",
    wakes: 1,
    own: [],
    helpers: ["listener"],
  },
};
const services = { config: "config", urgent: "spare", listener: "changes" } as const;
/** Why a job does not run in a kalfa where these parts have another version, or none when it runs. */
const reasonOf = (job: string, updated: readonly Part[]) => {
  const { line, own, helpers } = held[job]!;
  if (line.startsWith("land") && updated.includes("land")) return other(job);
  if (own.some((part) => updated.includes(part))) return step(job);
  const down = helpers.find((part) => updated.includes(part));
  return down && other(services[down as keyof typeof services]);
};
// Plants: do not hold a job for a process that is held; hold it for a default it already asked; hold only the runner that asks and not
// the job above it; say nothing on the line; say nothing once the line is gone.
// Each part has a law of its own, because one draw opens the project three times.
for (const part of [...parts, "two or more"] as const)
  it.effect.prop(
    `R5 property: after an update a job whose script, step or still needed helper has another version keeps its record and says why on its line, past its deadline too, every other job runs, and the earlier kalfa goes on with it (${part})`,
    {
      ...draws,
      order,
      subset: Arbitrary.map(
        Arbitrary.array(Arbitrary.schema(Schema.Literals(parts)), { maxLength: 3 }),
        (more) => ["config", "urgent", ...more] as const,
      ),
    },
    ({ id, order, subset }) =>
      Effect.gen(function* () {
        const f = yield* lab(id, 0, "default");
        const d = yield* drive(f);
        const answers = [answer("/etc/config", 1, 10 + id), answer(urgent, 3, 200 + id)];
        const text = [
          imports + "summon config as config",
          "summon urgent as spare",
          'summon listener --repo "r" --min-watch-interval 10sec --catch-up-every 5min as changes',
          ...shuffled(Object.entries(held), order).map(
            ([job, { line }]) => `summon ${line} as ${job}`,
          ),
        ].join("\n");
        const first = yield* d.deploy(text, answers);
        const total = 3 + Object.keys(held).length;
        expect(first.map(({ status }) => status)).toEqual(Array(total).fill("started"));
        const starts = new Map(first.map((report) => [String(report.name), report.actual!]));
        /** The runners of a job that have started: its own, and the one of the script it calls. */
        const tree = Effect.fnUntraced(function* (job: string) {
          const { name, id } = starts.get(job)!;
          const called = Script.childName(id, 0);
          const facts = yield* f.ledger.transaction((tx) => ProcessLedger.registration(tx, called));
          const { holder } = Result.getOrThrow(facts);
          return [
            { name, id },
            ...(holder && held[job]!.line === "over" ? [{ name: called, id: holder.id }] : []),
          ];
        });
        for (const [job, { wakes }] of Object.entries(held))
          for (let deep = 0; deep < wakes; deep++) {
            const start = (yield* tree(job))[deep]!;
            // A called script has its row before it takes a message.
            yield* until(Effect.map(d.project().registry.whereis(start.name), Option.isSome));
            expect(yield* d.woken(start), job).toBe("started");
          }
        const facts = Effect.fnUntraced(function* (job: string) {
          const rows = [];
          for (const { name, id } of yield* tree(job))
            for (const stream of [ProcessLedger.streamOf(name), "journal/" + name + "#" + id])
              rows.push(...(yield* read(f.ledger, stream)));
          return rows;
        });
        const updated = part === "two or more" ? [...new Set(subset)] : [part];
        const before = new Map<string, unknown>();
        for (const job of Object.keys(held)) before.set(job, yield* facts(job));
        yield* d.renamed(yield* lab(id, 0, "default", false, { updated }));
        // The settings of an updated helper are saved for its new version alone.
        const settings = answers.map((saved, i) =>
          updated.includes((["config", "urgent"] as const)[i]!)
            ? answer(saved.program, i ? 43 : 41, 500 + id)
            : saved,
        );
        const reports = yield* d.deploy(text, settings);
        for (const [job] of Object.entries(held)) {
          const label = job + " after " + updated.join(" and ");
          const reason = reasonOf(job, updated);
          const report = reports.find(({ name }) => name === job)!;
          expect({ status: report.status, reason: report.reason }, label).toEqual({
            status: reason ? "waiting" : "running",
            reason,
          });
          expect(report.actual!.id, label).toBe(starts.get(job)!.id);
          for (const { name } of yield* tree(job))
            expect(Option.isNone(yield* d.project().registry.whereis(name)), label).toBe(
              reason !== undefined,
            );
        }
        // The lines of the jobs go from the file, and what is left of each still says why it does not run.
        const gone = yield* d.deploy(
          text.replaceAll(/\nsummon (?:land|over|split|follow) .*/gu, ""),
          settings,
        );
        for (const job of Object.keys(held)) {
          const label = job + " removed after " + updated.join(" and ");
          const { status, reason } = gone.find(({ name }) => name === job)!;
          const why = reasonOf(job, updated);
          expect({ status, reason }, label).toEqual({
            status: "removed",
            // The way out by a new name is for a line that is in the file.
            reason: why?.startsWith(job + " ")
              ? why.replace(back, "Go back to the earlier kalfa to run it.")
              : why,
          });
        }
        // A message comes meanwhile, and then longer than any job may wait for a helper that is away.
        for (const job of Object.keys(held))
          if (reasonOf(job, updated))
            yield* f.member.append("inbox/" + job, key("meanwhile-" + job), {
              type: "message",
              body: { _tag: "@wake" },
            });
        yield* TestClock.adjust("20 minutes");
        yield* Effect.repeat(Effect.yieldNow, { times: 300 });
        for (const job of Object.keys(held))
          if (reasonOf(job, updated))
            expect(yield* facts(job), job + " after " + updated.join(" and ")).toEqual(
              before.get(job),
            );
        expect(yield* read(f.ledger, "os/binding-deadlines")).toEqual([]);
        yield* d.renamed(f);
        const again = yield* d.deploy(text, answers);
        expect(again.map(({ status }) => status)).toEqual(Array(total).fill("running"));
        // Each goes on from where it was, with what its own start chose.
        const ages: Readonly<Record<string, readonly number[]>> = {
          asleep: [10 + id],
          given: [45],
          begun: [10 + id],
          two: [10 + id, 200 + id],
          both: [10 + id, 200 + id],
        };
        for (const job of Object.keys(held)) {
          for (const start of yield* tree(job)) expect(yield* d.woken(start), job).toBe("started");
          for (const [slot, seconds] of (ages[job] ?? []).entries())
            expect(yield* givenTo(f, starts.get(job)!, slot), job).toEqual(age(seconds));
        }
      }).pipe(Effect.scoped),
    depth,
  );

/** The same row, with a field that no kalfa knows in the states of a script's runner that it holds: in all, or in those that a step wrote. */
const damaged = (value: unknown, here: boolean): unknown =>
  Array.isArray(value)
    ? value.map((item) => damaged(item, here))
    : value !== null && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value).map(([key, item]) => [
            key,
            here && key === "script" && Schema.is(Schema.Struct({ progress: Schema.Unknown }))(item)
              ? { ...item, damaged: true }
              : damaged(item, here || key === "writes"),
          ]),
        )
      : value;
const unread = "A job's saved record cannot be read";
// Plants: let one record that cannot be read end the open; go on with its job; hold only the runner whose record it is; take a storage
// failure for a damaged record; hold the job without a word in the log.
// The job, and which of its runners: its own, or the one of the script it calls.
for (const broken of ["begun", "both", "deep", "deep inside"] as const)
  it.effect.prop(
    `R6 property: after an update a job whose saved record cannot be read waits and says so on its line and in the log, the other jobs and the project go on, and a storage failure at that read still ends the open (${broken})`,
    {
      ...draws,
      // Each is a helper of other jobs, and none of these still needs it.
      updated: Arbitrary.schema(Schema.Literals(["config", "urgent", "listener"])),
    },
    ({ id, updated }) => {
      const told: {
        readonly message: unknown;
        readonly annotations: object;
        readonly cause: unknown;
      }[] = [];
      const logger = Logger.map(Logger.formatStructured, (line) => void told.push(line));
      return Effect.gen(function* () {
        const f = yield* lab(id, 0, "default");
        const d = yield* drive(f);
        const answers = [answer("/etc/config", 1, 10 + id), answer(urgent, 3, 200 + id)];
        const jobs = ["asleep", "begun", "both", "deep", "asks"];
        const text = [
          imports + "summon config as config",
          "summon urgent as spare",
          'summon listener --repo "r" --min-watch-interval 10sec --catch-up-every 5min as changes',
          ...jobs.map((job) => `summon ${held[job]!.line} as ${job}`),
        ].join("\n");
        const first = yield* d.deploy(text, answers);
        const starts = new Map(first.map((report) => [String(report.name), report.actual!]));
        for (const job of ["begun", "both", "deep"])
          expect(yield* d.woken(starts.get(job)!), job).toBe("started");
        const inner = Script.childName(starts.get("deep")!.id, 0);
        yield* until(Effect.map(d.project().registry.whereis(inner), Option.isSome));
        const called = yield* f.ledger.transaction((tx) => ProcessLedger.registration(tx, inner));
        const within = { name: inner, id: Result.getOrThrow(called).holder!.id };
        expect(yield* d.woken(within)).toBe("started");

        const [victim] = broken.split(" ") as [string];
        const { name, id: runner } = broken.endsWith("inside") ? within : starts.get(victim)!;
        const journal = "journal/" + name + "#" + runner;
        const later = yield* lab(id, 0, "default", false, { updated: [updated] });
        // The storage fails at that very read.
        let met = 0;
        f.state.change = (tx) => ({
          ...tx,
          read: (stream, ...rest) => {
            if (stream === journal) {
              met++;
              f.state.ack = Effect.fail(
                new StorageFailed({ cause: Redacted.make("down") }),
              ) as never;
            }
            return tx.read(stream, ...rest);
          },
        });
        const failed = yield* Effect.flip(d.renamed(later));
        expect(met).toBeGreaterThan(0);
        if (!Schema.is(StartupFailed)(failed) || !failed.cause) throw failed;
        expect(Redacted.value(failed.cause)).toMatchObject({
          _tag: "OpenFailed",
          reason: "storage",
        });

        // Nothing runs now, so nothing writes.
        const before = yield* read(f.ledger, journal);
        f.state.ack = Effect.void;
        // With only the states that a step wrote damaged, they do not fit those the next step began with. With all, only the state cannot be read.
        for (const states of ["written", "all"]) {
          f.state.change = (tx) => ({
            ...tx,
            read: (stream, ...rest) => {
              const page = tx.read(stream, ...rest);
              if (stream !== journal) return page;
              const entries = page.entries.map((row) => ({
                ...row,
                body: damaged(row.body, states === "all") as Entry["body"],
              }));
              return { ...page, entries };
            },
          });
          told.length = 0;
          yield* d.renamed(later);
          // It names the record and says nothing of what is in it.
          const lines = told.filter(({ message }) => message === unread);
          expect(lines.map(({ annotations, cause }) => ({ annotations, cause }))).toEqual([
            { annotations: { process: name, id: runner }, cause: undefined },
          ]);
          const reports = yield* d.deploy(text, answers);
          const of = (job: string) => {
            const { status, reason } = reports.find((report) => report.name === job)!;
            return { status, reason };
          };
          for (const job of jobs) {
            const reason =
              job === victim
                ? `${job} is not running: this kalfa cannot read its saved state. ${back}`
                : reasonOf(job, [updated]);
            expect(of(job), job + states).toEqual({
              status: reason ? "waiting" : "running",
              reason,
            });
            const process = yield* d.project().registry.whereis(starts.get(job)!.name);
            expect(Option.isNone(process), job + states).toBe(reason !== undefined);
          }
        }
        expect(yield* read(f.ledger, journal)).toEqual(before);
      }).pipe(Effect.scoped, Effect.provide(Logger.layer([logger])));
    },
    depth,
  );
