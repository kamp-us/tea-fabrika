// Throwaway. S1 and its neighbors: what setup may do, over crashes and restarts. Each program is a `.fab.ts` that the checker reads and the real
// loader loads. One that the checker refuses is also run by hand with a receipt, marked "forced", to see what the refusal prevents.
// `node life.ts <patched checkout>`
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(process.argv[2]!);
const here = join(root, "kalfa/program/prototype/setup-probe-b");
const folder = join(here, "outlife");
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
const from = (path: string) => import(join(root, path));
const { Effect, Exit, Layer, Result, Stream } = await import("effect");
const { Checker } = await import("./check.ts");
const { buildPack } = await from("kalfa/os/src/build-api.ts");
const { closeCheckers } = await from("kalfa/os/src/build-check.ts");
const { installed } = await from("kalfa/os/src/Pack.ts");
const { services } = await from("kalfa/os/src/build-proof.ts");
const { memoryText } = await from("kalfa/program/src/internal/journal.ts");
const { partsOf } = await from("kalfa/program/src/internal/parts.ts");
const { bootLife } = await from("kalfa/program/src/internal/process.ts");
const { Pid } = await from("kalfa/program/src/internal/schemas.ts");
const { on, placeIn } = await from("kalfa/program/src/laws/support.test-support.ts");
const { outputsOn } = await from("kalfa/program/src/cloudflare/internal/outputs.ts");
const { ProcessLedger } = await from("kalfa/program/src/ledger.ts");
const { Process, Program } = await from("kalfa/program/src/index.ts");
const Memory = await import(import.meta.resolve("@kalfa/ledger/memory"));
const { EntryId, Ledger, RemoteLedger } = await import(import.meta.resolve("@kalfa/ledger"));

/** What the programs tell, and the two switches they look at. */
const world = { log: [] as Array<string>, crash: true, asked: 0 };
Object.assign(globalThis, { world });

writeFileSync(join(folder, "shared.ts"), `import { Program, State, Tool } from "@kalfa/program";
import { Effect, Schema } from "effect";
export const world = (globalThis as unknown as { world: { log: Array<string>; crash: boolean; asked: number } }).world;
export const log = (what: string) => { world.log.push(what); };
export const Go = Schema.Struct({ n: Schema.Int }).annotate({ actions: [] });
export const box = { role: "box", path: [], operation: "get", version: "1", input: Schema.String, answer: Schema.String, events: {} } as const;
export class Box extends Program.Service<Box, Program.Provider<typeof box>>()("probe/Box") {}
export const Total = State.make("total", { schema: Schema.Int, defaultValue: () => 0 });
const answer = (name: string) => Tool.make(name, { parameters: Schema.String, success: Schema.String, execute: (what) => Effect.sync(() => { log(name + " runs: " + what); return name + "<" + what + ">"; }) });
export const Login = answer("login");
export const Fetch = answer("fetch");
export const outputs = () => Program.gen(function* () { return { total: yield* Total }; });
/** The host falls over once, at the end of step 2. */
export const fall = (n: number) => Effect.suspend(() => { if (n === 2 && world.crash) { world.crash = false; return Effect.die(new Error("host fell over")); } return Effect.void; });
export const add = (n: number) => Total.update((t) => t + n);
`);
writeFileSync(join(folder, "tsconfig.json"), JSON.stringify({ extends: "@kalfa/quality/tsconfig", compilerOptions: { erasableSyntaxOnly: true, plugins: [] }, include: ["**/*.ts"] }));
const top = `import { Program } from "@kalfa/program";
import { Context, Effect, Layer, Deferred, Queue, Stream } from "effect";
import { Journal, Process } from "@kalfa/program";
import { add, Box, box, fall, Fetch, Go, log, Login, outputs, Total, world } from "../shared.ts";
void [Process, Context, Effect, Layer, Deferred, Queue, Stream, Journal, add, fall, Fetch, log, Login, Total, world];
import { Schema } from "effect";
export const declaration = Program.make("demo", { args: {}, inputs: { go: Go }, events: {}, outputs: { total: Schema.Int }, startup: { actions: [] }, needs: [{ service: Box, contract: box }] });
`;
const ofForm = (setup: string, handler: string) =>
  `export const implementation = Program.implement(declaration, Program.gen(function* () {\n  log("setup");\n  ${setup}\n  return declaration.of({ go: ({ n }) => Program.gen(function* () {\n    ${handler}\n  }) });\n}), { outputs });\n`;
const today = (before: string, handler: string) =>
  `${before}\nexport const implementation = Program.implement(declaration, { inputs: { go: ({ n }) => Program.gen(function* () {\n    ${handler}\n  }) }, outputs });\n`;

const twoTools = `const got = yield* Fetch("item " + n); log("step " + n + ": " + token + " " + got); yield* fall(n); yield* add(n);`;
const sameTool = twoTools.replace("Fetch(", "Login(");
const helpers = `const login = (n: number) => Login("for " + n);
  const work = (n: number) => Program.gen(function* () { const token = yield* login(n); const got = yield* Login("item " + n); return token + " " + got; });
  const finish = (n: number) => Program.gen(function* () { yield* fall(n); yield* add(n); });`;
const useHelpers = `log("step " + n + ": " + (yield* work(n))); yield* finish(n);`;
type Row = readonly [id: string, what: string, code: string];
const rows: ReadonlyArray<Row> = [
  ["s1_two", "S1 `.of`: login in setup, fetch in the step", ofForm(`const token = yield* Login("login");`, twoTools)],
  ["s1_same", "S1 `.of`: the same tool in setup and in the step", ofForm(`const token = yield* Login("login");`, sameTool)],
  ["s1_two_today", "S1 today: both tools in the handler", today("", `const token = yield* Login("login"); ${twoTools}`)],
  ["s1_same_today", "S1 today: the same tool twice in the handler", today("", `const token = yield* Login("login"); ${sameTool}`)],
  ["closures", "`.of`: setup only makes helpers, the same tool twice in the step", ofForm(helpers, useHelpers)],
  ["closures_today", "today: the same helpers in the module", today(helpers, useHelpers)],
  ["service", "`.of`: setup takes an answer from a service", ofForm(`const token = yield* (yield* Box).call("login");`, twoTools)],
  ["service_today", "today: the same call in the handler", today("", `const token = yield* (yield* Box).call("login"); ${twoTools}`)],
  ["kept", "`.of`: setup keeps its services for a helper that writes state and uses a tool", ofForm(`const services = yield* Effect.context<Box>(); const save = (n: number) => Program.gen(function* () { log("step " + n + ": " + (yield* Login("item " + n))); yield* fall(n); yield* add(n); }).pipe(Effect.provideContext(services));`, `yield* save(n);`)],
  ["worker", "`.of`: setup starts a worker", ofForm(`const jobs = yield* Queue.unbounded<Deferred.Deferred<string>>(); yield* Queue.take(jobs).pipe(Effect.flatMap((job) => Deferred.succeed(job, "done")), Effect.forever, Effect.onInterrupt(() => Effect.sync(() => log("worker stopped"))), Effect.forkChild);`, `const job = yield* Deferred.make<string>(); yield* Queue.offer(jobs, job); log("step " + n + ": worker " + (yield* Deferred.await(job).pipe(Effect.timeoutOrElse({ duration: "200 millis", orElse: () => Effect.succeed("NO ANSWER") })))); yield* fall(n); yield* add(n);`)],
  ["scope_open", "`.of`: setup opens a resource, scope left open", ofForm(`const file = yield* Effect.acquireRelease(Effect.sync(() => { log("open"); return { live: true }; }), (one) => Effect.sync(() => { one.live = false; log("close"); }));`, `log("step " + n + ": " + (file.live ? "open" : "CLOSED")); yield* fall(n); yield* add(n);`)],
  ["scope_shut", "`.of`: the resource inside `Effect.scoped`", ofForm(`const file = yield* Effect.scoped(Effect.acquireRelease(Effect.sync(() => { log("open"); return { live: true }; }), (one) => Effect.sync(() => { one.live = false; log("close"); })));`, `log("step " + n + ": " + (file.live ? "open" : "CLOSED")); yield* fall(n); yield* add(n);`)],
  ["state", "`.of`: setup writes a state", ofForm(`yield* Total.set(100);`, `yield* fall(n); yield* add(n);`)],
  ["step_id", "`.of`: setup reads the step's id", ofForm(`const { id } = yield* Program.Step;`, `log(String(id === (yield* Program.Step).id)); yield* add(n);`)],
  ["timer", "`.of`: setup starts a timer", ofForm(`yield* Process.startTimer("1 seconds");`, `yield* add(n);`)],
  ["counter", "`.of`: a counter in a closure of setup", ofForm(`let count = 0;`, `count += n; log("step " + n + ": count " + count); yield* fall(n); yield* Total.set(count);`)],
  ["counter_today", "today: the counter in the module", today("let count = 0;", `count += n; log("step " + n + ": count " + count); yield* fall(n); yield* Total.set(count);`)],
  ["dies", "`.of`: setup dies", ofForm(`yield* Effect.die(new Error("setup broke"));`, `yield* add(n);`)],
  ["alias", "Chief 1's alias: a table in a variable, one handler deleted without a cast", `const ok = ({ n }: { readonly n: number }) => add(n);
export const implementation = Program.implement(declaration, Program.gen(function* () {
  log("setup");
  const inputs = { go: ok };
  const loose: { go?: typeof ok } = inputs;
  delete loose.go;
  return declaration.of(inputs);
}), { outputs });\n`],
];
for (const [id, , code] of rows) {
  mkdirSync(join(folder, id));
  writeFileSync(join(folder, id, "demo.fab.ts"), top + code);
}

const { Box, box } = await import(join(folder, "shared.ts"));
const layer: any = Layer.succeed(Box, { contract: box, call: (what: string) => Effect.sync(() => (world.log.push("service: " + what), what + " no. " + ++world.asked)) } as never);
const words = (exit: any) => Exit.isSuccess(exit) ? "ok" : (exit as any).cause.reasons.map((one: any) => {
  const it = one.error ?? one.defect;
  return one._tag.toLowerCase() + " " + String(it?.reason ? it.reason + " " + it.path?.join(".") : it?.message ?? it ?? "").split("\n")[0];
}).join("; ");
const go = (n: number) => ({ _tag: "go", data: { n } });
const reset = () => { world.log.length = 0; world.crash = true; world.asked = 0; };
/** Lives on one journal: the host falls over in step 2 of the first, two starts with no message, then one more message. */
const lives = (program: any) => Effect.gen(function* () {
  reset();
  const memory = memoryText();
  const opened = yield* placeIn(memory, "journal/life");
  const said: Array<string> = [];
  for (const messages of [[go(1), go(2)], [], [], [go(3)]]) {
    yield* Effect.sleep("20 millis");
    const before = world.log.length;
    const shown: Array<any> = [];
    const exit = yield* Stream.fromIterable(messages).pipe(program(), Stream.runForEach((one: any) => Effect.sync(() => void shown.push(one?.total ?? one))), Effect.provide(Layer.merge(on(opened), layer) as any), Effect.exit) as any;
    yield* Effect.sleep("20 millis");
    said.push(`[${words(exit)}] shown ${JSON.stringify(shown)} | ${world.log.slice(before).join(", ")}`);
  }
  const rows: any = yield* Effect.promise(() => memory.read(JSON.stringify(["journal/life", "log"]), 0));
  const seen = new Map<string, string>();
  const text = rows.entries.map((row: any) => String(row.record)).join("\n").replaceAll(/(\\*"at\\*":)\d{13}/gu, "$10")
    .replaceAll(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b(?:[0-9a-f]{32}|[0-9a-f]{16})\b/gu, (id: string) => seen.get(id) ?? (seen.set(id, "id" + (seen.size + 1)), "id" + seen.size));
  return { said, text };
});
const checker = new Checker({ root, config: join(folder, "tsconfig.json"), library: join(root, "kalfa/program/src/Program.ts") });
/** The program by the real loader, and, when that refuses, by hand. */
const load = async (id: string) => {
  const exit: any = await Effect.runPromiseExit(buildPack(pathToFileURL(join(folder, id) + "/"), "node26").pipe(Effect.provide(services)) as any);
  if (Exit.isSuccess(exit)) {
    const room: any = [...installed(exit.value).values()].find((one: any) => one.size > 0);
    return { door: "loaded", program: ((await Effect.runPromise(room.get("demo").load)) as any).program };
  }
  const module = await import(join(folder, id, "demo.fab.ts"));
  return { door: "refused by the loader; forced", program: (Result.getOrThrow(Program.bind(module, { name: "/demo", receipt: Program.receipt(["go"]) })) as any) };
};
const programs = new Map<string, any>();
const saved = new Map<string, string>();
for (const [id, what] of rows) {
  const file = join(folder, id, "demo.fab.ts");
  const answer = checker.check(file);
  const { door, program } = await load(id);
  programs.set(id, program);
  const [tsc] = checker.diagnostics(file);
  console.log(`${id} | ${what}\n  check: ${answer._tag === "refused" ? answer.reason : answer._tag} | tsc: ${tsc?.slice(0, 160) ?? "says nothing"} | ${door}`);
  const { said, text } = (await Effect.runPromise(lives(program) as any)) as { said: Array<string>; text: string };
  saved.set(id, text);
  for (const [at, line] of said.entries()) console.log(`  life ${at + 1} ${line}`);
}
checker.close();
console.log(`\nsaved rows of \`closures\`, both forms: ${saved.get("closures") === saved.get("closures_today") ? "the same" : "DIFFERENT"} (${saved.get("closures")!.split("\n").length} rows)`);

const setups = () => world.log.filter((one) => one === "setup").length;
const settle = (effect: any) => Effect.runPromise(effect as any) as Promise<any>;
{
  // The supervisor starts a program again inside the fiber that ran the life before.
  const { SupervisorMemory } = await from("kalfa/program/src/SupervisorMemory.ts");
  const { Schedule } = await import("effect");
  reset();
  const seen = () => `${world.log.filter((one) => one === "setup").length} setups, ${world.log.filter((one) => one === "worker stopped").length} workers stopped`;
  const end = await Effect.runPromise(Effect.gen(function* () {
    const opened = yield* placeIn(memoryText(), "journal/supervised");
    const run = Program.supervise(programs.get("worker"), { restart: Schedule.recurs(3) });
    const exit = yield* Stream.make(go(1), go(2), go(3)).pipe(run(), Stream.runDrain, Effect.provide(Layer.mergeAll(on(opened), layer, SupervisorMemory.layer) as any), Effect.exit) as any;
    yield* Effect.sleep("50 millis");
    return `${words(exit)}, ${seen()}`;
  }) as any);
  await new Promise((done) => setTimeout(done, 50));
  console.log(`\na worker started in setup, one supervised restart: when the process is over: ${end}; when the fiber that ran it is over: ${seen()}`);
}

console.log("\ncounts of setup, by the program `closures`");
const program = programs.get("closures");
/** Runs messages on a new place, and gives the place back. */
const lived = (messages: Array<unknown>) => Effect.gen(function* () {
  const opened = yield* placeIn(memoryText(), "journal/count");
  yield* Stream.fromIterable(messages).pipe(program(), Stream.runDrain, Effect.provide(Layer.merge(on(opened), layer) as any)) as any;
  return opened;
});
await settle(Effect.gen(function* () {
  reset(); world.crash = false;
  yield* Effect.all([lived([go(1), go(1)]), lived([go(1), go(1)])], { concurrency: "unbounded" });
  console.log("  two processes of one program at the same moment: " + setups());
  reset(); world.crash = false;
  const opened = yield* placeIn(memoryText(), "journal/again");
  for (const n of [1, 3]) yield* Effect.scoped(Effect.gen(function* () {
    const life = yield* bootLife(partsOf(program), { args: undefined, hasArgs: false }, opened, { self: { name: "one", pid: Pid.make("same") }, ready: Effect.void });
    yield* life.handle(go(n));
  }).pipe(Effect.provide(Layer.merge(on(opened), layer) as any)) as any) as any;
  console.log("  two boots under one pid: " + setups());

  // Outputs read from outside.
  reset(); world.crash = false;
  const place = yield* lived([go(1)]);
  const before = setups();
  const remote = yield* RemoteLedger;
  const finish = outputsOn(remote, Process.Name.make("finish"), partsOf(program)).finish(place, undefined, undefined);
  const two = yield* Effect.exit(Effect.all([finish, finish], { concurrency: "unbounded" }));
  console.log(`  outputs of a stopped process, two readers at the same moment, no services given: ${words(two)}, setups ${setups() - before} (its own life had ${before})`);
  reset();
  const ledger: any = yield* Ledger;
  const id = Process.Id.make(crypto.randomUUID());
  const owner = Process.Id.make(crypto.randomUUID());
  const child = Process.Name.make("child");
  const lifeOf = { process: child, id, journal: child + "#" + id, parent: { id: owner, process: "parent", pid: Pid.make("p") }, program: "demo", place: Process.Place.make("test") };
  const append = (tag: string, key: string, data: any) => ledger.append(ProcessLedger.streamOf(child), EntryId.make(tag + ":" + key), { type: tag, body: { _tag: tag, ...data } });
  yield* append("starting", id, { ...lifeOf, version: "v1", shutdown: 1, request: JSON.stringify([owner, "r"]) });
  yield* ledger.append("journal/" + lifeOf.journal, EntryId.make("opened:1"), { type: "opened", body: { record: { _tag: "opened", count: 1, id: "first" } } });
  yield* append("started", "pid1", { ...lifeOf, pid: "pid1" });
  const read = ledger.transaction((tx: any) => ({ read: ProcessLedger.publications(tx, { name: child, id, version: "v1", owner, program } as never) })).pipe(Effect.flatMap((one: any) => one.read as any));
  const reads: any = yield* Effect.exit(Effect.all([read, read], { concurrency: "unbounded" }) as any);
  console.log(`  another process reads the publications before any message, twice at the same moment, no services given: ${words(reads)}, setups ${setups()}`);
}).pipe(Effect.provide(Memory.layer()), Effect.scoped));

// A program run inside another program's step: is the outer step's numbering there for the inner setup to take?
console.log("\na program with a tool in setup, run inside a step of another program (`s1_same` inside today's shape)");
{
  reset(); world.crash = false;
  const { Login, Go } = await import(join(folder, "shared.ts"));
  const declaration: any = Program.make("outer", { args: {}, inputs: { go: Go }, events: {}, outputs: {}, startup: { actions: [] }, needs: [{ service: Box, contract: box }] });
  const inner = programs.get("s1_same");
  let fall = true;
  const implementation = Program.implement(declaration, { inputs: { go: () => Effect.gen(function* () {
    const place = yield* placeIn(memoryText(), "journal/inner");
    const exit = yield* Stream.make(go(1)).pipe(inner(), Stream.runDrain, Effect.provide(Layer.merge(on(place), layer) as any), Effect.exit) as any;
    world.log.push("inner " + words(exit));
    world.log.push("outer: " + (yield* Login("outer item") as any));
    if (fall) { fall = false; return yield* Effect.die(new Error("host fell over")); }
  }) } } as any);
  const outer: any = Result.getOrThrow(Program.bind({ declaration, implementation }) as any);
  const place = await settle(placeIn(memoryText(), "journal/outer"));
  for (const messages of [[go(1)], []]) {
    const before = world.log.length;
    const exit = await settle(Stream.fromIterable(messages).pipe(outer(), Stream.runDrain, Effect.provide(Layer.merge(on(place), layer) as any), Effect.exit));
    console.log(`  [${words(exit)}] ${world.log.slice(before).join(", ")}`);
  }
}
closeCheckers();
