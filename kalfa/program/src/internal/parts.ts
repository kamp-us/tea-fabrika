import type { Effect, Schema } from "effect";
import type { Body } from "./step.ts";

/** What a program is made of, with its types erased: the run is generic in none of them, since the public types carry them. */
export interface Parts {
  readonly name: string;
  readonly hasArgs: boolean;
  /** The schema of the messages, kept so a message is saved in its JSON form. A program with no inputs has none. */
  readonly input: Schema.Top | undefined;
  readonly step: Body | undefined;
  readonly output: ((given: object) => Effect.Effect<unknown, unknown, unknown>) | undefined;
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
