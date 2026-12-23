import { importPath, type Default, type Fault, type ScriptFile } from "@kalfa/fabsh";
import type { TreeRefused } from "@kalfa/kernel";
import { Process, type Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Equal, Match, Result, Schema } from "effect";

import { type Lent, lentAs, type Shape, sliceFor } from "./Bindings.ts";
import { checkGiven, checkPaths, inspectScript } from "./Checked.ts";
import type { declaration as Launch, implementation as runner } from "./InterpreterBuild.ts";
import { type Inspection, type mount, mismatch, type PackRefused } from "./Pack.ts";
import { runsWith } from "./RunsWith.ts";
import {
  ScriptHost,
  childName,
  type Child,
  type Choice,
  type Owned,
  shapeOf,
} from "./ScriptRunner.ts";
import { Tree } from "./Tree.ts";
import type { ProgramVersion } from "./version.ts";

type Mount = ReturnType<typeof mount>;
type Failure = TreeRefused | PackRefused | Fault;
// A sibling has no saved id yet. Its name is unique to its owner, so it still tells two roles apart.
const bindingsOf = (borrowed: readonly Lent[]) =>
  new Map<string, string>(
    borrowed
      .map(lentAs)
      .map((entry) => [
        entry.role,
        entry._tag === "process" ? entry.to.id : "sibling:" + entry.name,
      ]),
  );
/** The line and, when a called script has it, the starts that lead to it. */
type Lost = Pick<Fault, "range" | "related">;
const undelivered = (lost: Lost) =>
  Result.fail<Fault>({
    code: "unsupported",
    explanation: "This runner cannot deliver a borrowed connection.",
    ...lost,
  });
/**
 * The first line on a lent process, in this script or in any script it calls. Borrowed publications need their own delivery
 * path. Never poll them as owned children or silently ignore an installed connection.
 */
function findLent(paths: Plan["paths"], seen = new Set<Plan["paths"]>()): Lost | undefined {
  // Two starts of one script share its lines.
  if (seen.has(paths)) return;
  seen.add(paths);
  const { routes, slots } = paths;
  const lent = (slot: number | undefined) => slot !== undefined && slot >= slots.length;
  const own = routes.find(
    (r) => lent(r.source) || lent(r.send?.slot) || lent(r.limit?.refill?.source),
  );
  if (own) return { range: own.range, related: [] };
  for (const slot of slots) {
    const found = slot.paths && findLent(slot.paths, seen);
    if (found) return { ...found, related: [...found.related, slot.start.range] };
  }
}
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
  readonly uses: NonNullable<Child["uses"]>;
  readonly shape: Shape;
  /** What the script asks for when a start leaves an argument out. */
  readonly defaults: readonly Default[];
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
    borrowed: readonly Lent[],
    /** The roles whose program an explicit `with` chose over the project's. */
    chosen?: readonly string[],
  ) => Result.Result<Spec, Fault>;
}

// Only the exact installed runner can turn a public call into its checked launch.
const launches = new WeakMap<
  object,
  {
    readonly spec: Plan["spec"];
    /** Whether a start with these values and lent processes can run. `spec` refuses for the same reasons. */
    readonly check: (args: unknown, borrowed: readonly Lent[]) => Result.Result<unknown, Fault>;
    readonly contract: Result.Result.Success<ReturnType<typeof inspectScript>>;
    readonly choice: typeof Choice.Type;
    readonly selections: (typeof Launch.Type)["selections"];
    readonly matches: (saved: (typeof Launch.Type)["selections"]) => boolean;
    readonly fresh: Effect.Effect<void, Failure>;
    readonly children: readonly Child[];
    readonly validate: NonNullable<Child["validate"]>;
  }
>();
export const scriptStart = (program: object) => launches.get(program);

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
    const lentRoute = findLent(contract.paths);
    // One start asks this at the prompt, in the room and in its runner. The file was checked once above, and nothing about it
    // can change here, so only its roles are new. The last answer is kept, since one start asks with the same roles each time.
    let last: { readonly roles: string; readonly paths: ReturnType<typeof checkPaths> } | undefined;
    const check = (args: unknown, borrowed: readonly Lent[]) => {
      const bindings = bindingsOf(borrowed);
      const roles = JSON.stringify([...bindings]);
      if (last?.roles !== roles) last = { roles, paths: checkPaths(contract.paths, { bindings }) };
      return Result.flatMap(last.paths, () =>
        lentRoute ? undelivered(lentRoute) : checkGiven(contract, args),
      );
    };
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
      const args = yield* runsWith()(() =>
        Schema.decodeUnknownEffect(Schema.toCodecJson(Schema.Struct(contract.declaration.args)), {
          onExcessProperty: "error",
        })(launch.args),
      );
      const checked = yield* Effect.fromResult(check(args, launch.borrowed));
      const owner = yield* ProcessLedger.Recipient;
      if (!owner) return yield* mismatch();
      const shape = shapeOf(contract, children);
      const values = new Map<string, Readonly<Record<string, unknown>>>();
      // Check selected descendants before the first sibling can acquire anything.
      for (const [slot, child] of children.entries()) {
        const step = checked.steps[slot];
        // It takes a default that is not read yet. The runner asks here again once it is, before any step starts.
        if (!step) continue;
        const { args: given, bindings } = step;
        if (child.nested && child.validate) {
          const borrowed = sliceFor(child.uses ?? [], bindings, shape, owner, launch.borrowed);
          const nested = yield* Effect.fromResult(
            child.nested(childName(owner, slot), launch.room, given, borrowed),
          );
          const inner = yield* child.validate(nested.args, metadata);
          for (const [at, args] of inner.values) values.set(slot + "/" + at, args);
        } else if (
          !(yield* ProcessLedger.prepared(
            child.program,
            child.registration,
            child.declaration,
            Object.keys(child.declaration.args).length ? given : undefined,
          ))
        )
          return yield* mismatch();
        else values.set(String(slot), given);
      }
      return { ...checked, values };
    });
    // Startup links checked imports to the supervised programs in the project registry.
    const bind: Plan["bind"] = (children, catalogVersions) => {
      if (!Equal.equals(ownedOf(children), choice.owned))
        throw new Error("invalid supervised script binding");
      const spec: Plan["spec"] = (name, room, args, borrowed, chosen = []) =>
        Result.gen(function* () {
          const checked = yield* check(args, borrowed);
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
              borrowed: structuredClone(borrowed.map(lentAs)),
              ...(chosen.length ? { chosen } : {}),
            },
          };
        });
      const checkLaunch: NonNullable<Child["validate"]> = (launch, metadata) =>
        Effect.flatMap(ScriptHost, ({ resolveChild }) =>
          validate(resolveChild ? children.map(resolveChild) : children, launch, metadata),
        );
      const program = implementation(
        registration,
        contract,
        children,
        checkLaunch,
        (program, at) =>
          [...actors.values()].find((a) => a.registration === program && a.version === at)
            ?.declaration,
      );
      catalogVersions.set(program, version);
      launches.set(program, {
        contract,
        spec,
        check,
        choice,
        selections,
        matches,
        fresh,
        children,
        validate: checkLaunch,
      });
      return {
        paths: contract.paths,
        summary: {
          outcomes: contract.outcomes,
          worstCase: contract.worstCase,
          caps: contract.caps,
        },
        actors: contract.actors,
        uses: contract.uses,
        defaults: contract.defaults,
        shape: shapeOf(contract, children),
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
        validate: checkLaunch,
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
