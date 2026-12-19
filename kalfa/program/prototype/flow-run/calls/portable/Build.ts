// Throwaway. The checker can read this file without loading either builder.
import { Schema } from "effect";

import * as Program from "./program.ts";

const Ticket = Schema.Int.pipe(Schema.brand("ticket"));
const Agent = Schema.String.pipe(Schema.brand("agent"));
export const Commit = Schema.String.pipe(Schema.brand("git.commit"));

export const Build = Program.make("build", {
  args: { ticket: Ticket, by: Agent },
  inputs: { fix: Schema.Struct({ notes: Schema.String }) },
  events: {
    pushed: Schema.Struct({ head: Commit }),
    stuck: Schema.Struct({ why: Schema.String }),
  },
  outputs: {},
});
