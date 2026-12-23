import { Program } from "@kalfa/program";
import { Equal, Result, Schema, SchemaAST } from "effect";

import { checkCall, inspectCall, type Selected, unresolved } from "./Check.ts";
import { type Field, type Step } from "./internal/fields.ts";
import { fault, locate } from "./internal/location.ts";
import { inspectPaths, type Options, type Paths } from "./internal/paths.ts";
import { argsOf, described, sizeOf, weightOf } from "./internal/programs.ts";
import { read } from "./internal/read.ts";
import {
  connections,
  fits,
  get,
  invalid,
  type Slot,
  unique,
  unsupported,
} from "./internal/routes.ts";
import { allWork, spend, tooLarge, within, type Work } from "./internal/work.ts";
import {
  type Fault,
  Line,
  ProgramWord,
  Value,
  type Range,
  type SourceHandle,
  type Text,
  type UnnamedStart,
} from "./Syntax.ts";
import { cannotAnswer, type Default, type Traced, usesOf } from "./Uses.ts";

interface Choice extends Selected {
  readonly paths?: Paths;
  readonly room: string;
  readonly registration: string;
}
export interface ScriptFile {
  readonly name: string;
  readonly source: string;
  readonly handle: SourceHandle;
  readonly home?: string;
  readonly programs: ReadonlyMap<string, Choice>;
  readonly actors: ReadonlyMap<string, Choice>;
}

/** Resolve relative imports against the file's own room, even when launched elsewhere. */
export function importPath(handle: SourceHandle, path: string, home?: string) {
  if (home && (path === "~" || path.startsWith("~/"))) path = home + path.slice(1);
  const segments = path.startsWith("/") ? [] : handle.path.split("/").slice(1, -1);
  for (const part of (path.startsWith("/") ? path.slice(1) : path).split("/")) {
    if (part === ".") continue;
    if (part === "..") {
      if (!segments.pop()) return undefined;
    } else if (!part || part === "~") return undefined;
    else segments.push(part);
  }
  return "/" + segments.join("/");
}
// These read the tag alone. A guard would read the whole line again, with every step inside it.
const isArgs = Line.isAnyOf(["args"]);
const isImports = Line.isAnyOf(["imports"]);
const isOutputs = Line.isAnyOf(["outputs"]);
const isRequirement = Line.isAnyOf(["requirement"]);
const isStart = Line.isAnyOf(["start"]);
const hasReference = Value.isAnyOf(["reference"]);
const hasStep = Value.isAnyOf(["step"]);
const namesReference = ProgramWord.isAnyOf(["reference"]);

// So many characters of a value are copied in one step.
const COPIED = 100;
const strict = { onExcessProperty: "error" } as const;
function wire(field: Field, value: unknown, range: Range, work: Work) {
  const codec = Schema.toCodecJson(field);
  const encoded = Schema.encodeUnknownResult(codec, strict)(value);
  if (Result.isFailure(encoded) || !Schema.is(Schema.Json)(encoded.success)) return invalid(range);
  spend(work, sizeOf(field) + Math.ceil(JSON.stringify(encoded.success).length / COPIED));
  const result = Schema.decodeUnknownResult(codec, strict)(structuredClone(encoded.success));
  return Result.isSuccess(result) && Equal.equals(value, result.success)
    ? Result.succeed(encoded.success)
    : invalid(range);
}
function inputsOf(
  starts: readonly UnnamedStart[],
  programs: ScriptFile["programs"],
  names: readonly Text[],
) {
  return Result.gen(function* () {
    const uses = new Map(names.map((n) => [n.text, new Set<Field>()]));
    const pending = [...starts];
    while (pending.length) {
      const start = pending.pop()!;
      const declaration = programs.get(start.program.text)?.declaration;
      if (!declaration || namesReference(start.program)) return yield* invalid(start.program.range);
      yield* unique(start.args.map((a) => a.name));
      for (const { name, value } of start.args) {
        const type = get(declaration.args, name.text);
        if (!type) return yield* invalid(name.range);
        if (hasStep(value)) pending.push(value.start);
        if (hasReference(value)) {
          const fields = uses.get(value.text);
          if (!fields) return yield* invalid(value.range);
          fields.add(type);
        }
      }
    }
    return uses;
  });
}

/** An argument's own type, without the mark that a called program may do without it. */
const present = (field: Field): Field =>
  SchemaAST.isOptional(field.ast) && "schema" in field && Schema.isSchema(field.schema)
    ? present(field.schema as Field)
    : field;

/** Every actor given to a step as a value, also to a step that is itself a value. Such a step may use it at any time. */
function handed(starts: readonly UnnamedStart[]) {
  const names: string[] = [];
  const pending = [...starts];
  for (let start = pending.pop(); start; start = pending.pop())
    for (const { value } of start.args) {
      if (hasStep(value)) {
        pending.push(value.start);
        for (const { value: actor } of value.start.bindings ?? []) names.push(actor.text);
      } else if (Value.isAnyOf(["actor"])(value)) names.push(value.text);
    }
  return names;
}

/**
 * The script's uses, with what it asks each role for. A role that no edge names, no step was handed, and no other use needs, is needed only until
 * the defaults are read, here and in every script this one hands it to.
 */
function asking(
  uses: ReadonlyArray<Traced>,
  defaults: ReadonlyArray<Default>,
  named: ReadonlySet<string>,
): ReadonlyArray<Traced> {
  const once = (use: Traced) => "once" in use && use.once === true;
  return uses.map((use) => {
    if ("need" in use || use.path.length > 0) return use;
    const own = defaults.filter((asked) => asked.role === use.role);
    const others = uses.filter(
      (other) => other !== use && other.role === use.role && other.choice._tag === "outstanding",
    );
    const only = !named.has(use.role) && own.length + others.length > 0 && others.every(once);
    return {
      ...use,
      ...(own.length > 0 && { defaults: own }),
      ...(only && { once: true as const }),
    };
  });
}

type Need = Program.Declaration["needs"][number];
/** Whether two needs list the same optional members. A program knows a member by its contract object, so a copy is another one. */
const sameMembers = ({ optional: one = {} }: Need, { optional: two = {} }: Need) =>
  Object.keys(one).length === Object.keys(two).length &&
  Object.entries(one).every(([name, member]) => two[name] === member);

/** A step's need as the script's own. An age from an argument names that step's argument, which nobody who starts this script can give. */
const asOwn = (need: Need): Need => {
  const { age, ...contract } = need.contract;
  return age?._tag === "argument" ? { ...need, contract } : need;
};

/**
 * Inspect the entire original file without starting any step or needing concrete argument values. `options` name the processes its roles
 * already have, and what is left of its caps.
 */
export const inspectScript = (file: ScriptFile, options?: Options) =>
  inspectWithin(file, allWork(), options);

/** The same, drawing on the work it is given. */
export function inspectWithin(file: ScriptFile, work: Work, options?: Options) {
  const range = locate(file.handle)(0, file.source.length);
  return within(
    work,
    () => inspectFile(file, range, work, options),
    () => tooLarge(range),
  );
}

// Reading one character takes about as long as three steps, and each line as many as these on top.
const READ = 3;
const LINE = 14;
function inspectFile(file: ScriptFile, range: Range, work: Work, options?: Options) {
  return Result.gen(function* () {
    spend(work, READ * file.source.length);
    spend(work, LINE * file.source.split("\n").length);
    const reading = read(file.source, "script", file.handle);
    if (reading.faults[0]) return yield* Result.fail(reading.faults[0]);
    const { nodes } = reading;
    const imports = nodes.filter(isImports);
    yield* unique(imports.flatMap((i) => i.names));
    const programs = new Map<string, Choice>();
    for (const { room, names } of imports) {
      const path = importPath(file.handle, room.text, file.home);
      for (const name of names) {
        const choice = file.programs.get(name.text);
        if (
          !choice ||
          !path ||
          !choice.room ||
          !choice.version ||
          choice.registration !== path + "/" + name.text ||
          choice.registration === file.handle.path ||
          choice.declaration.name !== name.text ||
          Result.isFailure(described(choice.declaration))
        )
          return yield* invalid(name.range);
        spend(work, weightOf(choice.declaration));
        programs.set(name.text, { ...choice, origin: name.range });
      }
    }
    const starts = nodes.filter(isStart);
    const requirements = nodes.filter(isRequirement);
    const actors = new Map<string, Choice>();
    yield* unique(
      nodes.flatMap((n) => (isRequirement(n) ? [n.actor] : isStart(n) && n.alias ? [n.alias] : [])),
    );
    for (const { actor } of requirements) {
      const selected = file.actors.get(actor.text);
      // A role the project does not name stays open for the caller.
      if (!selected) continue;
      if (!selected.version || Result.isFailure(described(selected.declaration)))
        return yield* invalid(actor.range);
      spend(work, weightOf(selected.declaration));
      actors.set(actor.text, selected);
    }
    const args = nodes.filter(isArgs).flatMap((n) => n.items);
    const names = args.map((a) => a.name);
    yield* unique(names);
    const uses = yield* inputsOf(starts, programs, names);
    for (const start of starts) yield* inspectCall(start, { programs, actors }, work);
    const fields = new Map<string, Field>();
    const defaults: Default[] = [];
    for (const { name, type: written, default: asked } of args) {
      const all = [...uses.get(name.text)!];
      const candidates = written
        ? [get(programs.get(written.program.text)?.declaration.args, written.field.text)]
        : all;
      // The start or the default gives it a value, which every step gets. So a step that could do without it takes it as its own type.
      const kinds = new Map(
        candidates.flatMap((type) => (type ? [[present(type).ast, present(type)]] : [])),
      );
      const valid = [...kinds.values()].filter((type) =>
        all.every((target) => fits(type, present(target), work)),
      );
      if (valid.length !== 1 || !valid[0]) return yield* invalid(name.range);
      if (!asked) {
        fields.set(name.text, valid[0]);
        continue;
      }
      const answer = valid[0];
      const role = asked.actor.text;
      const want = { arg: name.text, operation: asked.field.text, answer };
      const selected = actors.get(role);
      const why = !requirements.some(({ actor }) => actor.text === role)
        ? `Add "use @${role}" to this script, so --${want.arg} can ask it.`
        : !selected
          ? `The project names no program for @${role}, so --${want.arg} has nobody to ask.`
          : cannotAnswer(want, role, selected.declaration, work);
      if (why || !selected) return yield* Result.fail(fault("default", why ?? "", asked.range));
      defaults.push({ ...want, role, version: selected.version });
      fields.set(name.text, answer);
    }
    const slots: Slot[] = starts.map((start) => ({
      start,
      declaration: programs.get(start.program.text)!.declaration,
    }));
    // An edge to a role with no program yet has nothing to check against, so `connections` refuses it.
    const roles = requirements.flatMap(({ actor: alias }) => {
      const selected = actors.get(alias.text);
      return selected ? [{ alias, ...selected }] : [];
    });
    const routes = yield* connections(
      reading,
      slots,
      nodes.filter(isOutputs).flatMap((n) => n.items),
      roles,
      work,
    );
    const other = nodes.find(
      (n) =>
        !Line.isAnyOf(["start", "edge", "requirement", "imports", "args", "inputs", "outputs"])(n),
    );
    if (other) return yield* unsupported(other.range);
    const traced = yield* usesOf(
      new Map(requirements.map(({ actor: { text } }) => [text, actors.get(text)])),
      starts.map((start) => ({ start, selected: programs.get(start.program.text)! })),
      work,
    );
    spend(work, traced.length);
    const named = new Set([
      ...handed(starts),
      ...nodes.flatMap((node) => {
        if (!Line.isAnyOf(["edge"])(node)) return [];
        const { from, to, cap } = node;
        return [from, to, cap?.refill, cap?.otherwise].flatMap((end) =>
          end && "actor" in end ? [end.actor.text] : [],
        );
      }),
    ]);
    const found = asking(traced, defaults, named);
    const needs = new Map<string, Program.Declaration["needs"][number]>();
    const exposed = new Map(actors);
    for (const use of found) {
      if (use.choice._tag !== "outstanding") continue;
      if ("need" in use) {
        const prior = needs.get(use.need.service.key);
        if (
          prior &&
          (!Equal.equals(prior.contract, use.need.contract) || !sameMembers(prior, use.need))
        )
          return yield* invalid(range);
        needs.set(use.need.service.key, use.need);
      } else if (use.requirement.program !== undefined && !exposed.has(use.role)) {
        // A child's actor role keeps its name, so the host's actor map names its program.
        const selected = file.actors.get(use.role);
        if (
          !selected ||
          selected.registration !== use.requirement.program ||
          selected.version !== use.requirement.version
        )
          return yield* invalid(range);
        exposed.set(use.role, selected);
      }
    }
    const outputs = Object.fromEntries(
      nodes
        .filter(isOutputs)
        .flatMap((n) => n.items.map((o) => [o.name.text, routes.events[o.name.text]!] as const)),
    );
    for (const { declaration } of slots) spend(work, declaration.startup.actions.length);
    for (const need of needs.values()) spend(work, sizeOf(need.contract.input));
    const derived = Program.derive(file.name, {
      args: Object.fromEntries(
        [...fields].map(([name, field]) => [
          name,
          defaults.some(({ arg }) => arg === name) ? Schema.optionalKey(field) : field,
        ]),
      ),
      inputs: Object.fromEntries([...routes.inputs].map(([name, d]) => [name, d.schema])),
      events: routes.events,
      outputs,
      startup: { actions: [...new Set(slots.flatMap((s) => s.declaration.startup.actions))] },
      needs: [...needs.values()].map(asOwn),
    });
    if (Result.isFailure(derived)) return yield* invalid(range);
    const declaration = derived.success;
    const summary = yield* inspectPaths(
      {
        declaration,
        handle: file.handle,
        range,
        roles,
        ...routes,
        slots: slots.map(({ start }) => ({ ...programs.get(start.program.text)!, start })),
      },
      work,
      options,
    );
    return {
      declaration,
      reading,
      slots,
      ...routes,
      programs,
      actors: exposed,
      /** Every argument's type, whether or not a start may leave it out. */
      fields,
      /** What the script asks for when a start leaves an argument out, in the order of its lines. */
      defaults,
      uses: found,
      range,
      ...summary,
    };
  });
}

type Inspected = Result.Result.Success<ReturnType<typeof inspectScript>>;

const inRest = <A>(inspected: Inspected, step: (work: Work) => Result.Result<A, Fault>) => {
  // Like the paths of a start, its values draw on what the check of the file left.
  const work = { ...inspected.paths.rest };
  return within(
    work,
    () => step(work),
    () => tooLarge(inspected.range),
  );
};

/** Substitute typed values in the checked calls and freeze their wire representations before launch. */
export const checkArgs = (inspected: Inspected, args: unknown) =>
  inRest(inspected, (work) =>
    Result.gen(function* () {
      const { steps, ...checked } = yield* valuesOf(inspected, args, work);
      const all = steps.filter((step) => step !== undefined);
      // An argument that waits for its default is a hole in a step.
      return all.length === steps.length
        ? { ...checked, steps: all }
        : yield* invalid(inspected.range);
    }),
  );
/**
 * Check a start that may leave out each argument with a default. What it gives is checked as `checkArgs` does. A step that takes one
 * left out is `undefined`: it can be checked only once the default is read.
 */
export const checkGiven = (inspected: Inspected, args: unknown) =>
  inRest(inspected, (work) => valuesOf(inspected, args, work));
function valuesOf(inspected: Inspected, args: unknown, work: Work) {
  return Result.gen(function* () {
    const { schema } = argsOf(inspected.declaration);
    const supplied = Schema.decodeUnknownResult(Schema.toType(schema), strict)(args);
    if (Result.isFailure(supplied)) return yield* invalid(inspected.range);
    const encoded = yield* wire(schema, supplied.success, inspected.range, work);
    const holes = inspected.defaults.flatMap(({ arg }) =>
      Object.hasOwn(supplied.success, arg) ? [] : [[arg, unresolved] as const],
    );
    const values = { ...supplied.success, ...Object.fromEntries(holes) };
    const steps: (Step | undefined)[] = [];
    for (const { start, declaration } of inspected.slots) {
      const step = yield* checkCall(start, inspected, values, work);
      if (Object.values(step.args).includes(unresolved)) {
        steps.push(undefined);
        continue;
      }
      yield* wire(argsOf(declaration).schema, step.args, start.range, work);
      steps.push(step);
    }
    return { ...inspected, steps, encoded };
  });
}

/** Inspect a file and check the values of one start of it. */
export const checkScript = (file: ScriptFile, args: unknown) =>
  Result.flatMap(inspectScript(file), (inspected) => checkArgs(inspected, args));
