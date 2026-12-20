// Shared declaration examples. No native program, authority or runner.
import { enterStep, fail } from "./reader.mjs";

const bench = new Map([
  ["schedule", { step: "Step", fixed: "Duration", note: "Text" }],
  ["land", { ticket: "Ticket", notes: "Text" }],
  ["tracker", { provider: "StepOrActor" }],
  ["github_issues", { repo: "Text" }],
  ["write", { notes: "Text", branch: "Text" }],
  ["help", { program: "Program", process: "Process" }],
  ["deps", { program: "Program" }],
  ["watch_request", { request: "Ticket" }],
]);
const chooseProgram = (token, registry) => {
  const value = registry.get(token.value);
  if (!value || token.kind !== "word") fail(token, "Choose an imported program.", "program");
  return value;
};
export function checkCall(n, registry = new Map(), nesting = 0) {
  const signature = bench.get(n.program.value);
  if (!signature) fail(n.program, "No declaration in this demo.");
  const args = {};
  for (const { key, value: t } of n.fields) {
    const name = key.value.slice(2),
      value = t.value;
    const type = Object.hasOwn(signature, name) && signature[name];
    if (type === "StepOrActor" && t.kind === "word" && value.startsWith("@")) {
      args[name] = { actor: value };
      continue;
    }
    if (type !== "Step" && type !== "StepOrActor" && t.kind === "step") {
      fail(
        t,
        type === "Text"
          ? "This argument takes text. Put the words in quotes."
          : "This argument cannot take a step.",
        type === "Text" ? "text" : "unexpected-step",
      );
    }
    switch (type) {
      case "StepOrActor":
      case "Step": {
        if (t.kind !== "step")
          fail(
            t,
            type === "StepOrActor"
              ? "Supply a step in parentheses or an actor."
              : "Expected a step. Put the call in parentheses.",
            type === "StepOrActor" ? "step-or-actor" : "step",
          );
        args[name] = checkCall(t.child, registry, enterStep(nesting, t));
        break;
      }
      case "Duration": {
        const factor = value.endsWith("min") ? 60 : value.endsWith("sec") ? 1 : 0;
        const count = value.slice(0, -3);
        if (!factor || !count || ![...count].every((c) => "0123456789".includes(c)))
          fail(t, "Use a duration like 5min.", "duration");
        args[name] = { seconds: Number(count) * factor };
        break;
      }
      case "Ticket":
        if (!value || ![...value].every((c) => "0123456789".includes(c)))
          fail(t, "Expected a ticket number.", "ticket");
        args[name] = Number(value);
        break;
      case "Text":
        args[name] = value;
        break;
      case "Program":
        args[name] = chooseProgram(t, registry);
        break;
      case "Process":
        if (t.kind !== "word" || !value.startsWith("@")) fail(t, "Expected a process.");
        args[name] = { actor: value };
        break;
      default:
        fail(key, "Unknown argument.", "unknown");
    }
  }
  return {
    program: n.program.value,
    name: n.alias?.value,
    args,
    bindings: Object.fromEntries(n.bindings.map((p) => [p.key.value, p.value.value])),
  };
}
