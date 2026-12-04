import type { Parts } from "./process.ts";

/** What each program is made of, by the program: the public types carry the rest, and only this package reads it. */
const made = new WeakMap<object, Parts>();

/** Keeps what a program is made of, and gives the program back. */
export const register = <P extends object>(program: P, parts: Parts): P => {
  made.set(program, parts);

  return program;
};

/** What a program is made of. Anything not made by `Program.make` is a defect of its caller. */
export const partsOf = (program: object): Parts => {
  const found = made.get(program);

  if (found === undefined) {
    throw new Error("not a program made by Program.make");
  }

  return found;
};
