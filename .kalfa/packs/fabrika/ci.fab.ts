// Executable design rehearsal. The eventual author imports Program from @kalfa/program.
import { Schema } from "effect";

import {
  Program,
  type Event,
  type Failure,
} from "../../../kalfa/fabsh/prototype/fabrika/native/program.ts";
import { Commit, Text } from "../../../kalfa/fabsh/prototype/fabrika/native/work-schemas.ts";

const Account = Schema.NonEmptyString.pipe(Schema.brand("fabrika.account")).annotate({
  identifier: "account",
});
const CommitBody = Schema.Struct({ commit: Commit });

export const declaration = Program.make("ci", {
  args: {},
  inputs: {
    observe: CommitBody,
    check: CommitBody,
  },
  events: {
    unchecked: CommitBody,
    passed: CommitBody,
    failed: Schema.Struct({ why: Text }),
    canceled: Schema.Struct({ account: Account }),
  },
  outputs: {},
});

export type Check = Event<typeof declaration, "passed" | "failed" | "canceled">;
export type Observation = Check | Event<typeof declaration, "unchecked">;

export interface Checks {
  observe(data: typeof CommitBody.Type, inputId: string): Observation | Failure;
  check(data: typeof CommitBody.Type, inputId: string): Check | Failure;
}

export type Services = { checks: Checks };

export const implementation = Program.implement(declaration, ({ checks }: Services) => {
  if (typeof checks?.observe !== "function" || typeof checks.check !== "function") {
    throw new Error("CI requires both check operations");
  }
  return {
    observe: (data, inputId) => checks.observe(data, inputId),
    check: (data, inputId) => checks.check(data, inputId),
  };
});
