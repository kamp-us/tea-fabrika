import { Process, type Program } from "@kalfa/program";
import { Predicate, Result, Schema, SchemaAST } from "effect";

import {
  Line,
  Target,
  type Output,
  type Range,
  type Reading,
  type Start,
  type Text,
} from "../Syntax.ts";
import { declaredField, type Field, inputFields } from "./fields.ts";
import { fault } from "./location.ts";
import { type Purse, spend } from "./work.ts";

export interface Slot {
  readonly start: Start;
  readonly declaration: Program.Declaration;
}
type Fields = ReadonlyMap<string, Field>;
const isEdge = Line.isAnyOf(["edge"]);
const isInputs = Line.isAnyOf(["inputs"]);
/** Every actor a line names, in the order of the line. */
export const actorsOf = (node: Line) =>
  isEdge(node)
    ? [node.from, node.to, node.cap?.refill, node.cap?.otherwise].flatMap((end) =>
        end && "actor" in end ? [end.actor.text] : [],
      )
    : [];
// Building a schema takes about as long as reading this many lines.
const BUILT = 20;
export type Send = {
  readonly range: Range;
  readonly slot: number;
  readonly input: string;
  readonly schema: Field;
};
interface Limit {
  readonly remaining: number;
  readonly count: number;
  readonly refill?: { readonly source: number; readonly event: string; readonly final: boolean };
}
export interface Route {
  readonly line: number;
  readonly range: Range;
  readonly limit?: Limit;
  readonly otherwise: boolean;
  readonly source: number;
  readonly event: string;
  readonly schema: Field;
  readonly target: Target;
  readonly send?: Send;
  readonly answer?: Send;
  readonly mapping: ReadonlyMap<string, string>;
}
/** What the script itself says in a line, also in one whose role has no program yet. */
export type Half = Pick<
  Route,
  "source" | "event" | "line" | "target" | "otherwise" | "limit" | "answer"
>;
export const invalid = (at: Range, related: readonly Range[] = []) =>
  Result.fail(fault("contract", "The declaration does not cover this use.", at, { related }));
/** A script has one declaration, whoever starts it. The fields of an event would come from the program of this job alone. */
const borrowedWord = (word: Text, role: Text) =>
  Result.fail(
    fault(
      "contract",
      `"${word.text}" cannot be a word of this script, because what @${role.text} says with it is known only when a job starts. Send it to a step, and let the step say it.`,
      word.range,
    ),
  );
export const unsupported = (at: Range) =>
  Result.fail(fault("unsupported", "This script needs a feature the runner cannot execute.", at));
export function unique(names: readonly Text[]) {
  const seen = new Map<string, Range>();
  for (const name of names) {
    const previous = seen.get(name.text);
    if (previous)
      return Result.fail(
        fault("duplicate", "Declare this name once.", name.range, { related: [previous] }),
      );
    seen.set(name.text, name.range);
  }
  return Result.void;
}
export const get = (fields: Program.Declaration["args"] | undefined, key: string) =>
  fields && Object.hasOwn(fields, key) ? fields[key] : undefined;

// Plain readonly arrays have a single repeated item. NonEmptyArray adds one required
// copy of that same item. Fixed tuples must match in every position.
function plain(ast: SchemaAST.Arrays) {
  return !ast.isMutable && !ast.checks && !ast.annotations && !ast.encoding && !ast.encodingChecks;
}

function listItem(ast: SchemaAST.Arrays) {
  const item = ast.rest[0];
  if (!item || ast.rest.length !== 1 || SchemaAST.isOptional(item)) return;
  if (ast.elements.length === 0 || (ast.elements.length === 1 && ast.elements[0] === item))
    return item;
}

// `optionalKey` marks a type by copying it, with the mark in the copy's context. The mark says when a field may be left out and nothing
// about the values it takes, so a type is compared without it. All else a context holds still counts.
const UNMARKED = new SchemaAST.Context(false, false);
function sameBut(key: string, a: object, b: object) {
  const own = new Map(Object.entries(a));
  const other = new Map(Object.entries(b));
  own.delete(key);
  other.delete(key);
  return own.size === other.size && [...own].every(([name, value]) => other.get(name) === value);
}
const sameContext = (a = UNMARKED, b = UNMARKED) => sameBut("isOptional", a, b);
const isCopy = (marked: SchemaAST.AST, own: SchemaAST.AST) =>
  SchemaAST.isOptional(marked) &&
  marked._tag === own._tag &&
  sameBut("context", marked, own) &&
  sameContext(marked.context, own.context);

// A matching label alone cannot establish a shared type or prove a refinement.
function includes(target: SchemaAST.AST, source: SchemaAST.AST, work: Purse): boolean {
  spend(work);
  if (target === source || isCopy(target, source)) return true;
  if (SchemaAST.isOptional(source) && !SchemaAST.isOptional(target)) return false;
  if (SchemaAST.isUnion(source) && !source.annotations?.identifier)
    return source.types.every((child) => includes(target, child, work));
  if (target.checks || target.annotations?.identifier || target.annotations?.brands) return false;
  if (SchemaAST.isUnion(target)) return target.types.some((child) => includes(child, source, work));
  if (source.annotations?.identifier || source.annotations?.brands) return false;
  if (SchemaAST.isArrays(target) && SchemaAST.isArrays(source)) {
    if (!plain(source) || !plain(target)) return false;
    if (source.context || !sameContext(target.context)) return false;
    if (!source.rest.length && !target.rest.length) {
      return (
        source.elements.length === target.elements.length &&
        source.elements.every(
          (item, i) =>
            !SchemaAST.isOptional(item) &&
            !SchemaAST.isOptional(target.elements[i]!) &&
            includes(target.elements[i]!, item, work),
        )
      );
    }
    const from = listItem(source);
    const to = listItem(target);
    return (
      !!from && !!to && source.elements.length >= target.elements.length && includes(to, from, work)
    );
  }
  if (SchemaAST.isObjects(target) && SchemaAST.isObjects(source)) {
    if (target.indexSignatures.length || source.indexSignatures.length) return false;
    spend(work, 2 * source.propertySignatures.length * target.propertySignatures.length);
    return (
      source.propertySignatures.every((s) =>
        target.propertySignatures.some((t) => t.name === s.name && includes(t.type, s.type, work)),
      ) &&
      target.propertySignatures.every(
        (t) =>
          SchemaAST.isOptional(t.type) || source.propertySignatures.some((s) => s.name === t.name),
      )
    );
  }
  if (SchemaAST.isLiteral(source)) return Schema.is(Schema.make(target))(source.literal);
  return (
    (SchemaAST.isString(target) && SchemaAST.isString(source)) ||
    (SchemaAST.isNumber(target) && SchemaAST.isNumber(source)) ||
    (SchemaAST.isBoolean(target) && SchemaAST.isBoolean(source))
  );
}
// Schema.brand keeps its underlying AST. Comparing just that AST would erase
// the distinction between two branded items or lists.
function needsIdentity(value: unknown, work: Purse): boolean {
  const inside = (child: unknown) => needsIdentity(child, work);
  spend(work);
  if (!Schema.isSchema(value)) return false;
  // TupleWithRest can have the same AST as Array while hiding its own item brand.
  if ("rest" in value) return true;
  if ("schema" in value && ("identifier" in value || inside(value.schema))) return true;
  if ("value" in value && inside(value.value)) return true;
  if (
    "fields" in value &&
    Predicate.isObject(value.fields) &&
    Object.values(value.fields).some(inside)
  )
    return true;
  if (
    "cases" in value &&
    Predicate.isObject(value.cases) &&
    Object.values(value.cases).some(inside)
  )
    return true;
  if ("members" in value && Array.isArray(value.members) && value.members.some(inside)) return true;
  return "elements" in value && Array.isArray(value.elements) && value.elements.some(inside);
}
/** Whether `target` is `source` with only the mark that the field may be left out. A brand is another type, so it is not. */
const marks = (target: Field, source: Field) =>
  "schema" in target &&
  target.schema === source &&
  !("identifier" in target) &&
  isCopy(target.ast, source.ast);
export const fits = (source: Field, target: Field, work: Purse) =>
  source === target ||
  marks(target, source) ||
  (!needsIdentity(source, work) &&
    !needsIdentity(target, work) &&
    includes(SchemaAST.toType(target.ast), SchemaAST.toType(source.ast), work));
const ended = Schema.Struct({ reason: Process.ExitReason });
interface Endpoint {
  readonly alias?: Text;
  readonly declaration: Program.Declaration;
}
function destination(slots: readonly Endpoint[], step: Text, input: Text, work: Purse) {
  spend(work, slots.length);
  const slot = slots.findIndex((s) => s.alias?.text === step.text);
  const schema = get(slots[slot]?.declaration.inputs, input.text);
  return schema
    ? Result.succeed({ slot, range: step.range, input: input.text, schema })
    : invalid(slot < 0 ? step.range : input.range);
}
/**
 * What a line says of its target, whatever its source sends: the fields that the target takes, none when it is a role or a word, and those
 * that `{ ... }` names. An answer to a question takes no `{ ... }`. A step needs each field it requires, and no field it does not have.
 */
function filled(target: Target, send: Send | undefined) {
  const explicit = "map" in target ? target.map : undefined;
  if (Target.guards.question(target))
    return explicit ? invalid(target.range) : Result.succeed({ fields: undefined, explicit });
  const fields = send && inputFields(send.schema);
  if (send && (!fields || SchemaAST.toType(send.schema.ast).checks)) return invalid(target.range);
  if (explicit) {
    const said = unique(explicit.map((pair) => pair.field));
    if (Result.isFailure(said)) return Result.fail(said.failure);
    const names = new Set(explicit.map((pair) => pair.field.text));
    const required = [...(fields ?? [])].filter(([, type]) => !SchemaAST.isOptional(type.ast));
    if (
      (fields && ![...names].every((name) => fields.has(name))) ||
      !required.every(([name]) => names.has(name))
    )
      return invalid(target.range);
  }
  return Result.succeed({ fields, explicit });
}
const combine = (values: readonly Field[]) =>
  values.length === 1 ? values[0]! : Schema.Union(values);
export function routesFor(schema: Field, work: Purse): readonly Fields[] | undefined {
  const ast = SchemaAST.toType(schema.ast);
  if (SchemaAST.isObjects(ast)) spend(work, BUILT * (1 + ast.propertySignatures.length));
  if (!SchemaAST.isUnion(ast)) {
    const fields = inputFields(schema);
    return fields ? [fields] : undefined;
  }
  const members: readonly unknown[] =
    "members" in schema && Array.isArray(schema.members)
      ? schema.members
      : "cases" in schema && Predicate.isObject(schema.cases)
        ? Object.values(schema.cases)
        : [];
  const variants = ast.types.map((t) => {
    spend(work, 1 + members.length);
    const original = members.find((member: unknown): member is Field => declaredField(member, t));
    return routesFor(original ?? Schema.make<Field>(t), work);
  });
  return variants.every((v) => v !== undefined) ? variants.flat() : undefined;
}
type Branch = Pick<Route, "line" | "source" | "event" | "limit" | "otherwise">;
// Refills run before the match. A positive cap refilled by its own match never runs out.
export function unreachable(branch: Branch) {
  const refill = branch.limit?.refill;
  return branch.otherwise && refill?.source === branch.source && refill.event === branch.event;
}
// For shared refills, compare both the current interval and the next full one.
// A primary owns [0, count), a fallback [count, infinity). Other histories can overlap.
export function overlap(a: Branch, b: Branch) {
  if (a.line === b.line || unreachable(a) || unreachable(b)) return false;
  if (!a.limit || !b.limit || a.otherwise === b.otherwise) return true;
  const x = a.limit.refill;
  const y = b.limit.refill;
  if (x?.source !== y?.source || x?.event !== y?.event) return true;
  const [primary, fallback] = a.otherwise ? [b.limit, a.limit] : [a.limit, b.limit];
  return primary.remaining > fallback.remaining || (!!x && primary.count > fallback.count);
}

export function conflict(
  routes: readonly Route[],
  branch: Branch & { readonly target: Target },
  work: Purse,
) {
  const ending = Target.guards.ending(branch.target);
  if (!ending && !Target.guards.question(branch.target)) return;
  spend(work, routes.length);
  return routes.find(
    (r) =>
      r.source === branch.source &&
      r.event === branch.event &&
      (Target.guards.ending(r.target) || (ending && Target.guards.question(r.target))) &&
      overlap(r, branch),
  );
}

export function connections(
  reading: Reading,
  slots: readonly Slot[],
  outputs: readonly Output[],
  roles: readonly Endpoint[],
  /** The roles whose program is not known yet. */
  unfilled: readonly string[],
  work: Purse,
) {
  return Result.gen(function* () {
    const owned = slots.map(({ start, declaration }) => ({
      declaration,
      ...(start.alias ? { alias: start.alias } : {}),
    }));
    const endpoints = [...owned, ...roles];
    const inputLines = reading.nodes.filter(isInputs).flatMap((n) => n.items);
    yield* unique(inputLines.map((i) => i.name));
    yield* unique(outputs.map((o) => o.name));
    for (const o of outputs) yield* unique(o.fields);
    const inputs = new Map<string, Send>();
    for (const item of inputLines)
      inputs.set(item.name.text, yield* destination(owned, item.step, item.input, work));
    const events = new Map<string, Map<string, Fields>>();
    // Lines that pass on one event often say the same fields. Two cases are one only if every field is the same object, so
    // that no brand or check is lost. Without this, each level of scripts would multiply the cases of the last.
    const numbers = new Map<Field, number>();
    const caseOf = (fields: Fields) => {
      const names = [...fields].map(([key, field]) => {
        const number = numbers.get(field) ?? numbers.size;
        numbers.set(field, number);
        return [key, number] as const;
      });
      return JSON.stringify(names.sort(([a], [b]) => (a < b ? -1 : 1)));
    };
    const routes: Route[] = [];
    const lines: Half[] = [];
    // The place in the file of each line that names a role with no program yet.
    const open = new Map<number, Range>();
    // Roles with no program yet come after every endpoint, each with a number of its own.
    const names = [...endpoints.map(({ alias }) => alias?.text), ...unfilled];
    const placeOf = ({ actor }: { readonly actor: Text }) => names.indexOf(actor.text);
    const waits = (end: { readonly actor: Text }) => placeOf(end) >= endpoints.length;

    for (const [line, { from, to, cap, range }] of reading.nodes.filter(isEdge).entries()) {
      spend(work, 1 + 2 * endpoints.length);
      const source = placeOf(from);
      if (source < 0) return yield* invalid(from.actor.range);
      const origin = endpoints[source];
      const event = from.event.text;
      const schema = event === "ended" ? ended : get(origin?.declaration.events, event);
      const variants = schema && routesFor(schema, work);
      if (origin && !(schema && variants)) return yield* invalid(from.event.range);
      if ([from, to, cap?.refill, cap?.otherwise].some((e) => e && "actor" in e && waits(e)))
        open.set(line, range);
      let limit: Limit | undefined;
      if (cap) {
        const count = Number(cap.count.text);
        const per = cap.refill;
        if (per) {
          const slot = placeOf(per);
          if (slot < 0) return yield* invalid(per.actor.range);
          const field = get(endpoints[slot]?.declaration.events, per.event.text);
          if (!field && (!waits(per) || per.event.text === "ended"))
            return yield* invalid(per.event.range);
          limit = {
            count,
            remaining: count,
            refill: {
              source: slot,
              event: per.event.text,
              final: !!field && Schema.resolveAnnotations(field)?.final === true,
            },
          };
        } else limit = { count, remaining: count };
      }
      const targets = cap ? [to, cap.otherwise] : [to];
      if (!schema || !variants) {
        // The role's program says whether it has the event and what it carries. Until then only the other ends are checked.
        for (const target of targets) {
          if ("event" in target) return yield* borrowedWord(target.event, from.actor);
          const send = waits(target)
            ? undefined
            : yield* destination(endpoints, target.actor, target.input, work);
          yield* filled(target, send);
          const said = { source, event, line, target, otherwise: target !== to };
          lines.push({ ...said, ...(limit && { limit }), ...(send && { answer: send }) });
        }
        continue;
      }
      for (const target of targets) {
        const send =
          "actor" in target && !waits(target)
            ? yield* destination(endpoints, target.actor, target.input, work)
            : undefined;
        const name = "event" in target ? target.event : undefined;
        const ending = Target.guards.ending(target);
        spend(work, 1 + outputs.length);
        const output = outputs.find((o) => o.name.text === name?.text);
        if (name && (name.text === "ended" || ending !== !!output))
          return yield* invalid(name.range);
        const branch = {
          source,
          event,
          line,
          range,
          schema,
          target,
          otherwise: target !== to,
          ...(limit ? { limit } : {}),
        };
        const earlier = conflict(routes, branch, work);
        if (earlier) return yield* invalid(target.range, [earlier.target.range]);
        if (Target.guards.question(target)) {
          yield* filled(target, send);
          if (
            source === placeOf(target) &&
            (event === "ended" || Schema.resolveAnnotations(schema)?.final === true)
          )
            return yield* invalid(target.range, [from.range]);
          routes.push({ ...branch, mapping: new Map(), ...(send ? { answer: send } : {}) });
          continue;
        }
        const { fields, explicit } = yield* filled(target, send);
        const implicit =
          output?.fields.map((f) => f.text) ??
          (fields ? [...fields.keys()] : variants.flatMap((variant) => [...variant.keys()]));
        const mapping = new Map(
          explicit?.map((pair) => [pair.field.text, pair.value.text] as const) ??
            implicit.map((k) => [k, k] as const),
        );
        for (const variant of variants) {
          spend(work, 1 + variant.size + 2 * mapping.size);
          const selected = new Map<string, Field>();
          for (const [key, value] of mapping) {
            const type = variant.get(value);
            const required = fields?.get(key);
            if (
              !type &&
              !explicit &&
              !output &&
              (!fields || (required && SchemaAST.isOptional(required.ast)))
            )
              continue;
            if (
              !type ||
              (fields && (!required || !fits(type, required, work))) ||
              (output && SchemaAST.isOptional(type.ast))
            )
              return yield* invalid(target.range);
            selected.set(key, type);
          }
          if (name) {
            const cases = events.get(name.text) ?? new Map<string, Fields>();
            const key = caseOf(selected);
            if (!cases.has(key)) cases.set(key, selected);
            events.set(name.text, cases);
          }
        }
        routes.push({ ...branch, mapping, ...(send ? { send } : {}) });
      }
    }
    for (const [source, s] of slots.entries())
      for (const event of Object.keys(s.declaration.events)) {
        spend(work, routes.length);
        if (event === "ended" || !routes.some((r) => r.source === source && r.event === event))
          return yield* invalid(s.start.range);
      }
    for (const o of outputs) if (!events.has(o.name.text)) return yield* invalid(o.name.range);
    const emitted = new Map<string, Field>();
    for (const [name, cases] of events) {
      const variants = [...cases.values()];
      for (const fields of variants) spend(work, BUILT * (1 + fields.size));
      spend(work, outputs.length);
      const final = outputs.some((o) => o.name.text === name);
      // Keep each case together so the caller cannot combine fields from different endings.
      const contract = combine(variants.map((fields) => Schema.Struct(Object.fromEntries(fields))));
      emitted.set(name, final ? contract.annotate({ final: true }) : contract);
    }
    lines.push(...routes);
    // An open line says its own events above, and has no way to run or be followed until its role has a program.
    return {
      inputs,
      routes: routes.filter(({ line }) => !open.has(line)),
      open: [...open.values()],
      lines,
      events: Object.fromEntries(emitted),
    };
  });
}
