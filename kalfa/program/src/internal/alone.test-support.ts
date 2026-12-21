import { Effect, Exit, Schema } from "effect";

import type * as State from "../State.ts";
import { definitionsOf } from "./deferred.ts";
import { mint } from "./delivery.ts";
import { type Args, given, hasArgs, messagesOf, type Parts } from "./parts.ts";
import { mintPid } from "./process.ts";
import { Names, runStep } from "./step.ts";
import { Uses } from "./tool.ts";

/** How one step alone ended, and each state's value after it, with the types erased. */
interface Alone {
  readonly exit: Exit.Exit<void, unknown>;
  readonly read: (state: State.Any) => unknown;
}

/** A state's value from its JSON form. */
const decoded = (state: State.Any, json: Schema.Json): unknown =>
  Schema.decodeUnknownSync(Schema.toCodecJson(state.schema))(json);

/**
 * One step of a program alone: the given values and the message go to their JSON form, as a real step's do, and the program's own step runs
 * on them, with no machine and no journal. The message gets a new delivery id and no metadata, as a plain value of the input stream does. A value or a message that cannot be saved is a defect of the step. It never fails: every way the
 * step ends is in `exit`.
 */
export const runAlone = (
  parts: Parts,
  message: unknown,
  options: { readonly states: ReadonlyArray<readonly [State.Any, unknown]>; readonly args: Args },
): Effect.Effect<Alone, never, unknown> =>
  Effect.gen(function* () {
    const names = new Names(parts.name);
    const messages = messagesOf(parts);
    const givenValues = new Map(options.states.map(([state, value]) => [state.name, value]));
    let model: Readonly<Record<string, Schema.Json>> = {};
    let writes: Readonly<Record<string, Schema.Json>> = {};

    const exit = yield* Effect.gen(function* () {
      model = Object.fromEntries(
        yield* Effect.forEach(options.states, ([state, value]) =>
          Schema.encodeEffect(Schema.toCodecJson(state.schema))(value).pipe(
            Effect.orDie,
            Effect.map((json) => [state.name, json] as const),
          ),
        ),
      );

      const json = yield* messages.save(message).pipe(Effect.orDie);

      if (parts.step === undefined) {
        return;
      }

      const id = yield* mint;
      // No journal: a tool runs its `execute` once per use, with the key of this step's new delivery id, and nothing is kept.
      const uses = new Uses(parts.name, id, [], definitionsOf(parts.input), () => Effect.void);
      // No process either: the step's process is its program, with a new pid, as a raw run call's is.
      const self = { name: parts.name, pid: yield* mintPid };
      const stepped = yield* runStep(
        names,
        parts.step,
        given(options.args, hasArgs(parts)),
        { message: json, states: model, delivery: { id, metadata: {} }, uses, self },
        messages.read,
        { span: "program.step", recovered: false },
      );

      writes = yield* stepped.pipe(Effect.map((ended) => ended.writes));
    }).pipe(Effect.exit);

    /** A write kept when the step ended well, else the value given in its JSON form, else the value given, else the first value. */
    const read = (state: State.Any): unknown => {
      const name = state.name;
      const written = writes[name];
      const saved = model[name];

      if (Exit.isSuccess(exit) && written !== undefined) {
        return decoded(state, written);
      }

      if (saved !== undefined) {
        return decoded(state, saved);
      }

      return givenValues.has(name) ? givenValues.get(name) : state.defaultValue();
    };

    return { exit, read };
  });
