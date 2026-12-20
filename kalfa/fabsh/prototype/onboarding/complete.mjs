// Throwaway. The host supplies only what this caller can currently see.
// Both the key handler and the agent ask this question about their own text.
import { position, suggestions } from "./draft.mjs";

export function complete({ line, cursor = line.length }, view) {
  if (
    line.includes("\n") ||
    line.includes("\r") ||
    !Number.isSafeInteger(cursor) ||
    cursor < 0 ||
    cursor > line.length ||
    (cursor > 0 && line.codePointAt(cursor - 1) > 0xffff)
  )
    return { _tag: "invalid" };
  if (!line.trim()) return { _tag: "empty" };
  const slot = position(line, "prompt", cursor);
  if (!slot) return { _tag: "none" };
  if (slot.kind === "new-name") return { _tag: "hint", hint: "a new name" };
  if (!view) return { _tag: "unavailable" };

  const { start, end, prefix } = slot;
  const signature = slot.input
    ? view.inputs.get(slot.actor)?.get(slot.input)
    : view.programs.get(slot.program);
  const matching = (names) =>
    names.filter((name) => name.toLowerCase().startsWith(prefix.toLowerCase()));
  function choices(kind, names) {
    if (!names.length) return { _tag: "no-match", kind };
    // An edit can supply a missing space. A candidate's name has no such space.
    const gap =
      start === end && start > 0 && ![" ", "\t", "("].includes(line[start - 1]) ? " " : "";
    return {
      _tag: "choices",
      kind,
      start,
      end,
      choices: names.map((name) => ({ name, insert: gap + name })),
    };
  }
  switch (slot.kind) {
    case "argument": {
      const used = new Set(
        slot.fields.filter((f) => f.key.start !== start).map((f) => f.key.value),
      );
      return choices(
        "argument",
        matching([...(signature?.keys() ?? [])].filter((k) => !used.has(k))),
      );
    }
    case "value": {
      const field = signature?.get(slot.key);
      if (!field) return { _tag: "none" };
      if (field.actors) return choices("actor", matching(field.actors));
      return { _tag: "hint", hint: field.hint };
    }
    case "program":
      return choices("program", matching([...view.programs.keys()]));
    case "address":
      return choices("process", matching([...view.inputs.keys()]));
    case "input":
      return choices("input", matching([...(view.inputs.get(slot.actor)?.keys() ?? [])]));
    case "destination": {
      // Try direct sends only. No renamed fields, caps or whole-flow checks.
      const fields = view.emits.get(slot.actor)?.get(slot.event);
      const fits = [];
      if (fields)
        for (const actor of view.connectable) {
          for (const [input, needs] of view.inputs.get(actor)) {
            if (Object.entries(needs).every(([name, type]) => fields[name] === type))
              fits.push(actor + "." + input);
          }
        }
      return choices("destination", matching(fits));
    }
    case "process":
      return choices("process", matching(view.targets.get(slot.action) ?? []));
    default:
      return choices(slot.kind, suggestions(slot, view));
  }
}

export function applyChoice(line, { start, end }, choice) {
  return line.slice(0, start) + choice.insert + line.slice(end);
}
