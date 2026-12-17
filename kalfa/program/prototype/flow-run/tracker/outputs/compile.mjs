// Throwaway checker shared by the outputs and choices examples.
import { Schema } from "effect";
import { declare, F } from "../../declare.ts";
import { expose, programs } from "../outcomes/check.mjs";

const args = { ticket: "7", builder: "@forge", reviewer: "@scout" };
const news = declare("announce", {
  args: {},
  inputs: programs.announce.inputs,
  events: { published: {}, failed: { why: F.text } },
});
const followup = declare("remind", {
  args: {},
  inputs: { request: { ticket: F.ticket, count: F.count } },
  events: { sent: {}, failed: { why: F.text } },
});
const pack = { ...programs, announce: news, remind: followup };
// A domain type, defined once. The two cases stay distinct when only one is possible.
const recorded = Schema.TaggedStruct("closed", { closure: pack.close.events.closed.closure.schema });
const outstanding = Schema.TaggedStruct("remaining", { ticket: F.ticket.schema, count: F.count.schema });
const decision = { kind: "tracker.decision", schema: Schema.Union([recorded, outstanding]) };
const closedCase = { kind: "tracker.closed", schema: recorded, parent: decision };
const remainingCase = { kind: "tracker.remaining", schema: outstanding, parent: decision };
const success = (edge) => edge.target.ending === "done" || edge.cap?.then.ending === "done";
function compile(name, text, registry = pack, supplied = args) {
  const names = [];
  const source = text.replace(/^outputs (.+)$/m, (_, list) => {
    names.push(...list.split(", "));
    return "";
  });
  const file = expose(name, source.replace("-> land_finished", "-> land_finished {}"), registry, supplied);
  const done = {};
  const exits = file.data.edges.filter(success);
  for (const edge of exits) {
    const program = file.data.steps.find((s) => s.name === edge.from).program;
    const fields = registry[program].events[edge.event];
    for (const field of names) {
      if (!fields?.[field]) file.diagnostics.push(edge.text + " cannot supply " + field);
      else if (done[field]?.parent && done[field].parent === fields[field].parent && done[field] !== fields[field])
        done[field] = done[field].parent;
      else if (done[field] && done[field] === fields[field].parent) continue;
      else if (done[field] && done[field].kind !== fields[field].kind)
        file.diagnostics.push(edge.text + " supplies a different type of " + field);
      else done[field] = fields[field];
    }
  }
  if (names.length && !exits.length) file.diagnostics.push("no success to supply the output");
  file.visible.events.done = done;
  return file;
}
// Instead of a second language construct, try a single field whose type already
// describes both cases. This variant changes the illustrative close event payload.
const alternate = {
  ...pack,
  close: {
    ...pack.close,
    events: { ...pack.close.events, closed: { decision: closedCase }, remaining: { decision: remainingCase } },
  },
  notify: declare("notify", { args: {}, inputs: { send: { decision } }, events: followup.events }),
};

export { success, compile, pack, alternate, decision, closedCase, remainingCase, recorded, outstanding };
