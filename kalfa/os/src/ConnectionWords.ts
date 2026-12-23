import { Sender } from "@kalfa/identity";
import type { Program } from "@kalfa/program";
import { Predicate, SchemaAST } from "effect";

import type { Input } from "./programs/Flow.ts";

export type Edge = Omit<typeof Input.cases.edge.Type, "_tag">;
type Source = Edge["from"];
type Target = Edge["to"];
/** Why a line did not connect. */
export type Reason = "ended" | "NoProcess" | "denied" | "fields" | "cycle" | "size" | "unread";
/** The line as a person types it, or with other names for its processes. */
export function render(
  { from, to, cap }: Edge,
  name = ({ actor }: Pick<Source, "actor" | "id">) => actor,
) {
  const source = (end: Source) => `@${name(end)}: ${end.event}`;
  const target = (end: Target) => {
    const map =
      "map" in end && end.map
        ? ` { ${end.map.map(({ field, value }) => `${field}: ${value}`).join(", ")} }`
        : "";
    return ("actor" in end ? `@${name(end)}.${end.input}` : end.event) + map;
  };
  const refill = cap?.refill ? ` per ${source(cap.refill)}` : "";
  const limit = cap ? ` max ${cap.count}${refill} then -> ${target(cap.otherwise)}` : "";
  return `${source(from)} -> ${target(to)}${limit}`;
}

type Fields = Record<string, { readonly ast: SchemaAST.AST }>;
const own = <A>(fields: Readonly<Record<string, A>> | undefined, key: string) =>
  fields && Object.hasOwn(fields, key) ? fields[key] : undefined;
const fieldsOf = (schema: unknown) =>
  Predicate.hasProperty(schema, "fields") && Predicate.isObject(schema.fields)
    ? (schema.fields as Fields)
    : {};
const needed = (schema: unknown) =>
  Object.entries(fieldsOf(schema)).flatMap(([name, { ast }]) =>
    SchemaAST.isOptional(ast) ? [] : [name],
  );
type Ends = (id: string) => Program.Declaration | undefined;

/** Say which part of the line does not fit, when one part alone shows it. */
function unfit({ from, to, cap }: Edge, ends: Ends) {
  for (const { id, actor, event } of [from, ...(cap?.refill ? [cap.refill] : [])])
    if (event !== "ended" && !own(ends(id)?.events, event))
      return `@${actor} has no event ${event}.`;
  const given = fieldsOf(own(ends(from.id)?.events, from.event));
  for (const end of [to, ...(cap ? [cap.otherwise] : [])]) {
    if (!("actor" in end)) continue;
    const input = own(ends(end.id)?.inputs, end.input);
    if (!input) return `@${end.actor} takes no ${end.input}.`;
    const missing = needed(input).find((field) =>
      end.map ? !end.map.some((pair) => pair.field === field) : !own(given, field),
    );
    if (missing)
      return `@${end.actor}.${end.input} needs ${missing}, and ${from.event} does not carry it. Map a field, as in { ${missing}: head }, or pick another event.`;
  }
  return `${from.event} does not fit what the line sends it to.`;
}

function later({ to }: Edge, ends: Ends) {
  if (!("actor" in to)) return "";
  const flags = needed(own(ends(to.id)?.inputs, to.input));
  const what = flags.length === 1 ? `To ${to.input} that ${flags[0]}` : `To use ${to.input} now`;
  const line = [`@${to.actor} ${to.input}`, ...flags.map((flag) => `--${flag} <${flag}>`)];
  return ` ${what}, type ${line.join(" ")}`;
}

/** What the sender alone reads when a line did not connect. `actor` is the step that could not be read. */
export function refusal(reason: Reason, edge: Edge, ends: Ends, actor = edge.from.actor) {
  const why = {
    ended: () => `@${edge.from.actor} already finished.${later(edge, ends)}`,
    NoProcess: () => "one of its processes is not in this room any more.",
    denied: () => "somebody behind this line lost access to this room.",
    fields: () => unfit(edge, ends),
    cycle: () => "this can repeat without an end. Add a limit, such as max 1.",
    size: () =>
      "too many connected steps to check. Stop a job you no longer need, then type it again.",
    unread: () => `@${actor} can't be read right now · type the line again`,
  }[reason];
  return "not connected · " + why();
}
export const author = (senders: readonly [Sender, ...Sender[]]) =>
  Sender.guards.agent(senders[0]) ? senders[0].name : senders[0].actsFor;
export const connected = (edge: Edge, rounds = 0) =>
  `connected ${render(edge)} · starts with the next ${edge.from.event}` +
  (rounds > 0 ? ` · up to ${rounds} round${rounds === 1 ? "" : "s"} without asking` : "");
export const already = (edge: Edge, by: string) => `${by} already connected ${render(edge)}`;
export const overlaps = (edge: Edge, by: string) =>
  `not connected · already connected as ${render(edge)}, by ${by}. That one stays.`;
