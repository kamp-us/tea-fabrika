import type { Program } from "@kalfa/program";
import type { Schema } from "effect";
import { Context } from "effect";

import type { Supplies } from "./Given.ts";

/** A host that has nothing of its own for its programs. */
export const none: Supplies = { installer: Context.empty(), host: Context.empty() };

/** Reads each job with the program this picks, which is given nothing. */
export const bare = <F extends (start: never, options?: never) => Program.Any | undefined>(
  pick: F,
) =>
  Object.assign(pick, {
    given: (_program: object): Context.Context<never> => Context.empty(),
    lacksHelper: () => undefined,
  });

/** The build a registry says its process runs, for a law that asks in the name of a process and is none. */
export const Writer = Context.Reference<Schema.Json | undefined>("@kalfa/program/Writer", {
  defaultValue: () => undefined,
});
