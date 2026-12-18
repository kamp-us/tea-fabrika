import {
  check,
  empty,
  type Declarations,
  type Diagnostic,
  type FlowData,
  type Target,
  type Project,
  signature,
} from "./data.ts";
import { F, lookup, type Declaration, type Field, type Fields, type Question } from "./declare.ts";
// PROTOTYPE, throwaway, never merged. Read one real file, check its declarations, and trace every question's public route.
import { parse, resolve } from "./parse.ts";

// Optional name fixtures for the named Tracker call experiment. The existing
// checker does not model caller environments.
export type TopNames = Readonly<Record<string, "agent" | "person" | "process">>;

export interface Compiled {
  readonly data: FlowData;
  readonly visible: Declaration;
  readonly diagnostics: ReadonlyArray<Diagnostic>;
  readonly questions: ReadonlyArray<Question>;
}

// This fixture knows identity and a declared case of a wider type. It never
// decides that two schemas agree just because their fields look the same.
function fits(given: Field, wanted: Field): boolean {
  return given === wanted || given.parent === wanted;
}

export function compile(
  name: string,
  source: string,
  registry: Declarations,
  supplied: Readonly<Record<string, string>> = {},
  project: Project = {},
  topNames?: TopNames,
): Compiled {
  const diagnostics: Diagnostic[] = [];
  const no = (code: string, message: string) =>
    void diagnostics.push({ code, level: "error", message });
  const args: Record<string, Field> = Object.create(null);
  const inputs: Record<string, Fields> = Object.create(null);
  const outputs: Record<string, Field> = Object.create(null);
  const events: Record<string, Fields> = { done: outputs, stopped: { why: F.text } };
  const questions: Question[] = [];
  let data = empty;
  let optional: string[] = [];
  const needs = new Set<string>();
  try {
    const script = parse(source);
    // All local bindings exist for the whole script, regardless of line order.
    const localNames = new Map<string, "process" | "call">();
    for (const step of script.steps) localNames.set(step.name, "process");
    for (const call of script.calls) localNames.set(call.name, "call");
    const topKind = (name: string) => (lookup(project, name) ? "process" : lookup(topNames, name));
    // A supplied value comes from the caller. A written literal or default
    // comes from the script. Look up each reference in its own scope once.
    const article = (kind: string) => (/^[aeiou]/u.test(kind) ? "an " : "a ") + kind;
    const checkName = (value: string, wanted: Field, site: string, caller = false) => {
      if (!value.startsWith("@")) {
        if (topNames && wanted.kind === F.agent.kind)
          no("name-required", `${site} needs an @agent name`);
        return;
      }
      const name = value.slice(1);
      const kind = (caller ? undefined : localNames.get(name)) ?? topKind(name);
      if (!kind) {
        if (topNames) no("unknown-name", site + ": unknown name " + value);
      } else if (kind === "call" || kind !== wanted.kind) {
        no(
          "wrong-name-kind",
          site + " needs " + article(wanted.kind) + ". " + value + " names " + article(kind) + ".",
        );
      }
    };
    // Static declarations. No running process or handler is needed to check a script.
    const contracts: Record<string, Project[string]> = Object.create(null);
    for (const name of script.requires) {
      if (needs.has(name)) no("duplicate-use", "duplicate use @" + name);
      needs.add(name);
      const service = lookup(project, name);
      if (!service) {
        const kind = topKind(name);
        if (kind && kind !== "process")
          no(
            "wrong-name-kind",
            "use @" + name + " needs a project process. @" + name + " names " + article(kind) + ".",
          );
        else no("missing-name", "missing @" + name);
      } else contracts[name] = service;
    }
    for (const item of [...script.steps, ...script.calls])
      if (needs.has(item.name)) no("name-taken", "@" + item.name + " already required");
    const programs: Record<string, Declaration> = Object.create(null);
    const imports = new Set<string>();
    for (const use of script.uses)
      for (const named of use.names) {
        if (imports.has(named)) no("duplicate-import", `duplicate import ${named}`);
        imports.add(named);
        const program = lookup(registry, named);
        if (!program || (program.folder !== undefined && program.folder !== use.folder))
          no("unknown-import", `no program ${named} from ${use.folder}`);
        else programs[named] = program;
      }
    const declared = new Set<string>();
    const inferred = new Map<string, Array<{ field: Field; site: string }>>();
    const invalidInference = new Set<string>();
    for (const arg of script.args) {
      if (declared.has(arg.name)) no("arg-taken", `duplicate arg --${arg.name}`);
      declared.add(arg.name);
      if (arg.like === null) {
        inferred.set(arg.name, []);
        continue;
      }
      const field = lookup(programs[arg.like.program]?.args, arg.like.arg);
      if (field === undefined)
        no("unknown-arg-type", `no imported ${arg.like.program}.${arg.like.arg}`);
      else args[arg.name] = field;
    }
    for (const member of [...script.steps, ...script.calls]) {
      for (const [flag, value] of Object.entries(member.args)) {
        if (!value.startsWith("$")) continue;
        const name = value.slice(1);
        const wantedType = lookup(
          "program" in member
            ? programs[member.program]?.args
            : signature(contracts, member)?.fields,
          flag,
        );
        if (!declared.has(name)) {
          no("unknown-arg-reference", `${member.name} --${flag} references undeclared ${value}`);
          continue;
        }
        const uses = inferred.get(name);
        if (uses) {
          const site = `${member.name} --${flag}`;
          if (!wantedType) {
            invalidInference.add(name);
            no("invalid-arg-use", `${site} cannot supply the type of ${value}`);
          } else uses.push({ field: wantedType, site });
          continue;
        }
        const suppliedType = args[name];
        if (suppliedType && wantedType && !fits(suppliedType, wantedType))
          no(
            "arg-does-not-fit",
            `${member.name} --${flag} needs ${wantedType.kind} but ${value} is ${suppliedType.kind}`,
          );
      }
    }
    for (const [name, uses] of inferred) {
      if (invalidInference.has(name)) continue;
      if (!uses.length) {
        no("unused-inferred-arg", `cannot infer --${name}: no known flag uses $${name}`);
        continue;
      }
      // Try each required type as if the author had written it explicitly.
      const possible = new Set(uses.map((use) => use.field));
      const candidates = [...possible].filter((field) =>
        uses.every((target) => fits(field, target.field)),
      );
      if (candidates.length === 1) args[name] = candidates[0]!;
      else {
        const sites = uses
          .map(({ site, field }) => `${site} (${field.kind})`)
          .sort()
          .join(", ");
        no(
          "arg-inference-conflict",
          `no single declared type for $${name} fits all uses: ${sites}`,
        );
      }
    }
    for (const arg of script.args) {
      const wanted = args[arg.name];
      if (!wanted) continue;
      if (arg.fallback !== null) checkName(arg.fallback, wanted, "default --" + arg.name);
      const value = lookup(supplied, arg.name);
      if (value !== undefined) checkName(value, wanted, "caller --" + arg.name, true);
    }
    for (const member of [...script.steps, ...script.calls]) {
      const fields =
        "program" in member ? programs[member.program]?.args : signature(contracts, member)?.fields;
      const site = "program" in member ? member.program : "@" + member.process + " " + member.input;
      for (const [flag, value] of Object.entries(member.args)) {
        const wanted = lookup(fields, flag);
        if (wanted && !value.startsWith("$")) checkName(value, wanted, site + " --" + flag);
      }
    }
    optional = script.args.filter((arg) => arg.fallback !== null).map((arg) => arg.name);
    data = resolve(script, supplied, programs);
    diagnostics.push(...check(data, programs, { file: true }, contracts));
    const step = (alias: string) =>
      programs[data.steps.find((one) => one.name === alias)?.program ?? ""];
    for (const input of data.inputs) {
      const inner = lookup(step(input.to)?.inputs, input.input);
      if (!inner) continue;
      const fields: Record<string, Field> = Object.create(null);
      for (const [key, field] of Object.entries(inner)) {
        const external = input.take[key]!;
        if (fields[external] && fields[external].kind !== field.kind)
          no("input-does-not-fit", `[${input.text}] ${external} has conflicting types`);
        fields[external] = field;
      }
      inputs[input.name] = fields;
      if (input.name === "stop")
        no("reserved-input", `[${input.text}] stop is an ending command, not an answer`);
    }
    let successes = 0;
    for (const edge of data.edges) {
      const call = data.calls.find((c) => c.name === edge.from);
      const fields =
        lookup(call ? signature(contracts, call)?.replies : step(edge.from)?.events, edge.event) ??
        {};
      const visit = (target: Target, id: string) => {
        if (target._tag === "hole") {
          const wanted = lookup(step(target.to)?.inputs, target.input);
          const routes = data.inputs
            .filter(
              (input) =>
                input.name !== "stop" && input.to === target.to && input.input === target.input,
            )
            .map((input) => ({
              name: input.name,
              fields: inputs[input.name] ?? {},
              hops: [input],
            }));
          questions.push({
            id,
            site: edge.text,
            target: { to: target.to, input: target.input },
            fields: wanted ?? {},
            routes,
          });
        } else if (target._tag === "end" && target.ending === "done") {
          successes++;
          for (const key of data.outputs) {
            const next = lookup(fields, key);
            const before = outputs[key];
            if (!next) no("missing-output", `[${edge.text}] cannot supply ${key}`);
            else if (!before || before.kind === next.kind) outputs[key] = next;
            else if (before.parent && before.parent.kind === next.parent?.kind)
              outputs[key] = before.parent;
            else if (before.parent?.kind === next.kind) outputs[key] = next;
            else if (next.parent?.kind !== before.kind)
              no("output-does-not-fit", `[${edge.text}] ${key} has conflicting types`);
          }
        } else if (target._tag === "emit") {
          if (lookup(events, target.event))
            no("event-taken", `[${edge.text}] duplicate public event ${target.event}`);
          const mapped: Record<string, Field> = Object.create(null);
          for (const [key, from] of Object.entries(target.take)) {
            if (!lookup(fields, from)) no("unknown-field", `[${edge.text}] no ${from} to emit`);
            else mapped[key] = fields[from]!;
          }
          events[target.event] = mapped;
        }
      };
      visit(edge.target, edge.id);
      if (edge.cap) visit(edge.cap.exhausted, `${edge.id}:then`);
    }
    if (!successes && data.outputs.length) no("missing-success", "no done! can supply the outputs");
    // A child's local question is a distinct obligation for each instance. Each hop must name an input on the very
    // instance whose child route can answer that question. Field names and shapes cannot substitute for this identity.
    for (const member of data.steps) {
      const child = step(member.name);
      for (const name of child?.needs ?? []) {
        needs.add(name);
        if (!lookup(project, name)) no("missing-name", "step " + member.name + " needs @" + name);
      }
      if (child?.invalid)
        no(
          "invalid-child",
          `the script ${member.program} at ${member.name} did not pass its check`,
        );
      for (const question of child?.questions ?? []) {
        const routes = question.routes.flatMap((route) =>
          data.inputs
            .filter(
              (input) =>
                input.name !== "stop" && input.to === member.name && input.input === route.name,
            )
            .map((input) => ({
              name: input.name,
              fields: inputs[input.name] ?? {},
              hops: [input, ...route.hops],
            })),
        );
        questions.push({
          ...question,
          id: `${member.name}/${question.id}`,
          site: `${member.name} / ${question.site}`,
          routes,
        });
      }
    }
    for (const q of questions)
      if (!q.routes.length)
        no(
          "question-without-answer",
          `[${q.site}] no public input answers ${q.target.to}.${q.target.input}`,
        );
  } catch (error) {
    no("parse-error", error instanceof Error ? error.message : String(error));
  }
  const visible: Declaration = {
    needs: [...needs],
    name,
    folder: ".",
    args,
    inputs,
    outputs,
    events,
    optional,
    questions,
    invalid: diagnostics.some((d) => d.level === "error"),
  };
  return { data, visible, diagnostics, questions };
}
