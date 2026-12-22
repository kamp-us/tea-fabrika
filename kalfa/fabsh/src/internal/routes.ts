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

export interface Slot {
  readonly start: Start;
  readonly declaration: Program.Declaration;
}
type Fields = ReadonlyMap<string, Field>;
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
export const invalid = (at: Range, related: readonly Range[] = []) =>
  Result.fail(fault("contract", "The declaration does not cover this use.", at, { related }));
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
  return (
    !ast.isMutable &&
    !ast.checks &&
    !ast.annotations &&
    !ast.encoding &&
    !ast.encodingChecks &&
    !ast.context
  );
}

function listItem(ast: SchemaAST.Arrays) {
  const item = ast.rest[0];
  if (!item || ast.rest.length !== 1 || SchemaAST.isOptional(item)) return;
  if (ast.elements.length === 0 || (ast.elements.length === 1 && ast.elements[0] === item))
    return item;
}

// A matching label alone cannot establish a shared type or prove a refinement.
function includes(target: SchemaAST.AST, source: SchemaAST.AST): boolean {
  if (target === source) return true;
  if (SchemaAST.isOptional(source) && !SchemaAST.isOptional(target)) return false;
  if (SchemaAST.isUnion(source) && !source.annotations?.identifier)
    return source.types.every((child) => includes(target, child));
  if (target.checks || target.annotations?.identifier || target.annotations?.brands) return false;
  if (SchemaAST.isUnion(target)) return target.types.some((child) => includes(child, source));
  if (source.annotations?.identifier || source.annotations?.brands) return false;
  if (SchemaAST.isArrays(target) && SchemaAST.isArrays(source)) {
    if (!plain(source) || !plain(target)) return false;
    if (!source.rest.length && !target.rest.length) {
      return (
        source.elements.length === target.elements.length &&
        source.elements.every(
          (item, i) =>
            !SchemaAST.isOptional(item) &&
            !SchemaAST.isOptional(target.elements[i]!) &&
            includes(target.elements[i]!, item),
        )
      );
    }
    const from = listItem(source);
    const to = listItem(target);
    return !!from && !!to && source.elements.length >= target.elements.length && includes(to, from);
  }
  if (SchemaAST.isObjects(target) && SchemaAST.isObjects(source)) {
    if (target.indexSignatures.length || source.indexSignatures.length) return false;
    return (
      source.propertySignatures.every((s) =>
        target.propertySignatures.some((t) => t.name === s.name && includes(t.type, s.type)),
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
function needsIdentity(value: unknown): boolean {
  if (!Schema.isSchema(value)) return false;
  // TupleWithRest can have the same AST as Array while hiding its own item brand.
  if ("rest" in value) return true;
  if ("schema" in value && ("identifier" in value || needsIdentity(value.schema))) return true;
  if ("value" in value && needsIdentity(value.value)) return true;
  if (
    "fields" in value &&
    Predicate.isObject(value.fields) &&
    Object.values(value.fields).some(needsIdentity)
  )
    return true;
  if (
    "cases" in value &&
    Predicate.isObject(value.cases) &&
    Object.values(value.cases).some(needsIdentity)
  )
    return true;
  if ("members" in value && Array.isArray(value.members) && value.members.some(needsIdentity))
    return true;
  return "elements" in value && Array.isArray(value.elements) && value.elements.some(needsIdentity);
}
export const fits = (source: Field, target: Field) =>
  source === target ||
  (!needsIdentity(source) &&
    !needsIdentity(target) &&
    includes(SchemaAST.toType(target.ast), SchemaAST.toType(source.ast)));
const ended = Schema.Struct({ reason: Process.ExitReason });
interface Endpoint {
  readonly alias?: Text;
  readonly declaration: Program.Declaration;
}
function destination(slots: readonly Endpoint[], step: Text, input: Text) {
  const slot = slots.findIndex((s) => s.alias?.text === step.text);
  const schema = get(slots[slot]?.declaration.inputs, input.text);
  return schema
    ? Result.succeed({ slot, range: step.range, input: input.text, schema })
    : invalid(slot < 0 ? step.range : input.range);
}
const combine = (values: readonly Field[]) =>
  values.length === 1 ? values[0]! : Schema.Union(values);
export function routesFor(schema: Field): readonly Fields[] | undefined {
  const ast = SchemaAST.toType(schema.ast);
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
    const original = members.find((member: unknown): member is Field => declaredField(member, t));
    return routesFor(original ?? Schema.make<Field>(t));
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

export function conflict(routes: readonly Route[], branch: Branch & { readonly target: Target }) {
  const ending = Target.guards.ending(branch.target);
  if (!ending && !Target.guards.question(branch.target)) return;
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
) {
  return Result.gen(function* () {
    const owned = slots.map(({ start, declaration }) => ({
      declaration,
      ...(start.alias ? { alias: start.alias } : {}),
    }));
    const endpoints = [...owned, ...roles];
    const inputLines = reading.nodes.filter(Line.guards.inputs).flatMap((n) => n.items);
    yield* unique(inputLines.map((i) => i.name));
    yield* unique(outputs.map((o) => o.name));
    for (const o of outputs) yield* unique(o.fields);
    const inputs = new Map<string, Send>();
    for (const item of inputLines)
      inputs.set(item.name.text, yield* destination(owned, item.step, item.input));
    const events = new Map<string, Fields[]>();
    const routes: Route[] = [];

    for (const [line, { from, to, cap, range }] of reading.nodes
      .filter(Line.guards.edge)
      .entries()) {
      const source = endpoints.findIndex((s) => s.alias?.text === from.actor.text);
      const origin = endpoints[source];
      if (!origin) return yield* invalid(from.actor.range);
      const event = from.event.text;
      const schema = event === "ended" ? ended : get(origin.declaration.events, event);
      const variants = schema && routesFor(schema);
      if (!schema || !variants) return yield* invalid(from.event.range);
      let limit: Limit | undefined;
      if (cap) {
        const count = Number(cap.count.text);
        const per = cap.refill;
        if (per) {
          const slot = endpoints.findIndex((s) => s.alias?.text === per.actor.text);
          if (slot < 0) return yield* invalid(per.actor.range);
          const field = get(endpoints[slot]!.declaration.events, per.event.text);
          if (!field) return yield* invalid(per.event.range);
          limit = {
            count,
            remaining: count,
            refill: {
              source: slot,
              event: per.event.text,
              final: Schema.resolveAnnotations(field)?.final === true,
            },
          };
        } else limit = { count, remaining: count };
      }
      for (const target of cap ? [to, cap.otherwise] : [to]) {
        const send =
          "actor" in target ? yield* destination(endpoints, target.actor, target.input) : undefined;
        const name = "event" in target ? target.event : undefined;
        const ending = Target.guards.ending(target);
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
        const earlier = conflict(routes, branch);
        if (earlier) return yield* invalid(target.range, [earlier.target.range]);
        if (Target.guards.question(target)) {
          if (target.map || !send) return yield* invalid(target.range);
          if (
            source === send.slot &&
            (event === "ended" || Schema.resolveAnnotations(schema)?.final === true)
          )
            return yield* invalid(target.range, [from.range]);
          routes.push({ ...branch, answer: send, mapping: new Map() });
          continue;
        }
        const fields = send && inputFields(send.schema);
        if (send && (!fields || SchemaAST.toType(send.schema.ast).checks))
          return yield* invalid(target.range);
        const explicit = "map" in target ? target.map : undefined;
        if (explicit) yield* unique(explicit.map((pair) => pair.field));
        const implicit =
          output?.fields.map((f) => f.text) ??
          (fields ? [...fields.keys()] : variants.flatMap((variant) => [...variant.keys()]));
        const mapping = new Map(
          explicit?.map((pair) => [pair.field.text, pair.value.text] as const) ??
            implicit.map((k) => [k, k] as const),
        );
        for (const variant of variants) {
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
              (fields && (!required || !fits(type, required))) ||
              (output && SchemaAST.isOptional(type.ast))
            )
              return yield* invalid(target.range);
            selected.set(key, type);
          }
          for (const [key, type] of fields ?? [])
            if (!selected.has(key) && !SchemaAST.isOptional(type.ast))
              return yield* invalid(target.range);
          if (name) {
            const prior = events.get(name.text) ?? [];
            prior.push(selected);
            events.set(name.text, prior);
          }
        }
        routes.push({ ...branch, mapping, ...(send ? { send } : {}) });
      }
    }
    for (const [source, s] of slots.entries())
      for (const event of Object.keys(s.declaration.events))
        if (event === "ended" || !routes.some((r) => r.source === source && r.event === event))
          return yield* invalid(s.start.range);
    for (const o of outputs) if (!events.has(o.name.text)) return yield* invalid(o.name.range);
    const emitted = new Map<string, Field>();
    for (const [name, variants] of events) {
      const final = outputs.some((o) => o.name.text === name);
      // Keep each case together so the caller cannot combine fields from different endings.
      const contract = combine(variants.map((fields) => Schema.Struct(Object.fromEntries(fields))));
      emitted.set(name, final ? contract.annotate({ final: true }) : contract);
    }
    return { inputs, routes, events: Object.fromEntries(emitted) };
  });
}
