import { checkScript, importPath, inspectScript, type Fault, type ScriptFile } from "@kalfa/fabsh";
import type { TreeRefused } from "@kalfa/kernel";
import { Process, type Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Equal, Match, Result, Schema } from "effect";

import { type Inspection, type mount, mismatch, type PackRefused } from "./Pack.ts";
import { borrowedMatch, childName, type Child, Launch, runner } from "./ScriptRunner.ts";
import { Tree } from "./Tree.ts";

type Mount = ReturnType<typeof mount>;
type Failure = TreeRefused | PackRefused | Fault;
type To = typeof ProcessLedger.Addressed.fields.to.Type;
type Spec = {
  name: typeof Process.Name.Type;
  room: string;
  program: ReturnType<typeof runner>;
  role: "flow";
  version: string;
  args: typeof Launch.Type;
};
interface Plan extends Child {
  readonly actors: ScriptFile["actors"];
  readonly source: string;
  readonly program: ReturnType<typeof runner>;
  readonly children: readonly Child[];
  readonly imports: ReadonlyMap<string, Child | Plan>;
  readonly bind: (children: readonly Child[], versions: Map<Program.Any, string>) => Plan;
  readonly programs: readonly Program.Any[];
  readonly versions: ReadonlyMap<Program.Any, string>;
  readonly spec: (
    name: typeof Process.Name.Type,
    room: string,
    args: unknown,
    borrowed: readonly To[],
  ) => Result.Result<Spec, Fault>;
}

// Only the exact installed runner can turn a public call into its checked launch.
const launches = new WeakMap<Program.Any, Plan["spec"]>();
export const scriptStart = (program: Program.Any) => launches.get(program);

const prepare = Effect.fn("os.script.prepare")(function* (
  pack: Mount,
  path: string,
  name: string,
  actors: ScriptFile["actors"] = new Map(),
): Effect.fn.Return<Plan, Failure, Tree> {
  const versions = new Map<Program.Any, string>();
  const catalog = new Map<string, Plan>();
  const visiting = new Set<string>();
  const verify = new Map<string, Inspection>();
  const load = Effect.fnUntraced(function* (
    path: string,
    name: string,
  ): Effect.fn.Return<Plan, Failure, Tree> {
    const registration = path + "/" + name;
    const prior = catalog.get(registration);
    if (prior) return prior;
    if (visiting.has(registration)) return yield* mismatch();
    visiting.add(registration);
    const selected = yield* pack.inspect(path, name);
    if (!("reading" in selected)) return yield* mismatch();
    verify.set(registration, selected);
    const { version, reading } = selected;
    const handle = { path: registration, revision: version };
    const imports = new Map<string, Child | Plan>();
    const programs = new Map<string, Child & { room: string }>();
    for (const line of reading.normalized) {
      const item = Match.value(line).pipe(
        Match.tag("import", (i) => i),
        Match.orElse(() => undefined),
      );
      if (!item) continue;
      const from = importPath(handle, item.room.text);
      if (!from) return yield* mismatch();
      const local = item.name.text;
      const inspection = yield* pack.inspect(from, local);
      const key = from + "/" + local;
      verify.set(key, inspection);
      const choice =
        "reading" in inspection ? yield* load(from, local) : yield* pack.resolve(inspection);
      imports.set(key, "spec" in choice ? choice : { ...choice, registration: key });
      versions.set(choice.program, choice.version);
      programs.set(local, { ...choice, registration: key, room: inspection.room });
    }
    const file = { source: reading.source, handle, name, programs, actors };
    const contract = yield* Effect.fromResult(inspectScript(file));
    const children = contract.slots.map((slot) => programs.get(slot.start.program.text)!);
    const selections = [...verify].map(([registration, { room, name, read, version }]) => ({
      registration,
      room,
      name,
      read,
      version,
    }));
    const validate = Effect.fnUntraced(function* (
      children: readonly Child[],
      launch: typeof Launch.Type,
      metadata: Program.Metadata,
      nested = false,
    ) {
      if (
        launch.source !== file.source ||
        launch.version !== version ||
        !Equal.equals(launch.selections, selections)
      )
        return yield* mismatch();
      // The root has all descendant selections. Pack.resolve rechecks native reads before and after loading.
      if (!nested)
        for (const [key, inspection] of verify) {
          if ("reading" in inspection) {
            const tree = yield* Tree;
            yield* tree.resume(inspection.read);
            const now = yield* pack.inspect(
              key.slice(0, -inspection.name.length - 1),
              inspection.name,
            );
            if (!Equal.equals(inspection, now)) return yield* mismatch();
          } else {
            const actual = yield* pack.resolve(inspection);
            if (
              !versions.has(actual.program) ||
              versions.get(actual.program) !== actual.version ||
              actual.name !== key
            )
              return yield* mismatch();
          }
        }
      const args = yield* Schema.decodeUnknownEffect(
        Schema.toCodecJson(Schema.Struct(contract.declaration.args)),
        { onExcessProperty: "error" },
      )(launch.args);
      const checked = yield* Effect.fromResult(checkScript(file, args));
      if (!(yield* borrowedMatch(launch, checked, metadata))) return yield* mismatch();
      // Check selected descendants before the first sibling can acquire anything.
      for (const [slot, child] of children.entries()) {
        const values = checked.steps[slot]!.args;
        if (child.nested && child.validate) {
          const nested = yield* Effect.fromResult(
            child.nested(launch.name, launch.room, values, launch.borrowed),
          );
          yield* child.validate(nested.args, metadata, true);
        } else if (
          !(yield* ProcessLedger.prepared(
            child.program,
            child.registration,
            child.declaration,
            Object.keys(child.declaration.args).length ? values : undefined,
          ))
        )
          return yield* mismatch();
      }
      return checked;
    });
    // Rebuild the runner against the project registry without changing the standalone plan.
    const bind: Plan["bind"] = (children, catalogVersions) => {
      const spec: Plan["spec"] = (name, room, args, borrowed) =>
        Result.map(checkScript(file, args), (checked) => ({
          name,
          room,
          program,
          role: "flow",
          version,
          args: {
            name,
            room,
            source: file.source,
            version,
            args: checked.encoded,
            selections,
            borrowed,
          },
        }));
      const check: NonNullable<Child["validate"]> = (...args) => validate(children, ...args);
      const program = runner(registration, contract, children, check);
      catalogVersions.set(program, version);
      launches.set(program, spec);
      return {
        actors: contract.actors,
        source: file.source,
        program,
        programs: [...catalogVersions.keys()],
        versions: catalogVersions,
        version,
        registration,
        declaration: contract.declaration,
        spec,
        nested: spec,
        validate: check,
        bind,
        imports,
        children,
      };
    };
    const plan = bind(children, versions);
    catalog.set(registration, plan);
    visiting.delete(registration);
    return plan;
  });
  return yield* load(path, name);
});

export const Script = { prepare, childName };
