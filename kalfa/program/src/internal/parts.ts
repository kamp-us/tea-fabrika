import { Effect, type Result, Schema } from "effect";

import type * as State from "../State.ts";
import type { Declaration, Fields, InvalidProgram } from "./declaration.ts";
import type { Start } from "./process.ts";
import type { Body, Message } from "./step.ts";
import type { Policy } from "./supervise.ts";

/** What a program is made of, with its types erased: the run is generic in none of them, since the public types carry them. */
export interface Parts {
  readonly states?: ReadonlyMap<string, State.Any>;
  readonly declaration?: Declaration;
  readonly committed?: Effect.Effect<void, unknown, unknown>;
  readonly name: string;
  /** The schema of the args a process is started with, kept so a host that sleeps saves them in their JSON form. A program with none has none. */
  readonly args: Schema.Top | undefined;
  /** The schema of the messages, kept so a message is saved in its JSON form. A program with no inputs has none. */
  readonly input: Schema.Top | undefined;
  /** Original payload schemas for named inputs, before the host wraps each in a tagged message. */
  readonly inputFields?: Fields;
  readonly init: ((given: object) => Effect.Effect<unknown, unknown, unknown>) | undefined;
  readonly step: Body | undefined;
  readonly output: ((given: object) => Effect.Effect<unknown, unknown, unknown>) | undefined;
  /** The schema of what the program shows, kept so a page decodes it and the code that writes `shown` entries encodes it. */
  readonly outputs: Schema.Top | undefined;
  /** Checks decoded args before a host can lose fields while encoding them. */
  readonly checkArgs?: (args: Args, argumentCount?: number) => Result.Result<void, InvalidProgram>;
  /** The checks a declared entry needs before a life starts or resumes. */
  readonly prepare?: ((start: Start) => Effect.Effect<void, InvalidProgram>) | undefined;
}

const registry = new WeakMap<object, Parts>();

/** Notes what a program is made of, under the program itself. */
export const register = <P extends object>(program: P, parts: Parts): P => {
  registry.set(program, parts);

  return program;
};

/** What a program is made of. Anything not made by `Program.make` is a defect. */
export const partsOf = (program: object): Parts => {
  const found = registry.get(program);

  if (found === undefined) {
    throw new Error("not a program made by Program.make");
  }

  return found;
};

/** A program a start can run: its parts, and its restart policy when it is supervised. */
interface Runnable {
  readonly parts: Parts;
  readonly policy: Policy | undefined;
}

const supervisedRegistry = new WeakMap<object, Runnable>();

/** Notes a supervised program's parts and restart policy, under the supervised program itself. No combinator reads them; a start does. */
export const registerSupervised = <P extends object>(
  program: P,
  parts: Parts,
  policy: Policy,
): P => {
  supervisedRegistry.set(program, { parts, policy });

  return program;
};

/** What a start runs: a supervised program's parts and policy, or a program's parts with no policy. Anything else is a defect. */
export const runnableOf = (program: object): Runnable =>
  supervisedRegistry.get(program) ?? { parts: partsOf(program), policy: undefined };

/** The values a process was started with. The program's types say what they are; the args schema in `Parts` saves and reads them. */
export type Args = unknown;

/** Whether a program declares args. */
export const hasArgs = (parts: Parts): boolean => parts.args !== undefined;

export const given = (args: Args, hasArgs: boolean): object => (hasArgs ? { args } : {});

/**
 * The codec of a program's messages for the journal: a message to and from the JSON form the log keeps. A program with no inputs takes no
 * message, so its codec only checks JSON.
 */
export const messagesOf = (parts: Parts) => {
  const codec = parts.input === undefined ? Schema.Json : Schema.toCodecJson(parts.input);

  return {
    save: (message: Message): Effect.Effect<Schema.Json, unknown, unknown> =>
      Schema.encodeUnknownEffect(codec)(message),
    read: (json: Schema.Json): Effect.Effect<Message, unknown, unknown> =>
      Schema.decodeUnknownEffect(codec)(json),
  };
};

/** Freeze the start's wire value before admission. Init and every restart see only the round trip. */
export const snapshot = Effect.fnUntraced(function* (
  parts: Parts,
  child: { readonly args?: unknown },
) {
  const supplied = Object.hasOwn(child, "args");
  if (parts.checkArgs !== undefined)
    yield* Effect.fromResult(parts.checkArgs(child.args, supplied ? 1 : 0));
  if (parts.args === undefined) {
    if (supplied) return yield* Effect.die(new TypeError("unexpected arguments"));
    return { value: undefined, fields: {} };
  }
  if (!supplied) return yield* Effect.die(new TypeError("missing arguments"));
  const codec = Schema.toCodecJson(parts.args);
  const encoded = yield* Schema.encodeUnknownEffect(codec, { onExcessProperty: "error" })(
    child.args,
  );
  const json = yield* Schema.decodeUnknownEffect(Schema.Json)(encoded);
  const args = structuredClone(json);
  const value = yield* Schema.decodeUnknownEffect(codec)(structuredClone(args));
  return { value, fields: { args } };
});
