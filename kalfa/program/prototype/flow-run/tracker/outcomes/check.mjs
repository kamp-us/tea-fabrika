// Throwaway. Can a caller confuse a successful flow with a recorded close?
import { readFileSync } from "node:fs";
import { Schema } from "effect";
import { check, first, handle } from "../../data.ts";
import { declare, F } from "../../declare.ts";
import { lines, parse, resolve } from "../../parse.ts";
import { declarations, starts } from "../demo.mjs";

const load = (name) => readFileSync(new URL(name + ".fab", import.meta.url), "utf8");
const named = (kind) => ({ kind, schema: Schema.String.pipe(Schema.brand(kind)) });
const evidence = named("tracker.evidence");
const closure = named("tracker.closure");
const why = { why: F.text };
const ticket = { ticket: F.ticket };
const verify = (name, fields) =>
  declare(name, {
    args: ticket,
    inputs: { check: fields },
    events: { verified: { evidence }, rejected: why },
  });
export const programs = {
  ...declarations,
  verify_merge: verify("verify_merge", { head: F.commit }),
  verify_print: verify("verify_print", { order: F.text }),
  match: declare("match", {
    args: { order: F.ticket, judge: F.text },
    inputs: { ...declarations.match.inputs, pick: { side: F.text } },
    events: { ...declarations.match.events, picked: { order: F.text, clip: F.text }, declined: why, expired: why },
  }),
  close: declare("close", {
    args: ticket,
    inputs: { close: { evidence } },
    events: { closed: { closure }, remaining: { ...ticket, count: F.count }, changed: why, failed: why },
  }),
  announce: declare("announce", { args: {}, inputs: { publish: { closure } }, events: {} }),
};

// The old parser wants quotes, and has no bare event target. Model each explicit export as
// a send to an observer. Its field kinds come from the source, never the chosen public name.
const quoted = (text) => text.replace(/^from (\S+) use /gm, 'from "$1" use ');
const report = (data, declarations, file) => check(data, declarations, { file }).map((d) => d.message);
export function expose(name, text, registryPrograms = programs, given = starts[name]) {
  const old = lines(quoted(text))
    .map((line) => line.replace(/-> (\w+) (\{.*\})$/u, "-> @observer.$1 $2"))
    .join("\n");
  const script = parse(old);
  const step = (id) => registryPrograms[script.steps.find((s) => s.name === id).program];
  const exports = {};
  const imports = script.uses.flatMap((u) => u.names);
  for (const s of script.steps) if (!imports.includes(s.program)) throw Error("Missing import: " + s.program);
  for (const { from, event, target } of script.edges) {
    if (target.to !== "observer") continue;
    const fields = step(from).events[event];
    if (exports[target.input]) throw Error("This experiment uses one source per public event");
    exports[target.input] = Object.fromEntries(
      Object.entries(target.wrote).map(([key, field]) => [key, fields[field]]),
    );
  }
  const observer = declare("observer", { args: {}, inputs: exports, events: {} });
  const registry = { ...registryPrograms, observer };
  const data = resolve(
    { ...script, steps: [...script.steps, { program: "observer", name: "observer", args: {} }] },
    given,
    registry,
  );
  const args = Object.fromEntries(script.args.map((a) => [a.name, registryPrograms[a.like.program].args[a.like.arg]]));
  const inputs = Object.fromEntries(script.inputs.map((i) => [i.name, step(i.to).inputs[i.input]]));
  const visible = declare(name, { args, inputs, events: { ...exports, done: {}, stopped: why } });
  return { data, visible, diagnostics: report(data, registry, true) };
}
function room(land, line = "@t7: closed -> @news.publish", destination = programs.announce) {
  const text = quoted(load("room").replace("@t7: closed -> @news.publish", line));
  const registry = { ...programs, land: land.visible, announce: destination };
  const data = resolve(parse(text), {}, registry);
  return { data, diagnostics: report(data, registry, false) };
}
const explain = (label, result) => console.log(label, result.diagnostics.join(" / ") || "accepted");
// This local proposal checks only these two scripts. Every unconditional success
// shares a trigger with exactly one promised and correctly typed public result.
// No claims about arbitrary graph reachability, caps, or a step actually finishing.
const outcomes = programs.close.events;
export function successfulResults(flow, choices, expected = outcomes) {
  const { data, visible } = flow;
  const diagnostics = [];
  for (const edge of data.edges) {
    if (edge.cap?.then.ending === "done" || (edge.cap && edge.target.ending === "done")) {
      diagnostics.push("conditional success outside this experiment");
    }
    if (edge.target.ending !== "done") continue;
    const same = data.edges.filter(
      (e) => !e.cap && e.from === edge.from && e.event === edge.event && e.target.to === "observer",
    );
    if (same.length !== 1 || !choices.includes(same[0].target.input)) {
      diagnostics.push(edge.text + " needs one of " + choices.join(", "));
      continue;
    }
    const event = same[0].target.input;
    for (const [key, field] of Object.entries(expected[event])) {
      if (visible.events[event]?.[key]?.kind !== field.kind)
        diagnostics.push(event + " needs " + key + " of type " + field.kind);
    }
  }
  return { diagnostics };
}

if (import.meta.main) {
  const land = expose("land", load("land"));
  const meteor = expose("meteor", load("meteor"));
  const listener = room(land);
  explain("land", land);
  explain("meteor", meteor);
  explain("room listens to closed", listener);
  explain("use done as closure", room(land, "@t7: done -> @news.publish"));
  explain("use an open ticket id as closure", room(land, "@t7: remaining -> @news.publish { closure: ticket }"));
  const renamed = expose(
    "land",
    load("land").replace(
      "@closer: closed     -> closed { closure: closure }",
      "@merger: landed -> closed { closure: head }",
    ),
  );
  explain("rename a commit to closure and call the event closed", room(renamed));
  explain(
    "skip the evidence check",
    expose("land", load("land").replace("@evidence.check", "@closer.close { evidence: head }")),
  );
  explain("forget a Tracker outcome", expose("land", load("land").replace(/^@closer: remaining.*$/gm, "")));
  explain(
    "unsafe control, publish takes no fields",
    room(land, "@t7: done -> @news.publish", { ...programs.announce, inputs: { publish: {} } }),
  );

  const either = ["closed", "remaining"];
  explain("success means closed or remaining in land", successfulResults(land, either));
  explain("success means closed in meteor", successfulResults(meteor, ["closed"]));
  explain("promise closure on every land success", successfulResults(land, ["closed"]));
  const missing = expose("land", load("land").replace(/^@closer: remaining +-> remaining.*$/gm, ""));
  explain("old check when a path only says done", missing);
  explain("proposed check when a path only says done", successfulResults(missing, either));
  const loose = expose("meteor", load("meteor").replace("remaining  -> stopped!", "remaining  -> done!"));
  explain("accidentally finish a partial order", successfulResults(loose, ["closed"]));

  // Drive the last branch by hand with the original step handler. Values below stand for
  // a Ledger entry, one open criterion, or a recorded print. No GitHub call or printing.
  function finish(name, flow, event, fields) {
    const heard = { from: "closer", event, seq: 1, fields };
    const child = handle(flow.data, first, heard);
    const output = child.actions.map((a) => (a._tag === "end" ? a.ending : [a.input, a.fields]));
    console.log(name, event, "->", JSON.stringify(output));
    if (name !== "land") return;
    const publication = child.actions.find((a) => a.to === "observer");
    if (publication?.input !== "closed") return;
    const sent = { from: "t7", event: publication.input, seq: 1, fields: publication.fields };
    const delivery = handle(listener.data, first, sent);
    const replay = handle(listener.data, delivery.state, sent);
    const count = (result) => result.actions.filter((a) => a._tag === "send").length;
    console.log("news.publish sends", count(delivery), "same event again", count(replay));
  }
  finish("land", land, "remaining", { ticket: "7", count: 1 });
  finish("land", land, "closed", { closure: "ticket/7/entry/26" });
  finish("meteor", meteor, "remaining", { ticket: "42", count: 1 });
  finish("meteor", meteor, "closed", { closure: "ticket/42/entry/8" });
  finish("land", land, "changed", { why: "Noor reopened a criterion" });
}
