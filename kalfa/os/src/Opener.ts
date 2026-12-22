/** Opens a link in the person's own browser, where this terminal runs beside one. */
import { Effect } from "effect";

/** Starts a program with one argument. Gives its exit code, or nothing if it could not start or is still running. */
export type Run = (command: string, link: string) => Effect.Effect<number | undefined>;
export const opener =
  (_run: Run, _platform: NodeJS.Platform, _env: NodeJS.ProcessEnv) =>
  (_link: string): Effect.Effect<boolean> =>
    Effect.die(new Error("the opener is not built"));
