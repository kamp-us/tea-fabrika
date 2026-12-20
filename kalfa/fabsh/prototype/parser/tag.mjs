// JS embedding experiment. The reader sees the template, never the values.
import { checkCall } from "./check.mjs";
import { readFab } from "./reader.mjs";

const sites = new WeakMap(),
  steps = new WeakMap();

function compile(raw) {
  const holes = new Map();
  let text = raw[0];
  for (let i = 1; i < raw.length; i++) {
    const start = text.length;
    text += "$arg" + i;
    holes.set(start, { end: text.length, index: i - 1 });
    text += raw[i];
  }
  const { nodes, errors } = readFab(text, "prompt");
  if (errors.length) throw new SyntaxError(errors[0].message);
  const [root] = nodes;
  if (nodes.length !== 1 || root.kind !== "start" || root.alias)
    throw new SyntaxError("Supply one unnamed step.");
  // A dollar word is already legal fabsh. Its location, not its spelling,
  // distinguishes a JS hole from literal text in this trial.
  const slots = new Map();
  function collect(node) {
    if (node.program.value.startsWith("$"))
      throw new SyntaxError("Keep the program name in the template.");
    for (const { value } of node.fields) {
      if (value.kind === "step") collect(value.child);
      if (value.kind !== "word" || !value.value.startsWith("$")) continue;
      const hole = holes.get(value.start);
      if (hole?.end !== value.end) throw new SyntaxError("Supply a whole argument value.");
      slots.set(value, hole.index);
    }
  }
  collect(root);
  if (slots.size !== holes.size)
    throw new SyntaxError("Interpolate a whole value, outside quotes.");
  return { root, slots };
}

function bind(node, slots, values) {
  const fields = node.fields.map(({ key, value }) => {
    if (value.kind === "step")
      return { key, value: { ...value, child: bind(value.child, slots, values) } };
    if (!slots.has(value)) return { key, value };
    const v = values[slots.get(value)];
    const at = { start: value.start, end: value.end };
    if (steps.has(v)) return { key, value: { ...at, kind: "step", child: steps.get(v) } };
    if (typeof v === "string") return { key, value: { ...at, kind: "quoted", value: v } };
    if (Number.isSafeInteger(v) && v >= 0)
      return { key, value: { ...at, kind: "word", value: String(v) } };
    throw Object.assign(new TypeError("Supply text, a nonnegative safe integer or a step."), {
      slot: slots.get(value) + 1,
    });
  });
  return { ...node, fields };
}

function freeze(value) {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function step(strings, ...values) {
  if (
    !Array.isArray(strings?.raw) ||
    !Object.isFrozen(strings.raw) ||
    strings.raw.length !== values.length + 1
  )
    throw new TypeError("Use step as a template tag.");
  if (!sites.has(strings)) sites.set(strings, compile(strings.raw));
  const { root, slots } = sites.get(strings);
  const syntax = bind(root, slots, values);
  // This is only the trial declaration check. No program lookup or execution.
  try {
    const value = freeze(checkCall(syntax));
    steps.set(value, syntax);
    return value;
  } catch (error) {
    if (!error.code) throw error;
    // Only an outer argument range can identify a substitution at this JS site.
    const hit =
      error.code === "depth"
        ? undefined
        : [...slots].find(([token]) => token.start === error.start && token.end === error.end);
    const hints = new Map([
      ["step", "Pass a step made with fab.step."],
      ["step-or-actor", "Pass a step made with fab.step or write the actor in the template."],
      ["text", "Pass text in this slot."],
    ]);
    const message = hit ? (hints.get(error.code) ?? error.message) : error.message;
    throw Object.assign(new TypeError(message), {
      code: error.code,
      slot: hit ? hit[1] + 1 : undefined,
    });
  }
}
export const fab = Object.freeze({ step });
