// One copy of an app in its own process, over a file another copy may have open too.
//   node copy.ts <db> <name> <at> flood <n>             n saves at once to Notes "mine", keys and texts named after the copy
//   node copy.ts <db> <name> <at> job <key> <ms> <log>  one `Job.work` step: writes a line to <log> (outside work), waits ms, counts
//   node copy.ts <db> <name> <at> queue|queue-loose <n> <ms> <log>   n jobs at once, nobody waits
//   node copy.ts <db> <name> <at> mixed <n> <log>         transactional jobs with a free step between each two
//   node copy.ts <db> <name> <at> paced <n> <gap>       one save every gap ms of the wall clock
//   node copy.ts <db> <name> <at> watch <ms>            only stays up for ms, and measures how long its event loop stood still
// `at` is a clock time to begin at. RUNNERS=sql uses upstream's SQL runner storage, that is, its shard locks.
// ADDRESS=<port> gives this copy an address of its own.
import { Effect, Layer, Logger, Schema } from "effect";
import { ClusterSchema, Entity, RunnerAddress } from "effect/cluster";
import { Option } from "effect";
import { Rpc } from "effect/rpc";
import { appendFileSync } from "node:fs";
import { connections, inProcess, layer, state } from "../../../contenders/cluster/kernel.ts";
import { Notes, NotesLive } from "../../../contenders/cluster/programs/notes.ts";

const [file, name, at, what, ...rest] = process.argv.slice(2) as [string, string, string, string, ...Array<string>];

const count = state("count", { schema: Schema.Int, defaultValue: () => 0 });
const payload = { key: Schema.String, ms: Schema.Int, log: Schema.String };
const Job = Entity.make("Job", [
  Rpc.make("work", { payload, success: Schema.Int, primaryKey: (p) => p.key }).annotate(ClusterSchema.WithTransaction, true),
  Rpc.make("pause", { payload: { key: Schema.String, ms: Schema.Int }, primaryKey: (p) => p.key }),
  Rpc.make("loose", { payload, success: Schema.Int, primaryKey: (p) => p.key }),
]).annotateRpcs(ClusterSchema.Persisted, true);
const work = ({ payload: p }: { readonly payload: { readonly key: string; readonly ms: number; readonly log: string } }) =>
  Effect.gen(function* () {
    appendFileSync(p.log, `${name} ${p.key}\n`);
    const n = yield* count.update((n) => n + 1);
    yield* Effect.sleep(p.ms);
    return n;
  });
const JobLive = Job.toLayer(Job.of({ work, loose: work, pause: ({ payload: p }) => Effect.sleep(p.ms) })).pipe(inProcess);

const app = Layer.mergeAll(NotesLive, JobLive).pipe(
  Layer.provide(connections()),
  Layer.provideMerge(layer({
    filename: file,
    ...(process.env["RUNNERS"] === "sql" ? { runnerStorage: "sql" } : {}),
    shardingConfig: {
      entityMessagePollInterval: "100 millis",
      ...(process.env["ADDRESS"] === undefined ? {} : { runnerAddress: Option.some(RunnerAddress.make("localhost", Number(process.env["ADDRESS"]))) }),
    },
  } as any)),
  Layer.provide(Logger.layer([Logger.make((o) => {
    if (process.env["LOGS"] !== undefined) console.error(name, o.logLevel, String(o.message).slice(0, 300), String(o.cause).slice(0, 400));
  })])),
);

const program = Effect.gen(function* () {
  yield* Effect.sleep(Math.max(0, Number(at) - Date.now()));
  if (what === "flood") {
    const notes = (yield* Notes.client)("mine");
    const results = yield* Effect.forEach(
      Array.from({ length: Number(rest[0]) }, (_, i) => `${name}-${i}`),
      (text) => notes.save({ key: text, text }).pipe(
        Effect.map((note) => ({ sent: text, got: note.text as string, id: note.id })),
        Effect.catchCause((cause) => Effect.succeed({ sent: text, got: `ERROR ${String(cause).slice(0, 120)}`, id: 0 })),
        Effect.timeoutOption("12 seconds"),
        Effect.map((o) => (o._tag === "Some" ? o.value : { sent: text, got: "NO REPLY in 12 s", id: 0 })),
      ),
      { concurrency: "unbounded" },
    );
    console.log(JSON.stringify(results));
    return;
  }
  if (what === "job" || what === "loose") {
    const [key, ms, log] = rest as [string, string, string];
    const job = (yield* Job.client)("j");
    const answer = yield* (what === "job" ? job.work : job.loose)({ key, ms: Number(ms), log }).pipe(Effect.timeoutOption("40 seconds"));
    console.log(JSON.stringify({ name, answer: answer._tag === "Some" ? answer.value : "none" }));
    return;
  }
  if (what === "mixed") {
    // Transactional steps with a free step between them, so that the other copy gets the database now and then.
    const [n, log] = rest as [string, string];
    const job = (yield* Job.client)("j");
    yield* Effect.forEach(Array.from({ length: Number(n) }, (_, i) => i), (i) =>
      i % 2 === 0
        ? job.work({ key: `tx${i}`, ms: 5, log }, { discard: true })
        : job.pause({ key: `p${i}`, ms: 30 }, { discard: true }));
    yield* Effect.sleep(Number(n) * 40 + 1500);
    console.log(JSON.stringify({ name }));
    return;
  }
  if (what === "queue" || what === "queue-loose") {
    const [n, ms, log] = rest as [string, string, string];
    const job = (yield* Job.client)("j");
    const step = what === "queue" ? job.work : job.loose;
    yield* Effect.forEach(Array.from({ length: Number(n) }, (_, i) => i), (i) =>
      step({ key: `q${i}`, ms: Number(ms), log }, { discard: true }));
    yield* Effect.sleep(Number(n) * Number(ms) * 1.6 + 1500);
    console.log(JSON.stringify({ name }));
    return;
  }
  if (what === "paced") {
    // One save at every `gap` ms of the wall clock, so that two copies send in the same millisecond.
    const [n, gap] = rest.map(Number) as [number, number];
    const notes = (yield* Notes.client)("mine");
    const results = yield* Effect.forEach(Array.from({ length: n }, (_, i) => i), (i) => {
      const text = `${name}-${i}`;
      return Effect.sleep(Math.max(0, Number(at) + i * gap - Date.now())).pipe(
        Effect.andThen(notes.save({ key: text, text })),
        Effect.map((note) => ({ sent: text, got: note.text as string, id: note.id })),
        Effect.catchCause((cause) => Effect.succeed({ sent: text, got: `ERROR ${String(cause).slice(0, 160)}`, id: 0 })),
        Effect.timeoutOption("8 seconds"),
        Effect.map((o) => (o._tag === "Some" ? o.value : { sent: text, got: "NO REPLY", id: 0 })),
      );
    }, { concurrency: "unbounded" });
    console.log(JSON.stringify(results));
    return;
  }
  let longest = 0;
  let last = performance.now();
  const timer = setInterval(() => {
    longest = Math.max(longest, performance.now() - last);
    last = performance.now();
  }, 10);
  yield* Effect.sleep(Number(rest[0]));
  clearInterval(timer);
  console.log(JSON.stringify({ name, longestStandstillMs: Math.round(longest) }));
});

Effect.runPromise(program.pipe(Effect.provide(app)) as Effect.Effect<void>).then(
  () => process.exit(0),
  (error) => { console.error(error); process.exit(1); },
);
