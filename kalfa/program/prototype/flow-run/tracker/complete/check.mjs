// Throwaway. Use the draft results line to check both scripts and their caller.
import { readFileSync } from "node:fs";
import { first, handle } from "../../data.ts";
import { declare, F } from "../../declare.ts";
import { expose, programs, successfulResults } from "../outcomes/check.mjs";

const load = (name) => readFileSync(new URL(name + ".fab", import.meta.url), "utf8");
function checked(name, text, registry, args) {
  const promised = {};
  const draft = text.replace(/^results (.+)$/m, (_, list) => {
    for (const ref of list.split(", ")) {
      const [program, event] = ref.split(".");
      const fields = registry[program]?.events[event];
      if (!fields || promised[event]) throw Error("Unknown or repeated result " + ref);
      promised[event] = fields;
    }
    return "";
  });
  // The old reader needs an explicit empty field list for a bare event with no fields.
  const flow = expose(name, draft.replace("-> land_finished", "-> land_finished {}"), registry, args);
  const choices = Object.keys(promised);
  if (choices.length) flow.diagnostics.push(...successfulResults(flow, choices, promised).diagnostics);
  console.log(name, flow.diagnostics.length ? flow.diagnostics.join(" / ") : "accepted");
  return flow;
}
const landText = load("land");
const callerText = load("ticket7");
const land = checked("land", landText, programs, { ticket: "7", builder: "@forge", reviewer: "@scout" });
checked("meteor", load("meteor"), programs, { ticket: "42", judge: "@noor" });
const registry = {
  ...programs,
  land: land.visible,
  announce: declare("announce", {
    args: {},
    inputs: programs.announce.inputs,
    events: { published: {}, failed: { why: F.text } },
  }),
  remind: declare("remind", {
    args: {},
    inputs: { request: { ticket: F.ticket, count: F.count } },
    events: { sent: {}, failed: { why: F.text } },
  }),
};
const caller = checked("ticket7", callerText, registry, {});
console.log("\nThree deliberately broken edits");
checked(
  "ticket7",
  callerText.replace("@t7: done        -> land_finished", "@t7: done        -> @news.publish"),
  registry,
  {},
);
checked("land", landText.replace(", close.remaining", ""), programs, {
  ticket: "7",
  builder: "@forge",
  reviewer: "@scout",
});
checked("land", landText.replace(/^@closer: remaining +-> remaining .*$/m, ""), programs, {
  ticket: "7",
  builder: "@forge",
  reviewer: "@scout",
});

// Only step events are supplied by hand. Print the actions they actually cause.
function walk(label, outcome, fields) {
  console.log("\n" + label);
  let child = first;
  let parent = first;
  let seq = 0;
  let notice;
  const describe = (a) =>
    a._tag === "end"
      ? a.ending + "!"
      : a._tag === "send"
        ? (a.to === "observer" ? "emit " : "@" + a.to + ".") + a.input + " " + JSON.stringify(a.fields)
        : a.note;
  function react(flow, state, from, event, fields, number) {
    const r = handle(flow.data, state, { from, event, fields, seq: number });
    console.log(from, event, "->", r.actions.map(describe).join(" and "));
    return r;
  }
  for (const [from, event, data] of [
    ["builder", "pushed", { head: "c11" }],
    ["ci", "passed", { head: "c11" }],
    ["reviewer", "approved", { head: "c11" }],
    ["merger", "landed", { head: "c11" }],
    ["evidence", "verified", { evidence: "ticket/7/merge/c11" }],
    ["closer", outcome, fields],
  ]) {
    const r = react(land, child, from, event, data, 1);
    child = r.state;
    if (from !== "closer") continue;
    for (const action of r.actions) {
      const isEvent = action.to === "observer";
      if (!isEvent && action._tag !== "end") continue;
      const key = isEvent ? action.input : action.ending;
      const body = isEvent ? action.fields : action.why ? { why: action.why } : {};
      const next = react(caller, parent, "t7", key, body, ++seq);
      parent = next.state;
      if (isEvent) {
        notice = next.actions.find((a) => a._tag === "send" && a.to !== "observer")?.to;
        const retry = handle(caller.data, parent, { from: "t7", event: key, fields: body, seq });
        console.log("same event again -> additional sends", retry.actions.filter((a) => a._tag === "send").length);
        parent = retry.state;
      }
    }
  }
  if (notice) react(caller, parent, notice, notice === "news" ? "published" : "sent", {}, 1);
}
walk("Screenshot missing", "remaining", { ticket: "7", count: 1 });
walk("Screenshot already attached", "closed", { closure: "ticket/7/entry/26" });
walk("Noor reopened the criterion while the merge was in flight", "changed", { why: "criterion reopened" });
