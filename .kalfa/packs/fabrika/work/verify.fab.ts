import { Schema } from "effect";

import {
  Program,
  type Event,
  type Failure,
} from "../../../../kalfa/fabsh/prototype/fabrika/native/program.ts";
import {
  Reason,
  VerifiedWorktree,
  Worktree,
} from "../../../../kalfa/fabsh/prototype/fabrika/native/work-schemas.ts";

const Check = Schema.Struct({ worktree: Worktree });

export const declaration = Program.make("verify", {
  args: {},
  inputs: { check: Check },
  events: { verified: Schema.Struct({ checked: VerifiedWorktree }), failed: Reason },
  outputs: {},
});

export interface Verifier {
  check(data: typeof Check.Type, inputId: string): Event<typeof declaration> | Failure;
}

export const implementation = Program.implement(
  declaration,
  ({ verifier }: { verifier: Verifier }) => {
    if (typeof verifier?.check !== "function") throw new Error("Verify requires a check operation");
    return { check: (data, inputId) => verifier.check(data, inputId) };
  },
);
