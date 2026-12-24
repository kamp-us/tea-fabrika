// Audit trail: who asked for what, kept in the same commit as what came of it. It wraps a whole record of steps, so the
// program's own steps do not change. Written against the kernel's public face only.
import { Effect, Schema } from "effect";

import type { Commit, Step } from "../../../contenders/eventlog/kernel.ts";
import { emit, event, Reader } from "../../../contenders/eventlog/kernel.ts";

export const Asked = event("audit/asked", Schema.Struct({ step: Schema.String, input: Schema.Json }));

export const wrap = <Steps extends Record<string, Step<any, any, any>>>(steps: Steps): Steps =>
  Object.fromEntries(
    Object.entries(steps).map(([name, step]) => {
      const encode = Schema.encodeSync(Schema.toCodecJson(step.input));
      const decide = (input: any, gathered: any) =>
        Effect.andThen(emit(Asked({ step: name, input: encode(input) })), step.decide(input, gathered));
      return [name, { ...step, decide }];
    }),
  ) as Steps;

/** Every line of the trail, undone steps included, and whether the step stands today. */
export const trail = Reader.use((reader) =>
  Effect.map(Effect.all([reader.commits, reader.retracted]), ([commits, gone]) =>
    commits.flatMap((commit: Commit) =>
      commit.events
        .filter(Asked.is)
        .map((entry) => ({ at: commit.at, stands: !gone.has(commit.seq), ...Asked.decode(entry) })),
    ),
  ),
);
