// The thread `RunnerObject.test.ts` starts for R27 (ticket 4096): Node's own loader, with none of Vitest's aliases, loads the cloudflare entry point as a deploy
// tool does before it plans. It makes a class of each kind, as an app does, tries to make an object of each, and posts what each one threw.
import { parentPort } from "node:worker_threads";

import { Place } from "../internal/schemas.ts";
import { RegisteredRunnerObject, RunnerObject } from "./index.ts";

/** What making an object of each class threw: the texts from the error down through its causes, or none when it threw nothing. */
export type Thrown = Readonly<Record<"RunnerObject" | "RegisteredRunnerObject", readonly string[]>>;

const asked = () => {
  throw new Error("the build asked for the Ledger");
};

const texts = (error: unknown): readonly string[] =>
  error instanceof Error ? [error.message, ...texts(error.cause)] : [];

const made = (Class: new (ctx: never, env: unknown) => unknown): readonly string[] => {
  try {
    new Class({ id: { name: "place-a" } } as never, {});

    return [];
  } catch (error) {
    return texts(error);
  }
};

class Runner extends RunnerObject({ programs: [], ledger: asked }) {}

class Registered extends RegisteredRunnerObject({
  programs: [],
  place: Place.make("place-a"),
  ledger: asked,
}) {}

const thrown: Thrown = { RunnerObject: made(Runner), RegisteredRunnerObject: made(Registered) };

parentPort?.postMessage(thrown);
