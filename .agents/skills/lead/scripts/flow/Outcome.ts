// Outcome.ts: how the host step answers, in four verbs. Today's lead tooling, read through its
// module: `Outcome.done("pushed")`.
//
//   done   the step did its job
//   skip   nothing to do here, with the reason on record
//   send   go back to the named step, with the reason
//   stuck  stop; something broke, with the reason

import { Schema } from "effect";

export const Outcome = Schema.TaggedUnion({
  done: { reason: Schema.String },
  skip: { reason: Schema.String },
  send: { to: Schema.String, reason: Schema.String },
  stuck: { reason: Schema.String },
});

export type Outcome = typeof Outcome.Type;

export const done = (reason: string): Outcome => Outcome.cases.done.make({ reason });

export const skip = (reason: string): Outcome => Outcome.cases.skip.make({ reason });

export const send = (to: string, reason: string): Outcome => Outcome.cases.send.make({ to, reason });

export const stuck = (reason: string): Outcome => Outcome.cases.stuck.make({ reason });
