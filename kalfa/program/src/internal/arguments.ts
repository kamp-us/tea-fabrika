import { Effect, Equal, Schema } from "effect";

import type { Starting } from "./facts.ts";
import { runnableOf } from "./parts.ts";
import { withoutStep } from "./step.ts";

const invalid = (reason: string) => Effect.die(new Error(reason));

/** Reads the saved arguments of a start again. What their own code leaves to clean up runs right after it, with the same services. */
export const argumentsOf = Effect.fnUntraced(function* (start: Starting, program: object) {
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
  if (parts.prepare) yield* parts.prepare({ args, hasArgs }).pipe(Effect.orDie);
  return args;
}, Effect.scoped);
