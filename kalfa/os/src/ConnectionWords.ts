import { Sender } from "@kalfa/identity";
import type { Program } from "@kalfa/program";
import { Predicate, SchemaAST } from "effect";

import type { Input } from "./programs/Flow.ts";

export type Edge = Omit<typeof Input.cases.edge.Type, "_tag">;
type Source = Edge["from"];
/** Why a line did not connect. */
export type Reason = "ended" | "NoProcess" | "denied" | "fields" | "cycle" | "size" | "unread";
type Heard<E> = E & { readonly event: string };
type Sent<E> = {
  readonly map?: readonly { readonly field: string; readonly value: string }[];
} & ((E & { readonly input: string }) | { readonly event: string });
/** A line whose ends carry `E`: a saved one has the process each end names, and a typed one no more than the name. */
export type LineOf<E> = {
  readonly from: Heard<E>;
  readonly to: Sent<E>;
  readonly cap?: {
    readonly count: string;
    readonly refill?: Heard<E>;
    readonly otherwise: Sent<E>;
  };
};
/** The count written the one way a count is written: a person may type `max 03`. A count that is none stays as it is. */
export const counted = (text: string) => {
  const count = /^\d+$/u.test(text) ? Number(text) : 0;
  return count > 0 && Number.isSafeInteger(count) ? String(count) : text;
};
/** The parts of a line, each in words. With `even` two lines that mean the same read the same, in whatever order their fields were typed. */
export function partsOf<E>({ from, to, cap }: LineOf<E>, name: (end: E) => string, even = false) {
  const source = (end: Heard<E>) => `@${name(end)}: ${end.event}`;
  const target = (end: Sent<E>) => ("input" in end ? `@${name(end)}.${end.input}` : end.event);
  const mapped = ({ map }: Sent<E>) => {
    const pairs = map?.map(({ field, value }) => `${field}: ${value}`);
    return pairs ? `{ ${(even ? pairs.toSorted() : pairs).join(", ")} }` : "";
  };
  const refill = cap?.refill ? ` per ${source(cap.refill)}` : "";
  return {
    ends: `${source(from)} -> ${target(to)}`,
    map: mapped(to),
    limit: cap ? `max ${even ? counted(cap.count) : cap.count}${refill}` : "",
    fallback: cap
      ? `then -> ${[target(cap.otherwise), mapped(cap.otherwise)].filter(Boolean).join(" ")}`
      : "",
  };
}
/** The line as a person types it, or with other names for its processes. */
export const render = (edge: Edge, name = ({ actor }: Pick<Source, "actor" | "id">) => actor) =>
  Object.values(partsOf<Pick<Source, "actor" | "id">>(edge, name)).filter(Boolean).join(" ");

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

/**
 * Why nothing is checked beside a typed line that does not pass its own check. That line can stand in a room its reader may not see, so this
 * names no step and no room.
 */
export const uncheckable =
  "a line typed in a room does not pass its own check, so nobody can say whether this makes a loop with it. In that room, disconnect takes it out.";
/**
 * What the sender alone reads when a line did not connect. `actor` is the step of its own room that could not be read. Without one, a line of this
 * or another room does not pass its own check.
 */
export function refusal(reason: Reason, edge: Edge, ends: Ends, actor?: string) {
  const why = {
    ended: () => `@${edge.from.actor} already finished.${later(edge, ends)}`,
    NoProcess: () => "one of its processes is not in this room any more.",
    denied: () => "somebody behind this line lost access to this room.",
    fields: () => unfit(edge, ends),
    cycle: () => "this can repeat without an end. Add a limit, such as max 1.",
    size: () =>
      "too many connected steps to check. Stop a job you no longer need, then type it again.",
    unread: () =>
      actor === undefined ? uncheckable : `@${actor} can't be read right now · type the line again`,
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

/** What a line hears while nothing can say which connection it means. It never waits without one: tried again, it could take a newer one. */
export const unready = "not disconnected · the room is not ready. Type this again in a moment.";
