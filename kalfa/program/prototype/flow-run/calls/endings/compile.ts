// Experimental syntax adapter. The old compiler still checks the whole flow.
import { compile } from "../../compile.ts";
import type { Declarations, Diagnostic, Edge, Project, Target } from "../../data.ts";
import { lookup, type Field, type Fields } from "../../declare.ts";

type OutputTarget = {
  readonly _tag: "emit";
  readonly event: string;
  readonly take: Readonly<Record<string, string>>;
  readonly final: boolean;
};
type EndingTarget = Exclude<Target, { _tag: "emit" }> | OutputTarget;

function readCases(source: string) {
  const cases = new Map<string, readonly string[]>();
  const text = source.replace(/^outputs[ \t]+([^\n]*)(?:\n[ \t]+[^\n]*)*/gmu, (block) => {
    for (const [index, line] of block.split("\n").entries()) {
      const entry = (index === 0 ? line.slice("outputs".length) : line).trim();
      const matched = /^(\w+)\s*\{\s*(.*?)\s*\}$/u.exec(entry);
      if (!matched) throw Error("invalid output case " + entry);
      const [, name, body] = matched;
      const fields = body ? body.split(",").map((field) => field.trim()) : [];
      if (fields.some((field) => !/^\w+$/u.test(field)) || new Set(fields).size !== fields.length)
        throw Error("invalid fields for " + name);
      if (cases.has(name!)) throw Error("duplicate output " + name);
      cases.set(name!, fields);
    }
    return "";
  });
  return { cases, text };
}

function commonField(left: Field, right: Field): Field | undefined {
  if (left.kind === right.kind || right.parent?.kind === left.kind) return left;
  if (left.parent?.kind === right.kind) return right;
  if (left.parent && left.parent.kind === right.parent?.kind) return left.parent;
  return undefined;
}

export function compileEndings(
  name: string,
  source: string,
  registry: Declarations,
  args: Readonly<Record<string, string>>,
  project: Project,
) {
  const { cases, text } = readCases(source.replace(/\/\/[^\n]*/gu, ""));
  const diagnostics: Diagnostic[] = [];
  const no = (code: string, message: string) => diagnostics.push({ code, level: "error", message });
  const sites = new Map<string, { name: string; final: boolean; written: string }>();

  // Each occurrence gets a fresh internal emit name. The old checker then
  // validates its source fields independently, including the cap fallback.
  const lowered = text.replace(
    /(->\s*)(\w+)(!?)(?:[ \t]*(\{[^}\n]*\}))?(?=\s*(?:max\s|$))/gmu,
    (_, arrow: string, event: string, bang: string, mapping: string | undefined) => {
      const final = bang === "!";
      const fields = cases.get(event);
      if (final && !fields) no("undeclared-output", "no output named " + event);
      if (final && mapping) no("invalid-final-mapping", "final fields come from outputs");
      if (!final && fields)
        no("mixed-output", event + " is declared final and emitted as ordinary");
      const key = "_ending_" + sites.size;
      sites.set(key, {
        name: event,
        final,
        written: event + bang + (mapping ? " " + mapping : ""),
      });
      const take = (fields ?? []).map((field) => field + ": " + field).join(", ");
      return arrow + key + " " + (final ? "{ " + take + " }" : (mapping ?? "{ }"));
    },
  );
  const base = compile(name, lowered, registry, args, project);
  diagnostics.push(...base.diagnostics);
  const finals: Record<string, Fields> = Object.create(null);
  const events: Record<string, Fields> = Object.create(null);

  for (const [event, fields] of cases) {
    const occurrences = [...sites].filter(([, site]) => site.final && site.name === event);
    if (!occurrences.length) no("missing-final", "no final route emits " + event);
    const result: Record<string, Field> = Object.create(null);
    for (const [key] of occurrences) {
      const mapped = lookup(base.visible.events, key);
      for (const field of fields) {
        const next = lookup(mapped, field);
        if (!next) continue; // Existing compile reports the missing source field.
        const before = lookup(result, field);
        const shared = before ? commonField(before, next) : next;
        if (shared) result[field] = shared;
        else no("output-does-not-fit", event + "." + field + " has conflicting types");
      }
    }
    finals[event] = result;
    events[event] = result;
  }
  for (const [key, site] of sites) {
    if (site.final || cases.has(site.name)) continue;
    const before = lookup(events, site.name);
    const fields = lookup(base.visible.events, key) ?? {};
    // Several stages may report the same ordinary event. No path may change
    // its fields. Compare named fixture types, independently of field order.
    if (
      before &&
      (Object.keys(before).length !== Object.keys(fields).length ||
        Object.entries(before).some(([field, type]) => lookup(fields, field)?.kind !== type.kind))
    ) {
      no("event-does-not-fit", "inconsistent fields for ordinary event " + site.name);
    } else events[site.name] = fields;
  }

  function restore(target: Target): EndingTarget {
    if (target._tag !== "emit") return target;
    const site = sites.get(target.event);
    if (!site) {
      no("undeclared-output", "no output named " + target.event);
      return { ...target, final: false };
    }
    return { ...target, event: site.name, final: site.final };
  }

  function restoreText(edge: Edge): string {
    return edge.text.replace(/_ending_\d+\s*\{[^}]*\}/gu, (text) => {
      const key = text.slice(0, text.indexOf(" ")).trim();
      const site = sites.get(key);
      return site ? site.written : text;
    });
  }

  const edges = base.data.edges.map((edge) => ({
    ...edge,
    text: restoreText(edge),
    target: restore(edge.target),
    cap: edge.cap && { ...edge.cap, exhausted: restore(edge.cap.exhausted) },
  }));
  const { outputs: _oldOutputs, ...visible } = base.visible;
  return {
    diagnostics,
    visible: { ...visible, events, finals, invalid: diagnostics.length > 0 },
    questions: base.questions,
    data: { ...base.data, edges, outputs: Object.fromEntries(cases) },
  };
}

// A small projection check for a checked output route. It does not run a flow.
export function projectOutput(target: OutputTarget, values: Readonly<Record<string, unknown>>) {
  const payload: Record<string, unknown> = {};
  for (const [key, source] of Object.entries(target.take)) {
    if (!Object.hasOwn(values, source)) throw Error("missing output " + source);
    payload[key] = values[source];
  }
  return { event: target.event, final: target.final, payload };
}
