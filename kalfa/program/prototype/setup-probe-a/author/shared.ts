// The parts of the three programs that no form changes. `ci`, `read_ticket` and `changerequest` keep their real declarations.
// The states and tools below are copies of what those files do not export.
import { Program, State, Tool } from "@kalfa/program";

import * as cr from "../../../../../.kalfa/packs/fabrika/changerequest.fab.ts";
import * as ci from "../../../../../.kalfa/packs/fabrika/ci.fab.ts";
import * as rt from "../../../../../.kalfa/packs/fabrika/tickets/read_ticket.fab.ts";
import { decl } from "../lib.ts";

export { ci, cr, rt };
const { Schema } = Program;

export const Ci = decl(ci.declaration);
export const ReadTicket = decl(rt.declaration);
export const ChangeRequest = decl(cr.declaration);

// ci
export const Observation = Schema.TaggedUnion({
  passed: ci.observe.events.passed.fields,
  failed: ci.observe.events.failed.fields,
  canceled: ci.observe.events.canceled.fields,
  unchecked: ci.observe.events.unchecked.fields,
});
export type Report = typeof ci.observed.answer.Type | typeof ci.checked.answer.Type;

// read_ticket
export const Found = Schema.TaggedUnion({
  found: rt.read.events.found.fields,
  missing: rt.read.events.missing.fields,
});
export const latest = State.make("latest", {
  schema: rt.declaration.outputs.answer,
  defaultValue: () => null,
});

// changerequest
export const Event = Schema.TaggedUnion({
  pushed: cr.declaration.events.pushed.fields,
  refused: cr.declaration.events.refused.fields,
  moved: cr.declaration.events.moved.fields,
});
const Late = Schema.Struct({ request: Program.DeliveryId, event: Event });
export const Saved = State.make("writer", {
  schema: Schema.Struct(cr.declaration.outputs),
  defaultValue: () => cr.empty,
});
export const Kept = State.make("kept", { schema: Schema.Array(Late), defaultValue: () => [] });
export const ToldTo = State.make("told", {
  schema: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  defaultValue: () => 0,
});
export const ended = Tool.make("changerequest.outcome", {
  parameters: cr.outcome.input,
  success: cr.outcome.answer,
  execute: (input) =>
    Program.gen(function* () {
      return yield* (yield* cr.Outcome).call(input);
    }),
});
export const look = Tool.make("changerequest.outside", {
  parameters: cr.outside.input,
  success: cr.outside.answer,
  execute: (input) =>
    Program.gen(function* () {
      return yield* (yield* cr.Outside).call(input);
    }),
});
export type Ports = Parameters<
  typeof cr.turn<
    | Program.Step
    | cr.Publish
    | cr.Outcome
    | cr.Outside
    | Program.Listed<typeof cr.published.answer.Type>
  >
>[0];
