import { Effect, Equal, Schema } from "effect";

import type { Starting } from "./facts.ts";
import { runnableOf } from "./parts.ts";
import { withoutStep } from "./step.ts";

const invalid = (reason: string) => Effect.die(new Error(reason));

/** The args a job was started with, as this program reads them. A record that it cannot read is a defect. */
export const savedArgs = Effect.fnUntraced(function* (start: Starting, program: object) {
  const { parts } = runnableOf(program);
  const hasArgs = Object.hasOwn(start, "args");
  if (hasArgs !== (parts.args !== undefined)) return yield* invalid("missing or unexpected args");
  const args =
    parts.args === undefined
      ? undefined
      : yield* Schema.decodeUnknownEffect(Schema.toCodecJson(parts.args), {
          onExcessProperty: "error",
        })(start.args).pipe(Effect.updateContext(withoutStep), Effect.orDie);
  // A permissive decoder can turn malformed text into a different value (for example NaN).
  // Require the wire form this exact program would have recorded.
  if (parts.args !== undefined) {
    const wire = yield* Schema.encodeUnknownEffect(Schema.toCodecJson(parts.args))(args).pipe(
      Effect.updateContext(withoutStep),
      Effect.orDie,
    );
    if (!Equal.equals(wire, start.args)) return yield* invalid("invalid argument encoding");
  }
  if (parts.checkArgs)
    yield* Effect.fromResult(parts.checkArgs(args, hasArgs ? 1 : 0)).pipe(Effect.orDie);
  return args;
});
/** The same args, once the program's needs are here too. */
export const argumentsOf = Effect.fnUntraced(function* (start: Starting, program: object) {
  const args = yield* savedArgs(start, program);
  const { prepare } = runnableOf(program).parts;
  if (prepare) yield* prepare({ args, hasArgs: Object.hasOwn(start, "args") }).pipe(Effect.orDie);
  return args;
});
