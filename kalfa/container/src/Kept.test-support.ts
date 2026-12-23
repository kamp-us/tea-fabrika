/** A process that starts one job and may be killed at any moment. Node runs this file directly, outside Vitest. */
import { NodeServices } from "@effect/platform-node";
import { Effect, Schema } from "effect";

import { Job, make, Spec, Start } from "./index.ts";

/** What the process is told, as one argument. */
export const Told = Schema.fromJsonString(
  Schema.Struct({
    tool: Schema.String,
    spec: Spec,
    start: Start,
    command: Schema.NonEmptyArray(Schema.String),
    bytes: Schema.Int,
  }),
);

if (import.meta.main) {
  const program = Effect.gen(function* () {
    const { tool, spec, start, command, bytes } = yield* Schema.decodeUnknownEffect(Told)(
      process.argv[2],
    );
    const containers = yield* make({ tool });
    process.stdout.write("asks\n");
    yield* containers.kept(spec, start).run(Job.make({ command, bytes }));
    process.stdout.write("started\n");
  });
  await Effect.runPromise(program.pipe(Effect.provide(NodeServices.layer)));
}
