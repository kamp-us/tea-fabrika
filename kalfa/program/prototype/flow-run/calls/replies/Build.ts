// Throwaway example, with the proposed Program API and a single local turn.
import { Schema } from "effect";

import * as Program from "./program.ts";

export const Ticket = Schema.Int.pipe(Schema.brand("ticket"));
export const Agent = Schema.String.pipe(Schema.brand("agent"));
export const Commit = Schema.String.pipe(Schema.brand("git.commit"));

export const Build = Program.make("build", {
  args: { ticket: Ticket, by: Agent },
  inputs: {
    fix: Schema.Struct({ notes: Schema.String }).pipe(Program.replies("pushed", "stuck")),
  },
  events: {
    pushed: Schema.Struct({ head: Commit }),
    stuck: Schema.Struct({ why: Schema.String }),
  },
  outputs: {},
});

type Args = Program.Args<typeof Build>;
export type BuildReply = Program.ReplyFor<typeof Build, "fix">;
export type Turn = (request: Args & { notes?: string }) => BuildReply;

export const createBuildHandlers = (args: Args, turn: Turn) =>
  Build.of({
    started: () => turn(args),
    fix: ({ notes }) => turn({ ...args, notes }),
  });
