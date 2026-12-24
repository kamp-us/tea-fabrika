// One question to a slow host, in three shapes. Run in a child process, so that a kill is a real kill.
//   node ask.ts <db> <log> <shape> send <n>     sends `go` and dies (SIGKILL) just before the nth storage call. 0: never
//   node ask.ts <db> <log> <shape> resume       starts again, sends the same `go` as a careful caller would, waits
// Shapes:
//   inside    the transactional step calls the host itself, as the prototype's Watch does
//   workflow  the step starts a workflow. Its Activity calls the host. The workflow sends the answer back as an input
//   entity    the step sends to a small entity with no transaction, which calls the host and sends the answer back
import { Effect, Layer, Schema } from "effect";
import { ClusterSchema, ClusterWorkflowEngine, Entity } from "effect/cluster";
import { Rpc } from "effect/rpc";
import { Activity, Workflow } from "effect/workflow";
import { appendFileSync } from "node:fs";
import { DatabaseSync, StatementSync } from "node:sqlite";
import { inProcess, state } from "../../../contenders/cluster/kernel.ts";
import { rows, stored, world } from "../lab.ts";

const [file, log, shape, mode, at] = process.argv.slice(2) as [string, string, "inside" | "workflow" | "entity", "send" | "resume", string | undefined];
let armed = false;
let calls = 0;
for (const [proto, names] of [[DatabaseSync.prototype, ["exec"]], [StatementSync.prototype, ["run", "all", "get", "iterate"]]] as const) {
  for (const name of names) {
    const original = (proto as any)[name];
    (proto as any)[name] = function (...args: Array<any>) {
      if (armed && ++calls === Number(at)) process.kill(process.pid, "SIGKILL");
      return original.apply(this, args);
    };
  }
}

const host = (question: string) =>
  Effect.gen(function* () {
    appendFileSync(log, "asked\n");
    yield* Effect.sleep(120);
    appendFileSync(log, "answered\n");
    return `answer to ${question}`;
  });

const key = Schema.String;
const answers = state("answers", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
const keep = (a: string) => Effect.asVoid(answers.update((all) => [...all, a]));
const Program = Entity.make("Program", [
  Rpc.make("go", { payload: { key }, primaryKey: (p) => p.key }),
  Rpc.make("answered", { payload: { key, answer: Schema.String }, primaryKey: (p) => p.key }),
]).annotateRpcs(ClusterSchema.Persisted, true).annotateRpcs(ClusterSchema.WithTransaction, true);

const AskFlow = Workflow.make("AskFlow", { payload: { key }, idempotencyKey: (p) => p.key });
const AskFlowLive = AskFlow.toLayer(Effect.fnUntraced(function* (p: { readonly key: string }) {
  const answer = yield* Activity.make({ name: "host", success: Schema.String, execute: host(p.key) });
  yield* Effect.orDie((yield* Program.client)("p").answered({ key: p.key, answer }, { discard: true }));
}) as any) as Layer.Layer<never, never, any>;

const HostCall = Entity.make("HostCall", [Rpc.make("ask", { payload: { key }, primaryKey: (p) => p.key })])
  .annotateRpcs(ClusterSchema.Persisted, true); // no WithTransaction: the host is asked with the database free
const HostCallLive = HostCall.toLayer(Effect.gen(function* () {
  const program = (yield* Program.client)("p");
  return HostCall.of({
    ask: ({ payload: { key } }) => Effect.flatMap(host(key), (answer) => Effect.orDie(program.answered({ key, answer }, { discard: true }))),
  });
}));

const ProgramLive = Program.toLayer(Effect.gen(function* () {
  const call = yield* HostCall.client;
  const context = yield* Effect.context<never>();
  return Program.of({
    go: ({ payload: { key } }) =>
      shape === "inside" ? Effect.flatMap(host(key), keep)
        : shape === "entity" ? Effect.orDie(call(key).ask({ key }, { discard: true }))
        : Effect.asVoid(AskFlow.execute({ key }, { discard: true })).pipe(Effect.provideContext(context as any)) as Effect.Effect<void>,
    answered: ({ payload }) => keep(payload.answer),
  });
})).pipe(inProcess) as Layer.Layer<never, never, any>;

const programs = shape === "workflow"
  ? [Layer.mergeAll(ProgramLive, AskFlowLive).pipe(Layer.provideMerge(ClusterWorkflowEngine.layer)) as Layer.Layer<never, never, any>]
  : [ProgramLive, HostCallLive];

const answered = Effect.gen(function* () {
  for (let i = 0; i < 400 && (stored(file, "Program/p/answers") ?? []).length === 0; i++) yield* Effect.sleep(15);
  yield* Effect.sleep(200); // time for a second answer to show itself
});
const body = Effect.gen(function* () {
  const program = (yield* Program.client)("p");
  armed = mode === "send";
  yield* program.go({ key: "q" });
  yield* answered;
  armed = false;
  console.log(JSON.stringify({
    calls,
    answers: stored(file, "Program/p/answers") ?? [],
    rows: rows(file, "SELECT entity_type || '.' || tag AS name, count(*) AS n FROM cluster_messages WHERE kind = 0 GROUP BY 1").map((r) => `${r.name} x${r.n}`),
  }));
});
Effect.runPromise(body.pipe(Effect.provide(world(file, programs))) as Effect.Effect<void>).then(
  () => process.exit(0),
  (error) => { console.error(error); process.exit(1); },
);
