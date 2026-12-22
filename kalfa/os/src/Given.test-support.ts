import type { Schema } from "effect";
import { Context } from "effect";

import type { Supplies } from "./Given.ts";

/** A host that has nothing of its own for its programs. */
export const none: Supplies = { installer: Context.empty(), host: Context.empty() };

/** The build a registry says its process runs, for a law that asks in the name of a process and is none. */
export const Writer = Context.Reference<Schema.Json | undefined>("@kalfa/program/Writer", {
  defaultValue: () => undefined,
});
