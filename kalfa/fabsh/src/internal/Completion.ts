import type { Program } from "@kalfa/program";
import { Schema } from "effect";

import { Line, type Range } from "../Syntax.ts";
import { isName } from "./cursor.ts";
import { type Edit, graphemes } from "./Editor.ts";
import { parse, words } from "./read.ts";
import type { Spoken } from "./Rows.ts";

export const Preferences = Schema.Struct({
  waiting: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
  /** How old a start without an answer is, in milliseconds, when its state shows above the prompt. */
  sentAfter: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
  guess: Schema.Literals(["room", "own", "off"]),
  place: Schema.Literals(["below", "over", "above", "inline"]),
  open: Schema.Literals(["tab", "at", "word"]),
});
export interface Visible {
  readonly programs: ReadonlyMap<string, Pick<Program.Description, "args">>;
  readonly actors: ReadonlyMap<string, Program.Description>;
  readonly imports: ReadonlyMap<string, readonly string[]>;
  readonly taken: ReadonlySet<string>;
}
interface Advice {
  readonly range: Range;
  readonly words: readonly string[];
  readonly replacement?: string;
  readonly hint?: string;
  readonly guess?: { readonly suffix: string; readonly senders?: Spoken["senders"] };
}

function reusable(text: string, taken: Visible["taken"]) {
  const { nodes, faults, tokens } = parse(text, "prompt").reading;
  const node = nodes[0];
  // A suffix cannot carry the original question into a new draft.
  if (!node || faults.length || Line.guards.post(node) || (Line.guards.control(node) && node.yes))
    return;
  const alias = Line.matchOrElse(
    node,
    { start: (n) => n.alias, summon: (n) => n.start.alias },
    () => undefined,
  );
  if (!alias || !taken.has(alias.text)) return text;
  return text.slice(
    0,
    tokens.findLast((t) => t.kind === "word" && t.text === "as" && t.range.end <= alias.range.start)
      ?.range.end,
  );
}
function suggest(
  prefix: string,
  visible: Visible,
  history: readonly Spoken[],
  senders: Spoken["senders"],
  mode: (typeof Preferences.Type)["guess"],
) {
  if (!prefix || mode === "off") return;
  let room: Advice["guess"];
  for (const row of history) {
    if (!row.text.startsWith(prefix)) continue;
    const text = reusable(row.text, visible.taken);
    if (!text || !text.startsWith(prefix) || text === prefix) continue;
    const suffix = text.slice(prefix.length);
    if (
      row.senders.length === senders.length &&
      row.senders.every(
        ({ id, starter }, i) => senders[i]?.id === id && senders[i]?.starter === starter,
      )
    )
      return { suffix };
    if (mode === "room") room ??= { suffix, senders: row.senders };
  }
  return room;
}

function certain(matches: readonly string[], prefix: string, current: string) {
  let shared = matches[0];
  if (!shared) return;
  for (const candidate of matches.slice(1)) {
    while (shared && !candidate.startsWith(shared)) shared = shared.slice(0, -1);
  }
  return shared.length >= prefix.length && shared !== current ? shared : undefined;
}

export function complete(
  edit: Edit,
  visible: Visible,
  history: readonly Spoken[],
  senders: Spoken["senders"],
  mode: (typeof Preferences.Type)["guess"],
  speakers: readonly Pick<Spoken, "senders">[] = history,
): Advice {
  const { text, cursor } = edit;
  const offset = graphemes(text).slice(0, cursor).join("").length;
  const { reading, completion } = parse(text, "prompt", undefined, offset);
  const fault = reading.faults[0];
  const range = completion?.range ?? { start: offset, end: offset };
  const empty = { range, words: [] };
  if (
    !text.trim() ||
    "offset" in edit.focus ||
    reading.tokens.some((t) => t.kind === "post" || t.kind === "comment")
  )
    return empty;
  const { expected, actor, room, call } = completion ?? {};
  if (expected === "as" || expected === "new actor name") return { ...empty, hint: "a new name" };
  const prefix = text.slice(range.start, offset);
  const token = reading.tokens.find((t) => t.range.start === range.start);
  const actors = Array.from(visible.actors.keys()).filter(isName);
  const programs = Array.from(visible.programs.keys()).filter(isName);
  const declaration = visible.actors.get(actor ?? "");
  const fields = call?.program
    ? visible.programs.get(call.program)?.args
    : visible.actors.get(call?.actor ?? "")?.inputs[call?.input ?? ""]?.fields;
  const type = fields?.[call?.field ?? ""]?.type;
  const target =
    expected !== "value"
      ? expected
      : type === "ActorName"
        ? "actor"
        : type === "ProgramSelection"
          ? "program"
          : undefined;
  const candidates = (): readonly string[] | undefined => {
    if (token?.kind === "quoted") return;
    switch (target) {
      case "program":
        return text.slice(0, range.start).trim() ? programs : [...words, "from", ...programs];
      case "actor":
        return actors.map((name) => "@" + name);
      case "input":
        return Object.keys(declaration?.inputs ?? {}).filter(isName);
      case "event":
        return Object.keys(declaration?.events ?? {}).filter(isName);
      case "room":
        return [...visible.imports.keys()];
      case "import":
        return visible.imports.get(room ?? "")?.filter(isName) ?? [];
      case "@actor.input":
      case "destination":
        return actors.flatMap((name) =>
          Object.keys(visible.actors.get(name)!.inputs)
            .filter(isName)
            .map((input) => "@" + name + "." + input),
        );
      case "argument, with or as":
      case "argument name":
        return Object.keys(fields ?? {})
          .filter(
            (name) =>
              isName(name) &&
              !call?.later?.has(name) &&
              !call?.args.some((a) => a.name.text === name && a.name.range.start !== range.start),
          )
          .map((name) => "--" + name);
      default:
        return;
    }
  };
  const recent = new Map<string, number>();
  for (const row of speakers)
    for (const sender of row.senders)
      if (!recent.has("@" + sender.name)) recent.set("@" + sender.name, recent.size);
  const rank = (name: string) => recent.get(name.split(".")[0]!) ?? recent.size;
  const names = candidates();
  const matches = [...new Set(names)]
    .filter((name) => name.toLowerCase().startsWith(prefix.toLowerCase()))
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const word = certain(matches, prefix, text.slice(range.start, range.end));
  const replacement =
    word && range.start === range.end && token?.kind === "word" ? word + " " : word;
  const guess = offset === text.length ? suggest(text, visible, history, senders, mode) : undefined;
  const mismatch =
    call?.field && fields && !Object.hasOwn(fields, call.field)
      ? "No argument named --" + call.field + "."
      : undefined;
  const hint =
    mismatch ??
    fault?.explanation ??
    (prefix &&
    !matches.length &&
    names &&
    target &&
    token?.kind === "word" &&
    target !== "destination"
      ? "No matching " + target + "."
      : undefined);
  return {
    range,
    words: matches,
    ...(replacement ? { replacement } : {}),
    ...(hint ? { hint } : {}),
    ...(guess ? { guess } : {}),
  };
}
