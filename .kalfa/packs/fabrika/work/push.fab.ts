import { Schema } from "effect";

import {
  Program,
  type Event,
  type Failure,
} from "../../../../kalfa/fabsh/prototype/fabrika/native/program.ts";
import {
  Duration,
  Reason,
  VerifiedWorktree,
} from "../../../../kalfa/fabsh/prototype/fabrika/native/work-schemas.ts";
import { Commit } from "../ci.fab.ts";

const Submit = Schema.Struct({ checked: VerifiedWorktree });

export const declaration = Program.make("push", {
  args: { reviewMaxAge: Duration },
  inputs: { submit: Submit },
  events: { pushed: Schema.Struct({ commit: Commit }), stuck: Reason },
  outputs: {},
});

export interface Writer {
  submit(data: typeof Submit.Type, inputId: string): Event<typeof declaration> | Failure;
}

export const implementation = Program.implement(declaration, ({ writer }: { writer: Writer }) => {
  if (typeof writer?.submit !== "function") throw new Error("Push requires a submit operation");
  return { submit: (data, inputId) => writer.submit(data, inputId) };
});
