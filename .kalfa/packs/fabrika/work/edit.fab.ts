import { Schema } from "effect";

import {
  Program,
  type Event,
  type Failure,
} from "../../../../kalfa/fabsh/prototype/fabrika/native/program.ts";
import {
  Agent,
  Brief,
  Plan,
  Reason,
  Text,
  Ticket,
  Worktree,
} from "../../../../kalfa/fabsh/prototype/fabrika/native/work-schemas.ts";

const Write = Schema.Struct({ brief: Brief, plan: Plan });
const Fix = Schema.Struct({ notes: Text });

export const declaration = Program.make("edit", {
  args: { ticket: Ticket, by: Agent },
  inputs: { write: Write, fix: Fix },
  events: { edited: Schema.Struct({ worktree: Worktree }), stuck: Reason },
  outputs: {},
});

export interface Editor {
  write(data: typeof Write.Type, inputId: string): Event<typeof declaration> | Failure;
  fix(data: typeof Fix.Type, inputId: string): Event<typeof declaration> | Failure;
}

export const implementation = Program.implement(declaration, ({ editor }: { editor: Editor }) => {
  if (typeof editor?.write !== "function" || typeof editor.fix !== "function") {
    throw new Error("Edit requires both builder operations");
  }
  return {
    write: (data, inputId) => editor.write(data, inputId),
    fix: (data, inputId) => editor.fix(data, inputId),
  };
});
