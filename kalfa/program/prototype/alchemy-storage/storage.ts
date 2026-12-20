// Host-side type test only. No Worker entry point or deployment.
// As in RunnerObject.types.test.ts, declarations stand in for live services.
import * as Cloudflare from "@alchemy.run/cloudflare";
import type * as cf from "@cloudflare/workers-types";
import { Program, Tool } from "@kalfa/program";
import { type LedgerOf, RunnerObject } from "@kalfa/program/cloudflare";
import * as Alchemy from "alchemy";
import { Context, Effect, Layer, Schema } from "effect";

// An invented service and program. The tool reads one report's presence.
class Reports extends Context.Service<
  Reports,
  {
    readonly has: (key: string) => Effect.Effect<boolean, "read_failed">;
  }
>()("example/Reports") {}

const hasReport = Tool.make("reports.has", {
  parameters: Schema.String,
  success: Schema.Boolean,
  error: Schema.Literal("read_failed"),
  execute: (key) => Effect.flatMap(Reports, (reports) => reports.has(key)),
});

const check = Program.make("check_report").pipe(
  Program.inputs(Schema.String, (key) => Effect.asVoid(hasReport(key))),
);

// Only the host knows what provides Reports. No I/O while building the layer.
const reportsLayer = (bucket: cf.R2Bucket) =>
  Layer.succeed(Reports, {
    has: (key) =>
      Effect.tryPromise({
        try: async () => (await bucket.head(key)) !== null,
        catch: () => "read_failed" as const,
      }),
  });

const objects = {
  LEDGERS: Cloudflare.DurableObject("LedgerHost"),
  RUNNERS: Cloudflare.DurableObject("Runner"),
};

const host = (id: string) =>
  Effect.gen(function* () {
    const reports = yield* Cloudflare.R2.Bucket(id).pipe(Alchemy.RemovalPolicy.retain());
    return yield* Cloudflare.Worker("Project", {
      main: "./worker.ts",
      env: { ...objects, REPORTS: reports },
    });
  });

const project = host("Reports");
type Env = Cloudflare.InferEnv<typeof project>;
declare const ledger: (env: Env) => LedgerOf;

// Compile the signatures, never execute a provider, open a bucket or start a process.
export function checkTypes() {
  const stack = Alchemy.Stack(
    "Example",
    {
      providers: Cloudflare.providers(),
      state: Alchemy.localState(),
    },
    project.pipe(Effect.asVoid),
  );

  const services = (env: Env) => reportsLayer(env.REPORTS);
  RunnerObject({ programs: [check], ledger, services });

  // @ts-expect-error The tool's Reports requirement reaches the runner.
  RunnerObject({ programs: [check], ledger });
  // @ts-expect-error An empty layer cannot supply Reports.
  RunnerObject({ programs: [check], ledger, services: () => Layer.empty });

  const missing = Cloudflare.Worker("Project", { main: "./worker.ts", env: objects });
  // @ts-expect-error The Worker has no REPORTS binding.
  const readMissing = (env: Cloudflare.InferEnv<typeof missing>) => reportsLayer(env.REPORTS);

  // These pass. The same binding name and type can still point at the wrong bucket.
  const wrong = host("AnotherProjectsReports");
  const readWrong = (env: Cloudflare.InferEnv<typeof wrong>) => services(env);
  return { stack, readMissing, readWrong };
}
