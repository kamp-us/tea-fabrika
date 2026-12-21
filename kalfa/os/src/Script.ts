import {
  checkPaths,
  checkScript,
  importPath,
  inspectScript,
  type Fault,
  type ScriptFile,
} from "@kalfa/fabsh";
import type { TreeRefused } from "@kalfa/kernel";
import { Process, type Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Equal, Match, Result, Schema } from "effect";

import { declaration as Launch, implementation as runner } from "./InterpreterBuild.ts";
import { type Inspection, type mount, mismatch, type PackRefused } from "./Pack.ts";
import {
  ScriptHost,
  borrowedMatch,
  childName,
  type Child,
  type Choice,
  type Owned,
} from "./ScriptRunner.ts";
import { Tree } from "./Tree.ts";
import { ProgramVersion } from "./version.ts";

// buildProgram({ entry: "kalfa/os/src/InterpreterBuild.ts", target: "es2022" }).
const interpreterVersion = ProgramVersion.make(
  "1e565eb597685662f676725449084fa0884044c445296f1a61f8c7be157ff9c5",
);

type Mount = ReturnType<typeof mount>;
type Failure = TreeRefused | PackRefused | Fault;
type To = (typeof Launch.Type)["borrowed"][number];
const bindingsOf = (borrowed: readonly To[]) =>
  new Map(borrowed.map((to) => [to.role ?? to.name, to.id]));
type Spec = {
  name: typeof Process.Name.Type;
  room: string;
  program: ReturnType<typeof runner>;
  role: "flow";
  version: string;
  args: typeof Launch.Type;
};
interface Plan extends Child {
  readonly paths: Parameters<typeof checkPaths>[0];
  readonly summary: Result.Result.Success<ReturnType<typeof checkPaths>>;
  readonly program: ReturnType<typeof runner>;
  readonly choice: typeof Choice.Type;
  readonly actors: ScriptFile["actors"];
  readonly source: string;
  readonly imports: ReadonlyMap<string, Child | Plan>;
  readonly bind: (children: readonly Child[], versions: Map<Program.Any, string>) => Plan;
  readonly children: readonly Child[];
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
const launches = new WeakMap<
  Program.Any,
  {
    readonly spec: Plan["spec"];
    readonly contract: Result.Result.Success<ReturnType<typeof inspectScript>>;
    readonly choice: typeof Choice.Type;
    readonly selections: (typeof Launch.Type)["selections"];
    readonly matches: (saved: (typeof Launch.Type)["selections"]) => boolean;
    readonly fresh: Effect.Effect<void, Failure>;
    readonly children: readonly Child[];
    readonly validate: NonNullable<Child["validate"]>;
  }
>();
export const scriptStart = (program: Program.Any) => launches.get(program);

const ownedOf = (children: readonly Child[]) =>
  children.flatMap(({ registration, version, choice }, index): (typeof Owned.Type)[] => {
    const own = { registration, version, path: [index] };
    return choice
      ? [
          { ...own, source: choice.source, interpreter: choice.interpreter },
          ...choice.owned.map((item) => ({ ...item, path: [index, ...item.path] })),
        ]
      : [own];
  });

interface Interpreter {
  readonly version: ProgramVersion;
  readonly implementation: typeof runner;
}
const prepare = Effect.fn("os.script.prepare")(function* (
  { version: runtime, implementation }: Interpreter,
  pack: Mount,
  path: string,
  name: string,
  actors: ScriptFile["actors"] = new Map(),
): Effect.fn.Return<Plan, Failure, Tree> {
  const preparedTree = yield* Tree;
  const versions = new Map<Program.Any, string>();
  const catalog = new Map<string, Plan>();
  const visiting = new Set<string>();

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
    const verify = new Map<string, Inspection>([[registration, selected]]);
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
    const file = { source: reading.source, handle, name, programs, actors: new Map(actors) };
    const contract = yield* Effect.fromResult(inspectScript(file));
    const children = contract.slots.map((slot) => programs.get(slot.start.program.text)!);
    const choice = {
      registration,
      version,
      source: file.source,
      interpreter: { registration: "/bin/fabsh", version: runtime },
      owned: ownedOf(children),
    };
    const selections = [...verify].map(([registration, { room, name, read, version }]) => ({
      registration,
      room,
      name,
      read,
      version,
    }));
    // Reads authorize every import. Only programs in actual slots contribute
    // executable versions to the job, plus the script itself.
    const used = new Set([registration, ...children.map((child) => child.registration)]);
    const matches = (saved: (typeof Launch.Type)["selections"]) =>
      saved.length === selections.length &&
      saved.every((selection, index) => {
        const current = selections[index]!;
        return Equal.equals(
          selection,
          used.has(current.registration) ? current : { ...current, version: selection.version },
        );
      });
    const fresh = Effect.gen(function* () {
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
      for (const child of children) {
        const nested = scriptStart(child.program);
        if (nested) yield* nested.fresh;
      }
    }).pipe(Effect.provideService(Tree, preparedTree));
    const validate = Effect.fnUntraced(function* (
      children: readonly Child[],
      launch: typeof Launch.Type,
      metadata: Program.Metadata,
    ) {
      if (
        launch.registration !== registration ||
        !Equal.equals(launch.owned, choice.owned) ||
        !Equal.equals(launch.interpreter, choice.interpreter) ||
        launch.source !== file.source ||
        launch.version !== version ||
        !matches(launch.selections)
      )
        return yield* mismatch();
      const tree = yield* Tree;
      for (const selection of launch.selections) yield* tree.resume(selection.read);
      const args = yield* Schema.decodeUnknownEffect(
        Schema.toCodecJson(Schema.Struct(contract.declaration.args)),
        { onExcessProperty: "error" },
      )(launch.args);
      const checked = yield* Effect.fromResult(checkScript(file, args));
      if (!(yield* borrowedMatch(launch, checked, metadata))) return yield* mismatch();
      if (launch.borrowed.length)
        yield* Effect.fromResult(
          checkPaths(checked.paths, { bindings: bindingsOf(launch.borrowed) }),
        );
      // Borrowed publications need their own delivery path. Never poll them
      // as owned children or silently ignore an installed connection.
      const borrowed = checked.routes.find(
        (r) =>
          r.source >= children.length ||
          (r.send && r.send.slot >= children.length) ||
          (r.limit?.refill && r.limit.refill.source >= children.length),
      );
      if (borrowed)
        return yield* Effect.fail<Fault>({
          code: "unsupported",
          explanation: "This runner cannot deliver a borrowed connection.",
          range: borrowed.range,
          related: [],
        });
      // Check selected descendants before the first sibling can acquire anything.
      for (const [slot, child] of children.entries()) {
        const values = checked.steps[slot]!.args;
        if (child.nested && child.validate) {
          const nested = yield* Effect.fromResult(
            child.nested(launch.name, launch.room, values, launch.borrowed),
          );
          yield* child.validate(nested.args, metadata);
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
    // Startup links checked imports to the supervised programs in the project registry.
    const bind: Plan["bind"] = (children, catalogVersions) => {
      if (!Equal.equals(ownedOf(children), choice.owned))
        throw new Error("invalid supervised script binding");
      const spec: Plan["spec"] = (name, room, args, borrowed) =>
        Result.gen(function* () {
          const checked = yield* checkScript(file, args);
          if (borrowed.length) yield* checkPaths(checked.paths, { bindings: bindingsOf(borrowed) });
          return {
            name,
            room,
            program,
            role: "flow" as const,
            version,
            args: {
              name,
              room,
              ...structuredClone(choice),
              args: checked.encoded,
              selections: structuredClone(selections),
              borrowed: structuredClone(borrowed),
            },
          };
        });
      const check: NonNullable<Child["validate"]> = (launch, metadata) =>
        Effect.flatMap(ScriptHost, ({ resolveChild }) =>
          validate(resolveChild ? children.map(resolveChild) : children, launch, metadata),
        );
      const program = implementation(registration, contract, children, check);
      catalogVersions.set(program, version);
      launches.set(program, {
        contract,
        spec,
        choice,
        selections,
        matches,
        fresh,
        children,
        validate: check,
      });
      return {
        paths: contract.paths,
        summary: {
          outcomes: contract.outcomes,
          worstCase: contract.worstCase,
          caps: contract.caps,
        },
        actors: contract.actors,
        source: file.source,
        choice: structuredClone(choice),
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
        children: children.map((child) => ({ ...child })),
      };
    };
    const plan = bind(children, versions);
    catalog.set(registration, plan);
    visiting.delete(registration);
    return plan;
  });
  return yield* load(path, name);
});

/** Capture the trusted interpreter and its version before a caller selects a pack. */
export const prepareWithInterpreter =
  ({ version, implementation }: Interpreter) =>
  (pack: Mount, path: string, name: string, actors: ScriptFile["actors"] = new Map()) =>
    prepare({ version, implementation }, pack, path, name, actors);

export const Script = {
  prepare: prepareWithInterpreter({ version: interpreterVersion, implementation: runner }),
  childName,
};
