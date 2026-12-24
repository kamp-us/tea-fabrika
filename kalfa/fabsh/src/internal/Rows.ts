import { Schema } from "effect";
import { CliOutput } from "effect/cli";

import type { Drawn } from "./Lines.ts";
import { afterResult } from "./result.ts";

const name = Schema.NonEmptyString;
const Actor = Schema.Struct({ id: name, name, starter: Schema.optionalKey(name) });
const scope = { project: name, room: name, id: name };
const fields = { ...scope, at: Schema.Int, text: Schema.String };
const spoken = { ...fields, senders: Schema.NonEmptyArray(Actor) };
export const Row = Schema.TaggedUnion({
  line: spoken,
  talk: spoken,
  notice: { ...spoken, transient: Schema.optionalKey(Schema.Boolean) },
  question: spoken,
  /** `step` names the nested step that speaks, when it is not the sender itself. */
  step: {
    ...spoken,
    step: Schema.optionalKey(name),
    result: Schema.Literals(["running", "passed", "failed", "canceled"]),
  },
  refusal: { ...fields, reader: name },
  mention: { ...fields, reader: name },
  /** Where the reader's own waiting launch stands. */
  request: { ...fields, reader: name },
  pending: { ...scope, reader: name },
  removed: scope,
});
export type Row = typeof Row.Type;
export type Spoken = typeof Row.cases.line.Type;
type Printed = Exclude<Row, { _tag: "removed" | "pending" }>;

const families = [
  ["ff8dcc", "de51a8", "fdd1ea", "d19dff"],
  ["75c7f0", "0090ff", "c2f3ff", "12a594"],
  ["ffa057", "f76b15", "ffe0c2", "ad7f58"],
  ["bde56c", "ffe629", "e3f7ba", "d4ff70"],
];
export const stuck = "ff9592";
const done = "71d083";
export const style = (text: string, color?: string) =>
  color
    ? "\x1b[38;2;" +
      color
        .match(/../gu)
        ?.map((n) => Number.parseInt(n, 16))
        .join(";") +
      "m" +
      text +
      "\x1b[0m"
    : text;
export const safe = (text: string) =>
  text.replaceAll(
    /[\p{Cc}\p{Bidi_Control}\u2028\u2029]/gu,
    (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
  );
/** The same for a text that may take several lines: its line breaks stay. */
export const lined = (text: string) =>
  text.replaceAll("\r\n", "\n").split("\n").map(safe).join("\n");
/** A step's line, in the parts that join up to it: whose it is when a nested step speaks, its result, and the rest. */
export const stepLine = ({ step, result, text }: typeof Row.cases.step.Type) => [
  step ? step + ": " : "",
  result,
  afterResult(result, text),
];
const time = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function format(color: boolean) {
  const assigned = new Map<string, { colors: string[]; actors: Map<string, number> }>();
  function actor({ id, name, starter }: typeof Actor.Type) {
    if (!color || !starter) return safe(name);
    const family = assigned.get(starter) ?? {
      colors: families[assigned.size % families.length]!,
      actors: new Map<string, number>(),
    };
    assigned.set(starter, family);
    if (id === starter) return style(safe(name), family.colors[0]);
    const shade = family.actors.get(id) ?? 1 + (family.actors.size % 3);
    family.actors.set(id, shade);
    return style(safe(name), family.colors[shade]);
  }
  const render = (row: Printed): Drawn => {
    const names = "senders" in row ? row.senders.map(actor).join(" + ") : "to you";
    const padding = " ".repeat(Math.max(2, 9 - CliOutput.displayWidth(names)));
    const sign = Row.matchOrElse(
      row,
      {
        line: () => ">",
        talk: () => "#",
        question: () => "?",
        step: ({ result }) => (result === "passed" ? "+" : result === "running" ? "·" : "!"),
      },
      () => "·",
    );
    let text = lined(row.text);
    if (Row.guards.step(row)) {
      const [front, result, rest] = stepLine(row);
      const shade = result === "passed" ? done : stuck;
      text =
        safe(front!) +
        style(result!, color && result !== "running" ? shade : undefined) +
        lined(rest!);
    }
    return {
      head: time.format(row.at) + "  " + names + padding + sign + "  ",
      // A break at the very end says nothing.
      text: text.replace(/\n$/u, ""),
    };
  };
  return { render, actor };
}
