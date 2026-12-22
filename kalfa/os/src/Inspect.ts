import { type Default, needsOf, rowOf, type Traced, typeText, Use, valueText } from "@kalfa/fabsh";
import type { Ledger } from "@kalfa/ledger";
import { Process, Program, State } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Option, Result, Schema } from "effect";

import { Borrowed, BorrowedList } from "./Bindings.ts";
import { takenDefault } from "./Defaults.ts";

/** A role the caller supplies: for a program only its name, for a process what its launch saved for it. */
const Role = Schema.Struct({ role: Schema.NonEmptyString, chosen: Schema.optionalKey(Borrowed) });
/** An argument that has a default: for a program whom it asks, for a process its value and where that came from. */
const Arg = Schema.Struct({
  name: Schema.NonEmptyString,
  type: Schema.optionalKey(Schema.NonEmptyString),
  value: Schema.optionalKey(Schema.String),
  source: Schema.NonEmptyString,
});
const refused = { reason: Schema.Literals(["invalid", "unknown", "denied"]) };
const listed = { uses: Schema.Array(Use) };
const described = {
  name: Schema.String,
  description: Schema.Json,
  roles: Schema.Array(Role),
  args: Schema.Array(Arg),
};
/** The described arguments as lines to print, one each. */
export const argLines = (args: ReadonlyArray<typeof Arg.Type>): string[] =>
  args.map(({ name, type, value, source }) =>
    ["--" + name, type, value, source].filter((part) => part !== undefined).join("   "),
  );
/** What `deps` answers. */
export const DepsAnswer = Schema.TaggedUnion({ listed, refused });
/** What `help` answers. */
export const HelpAnswer = Schema.TaggedUnion({ described, refused });
type Refusal = Extract<typeof DepsAnswer.Type, { readonly _tag: "refused" }>;

const args = {
  program: Schema.optionalKey(Schema.NonEmptyString),
  process: Schema.optionalKey(Process.Name),
};
const Target = Schema.Struct(args);
/** Which program or running process to inspect. A call names exactly one. */
export type Target = typeof Target.Type;
const input = Schema.Struct({ target: Target, metadata: Program.Metadata });

const describe = {
  role: "inspector",
  path: [],
  version: "1",
  events: {},
  input,
} as const;
export const inspectDeps = { ...describe, operation: "deps", answer: DepsAnswer } as const;
export const inspectHelp = { ...describe, operation: "help", answer: HelpAnswer } as const;
/** Answers `deps` for the caller of the current step. The host supplies it and checks the caller's read access. */
export class InspectDeps extends Program.Service<
  InspectDeps,
  Program.Provider<typeof inspectDeps>
>()("@kalfa/os/InspectDeps") {}
/** Answers `help` for the caller of the current step, as `InspectDeps` does for `deps`. */
export class InspectHelp extends Program.Service<
  InspectHelp,
  Program.Provider<typeof inspectHelp>
>()("@kalfa/os/InspectHelp") {}

const inputs = {
  "@wake": Schema.Record(Schema.String, Schema.Never).annotate({ actions: ["read"] }),
};
const startup = { actions: ["read"] };
const Refused = Schema.Struct(refused).annotate({ final: true });
/** The provider answers each call at once, so only one that is away is tried again. */

const depsAnswer = State.make("deps", {
  schema: Schema.NullOr(DepsAnswer),
  defaultValue: () => null,
});
const depsProgram = Program.make("deps", {
  args,
  inputs,
  events: { listed: Schema.Struct(listed).annotate({ final: true }), refused: Refused },
  outputs: { answer: Schema.NullOr(DepsAnswer) },
  startup,
  needs: [{ service: InspectDeps, contract: inspectDeps }],
});
/** `deps --program p` ends with one row for each use of p, one per path. */
export const deps = Result.getOrThrow(
  Program.bind({
    declaration: depsProgram,
    implementation: Program.implement(depsProgram, {
      inputs: {
        "@wake": (_, { args: target }) =>
          Program.gen(function* () {
            const { metadata } = yield* Program.Step;
            const provider = yield* InspectDeps;
            const answer = yield* provider.call({ target, metadata });
            yield* depsAnswer.set(answer);
            yield* DepsAnswer.match(answer, {
              listed: ({ uses }) => Program.emit(depsProgram, "listed", { uses }),
              refused: ({ reason }) => Program.emit(depsProgram, "refused", { reason }),
            });
          }),
      },
      outputs: () =>
        Program.gen(function* () {
          return { answer: yield* depsAnswer };
        }),
    }),
  }),
);

const helpAnswer = State.make("help", {
  schema: Schema.NullOr(HelpAnswer),
  defaultValue: () => null,
});
const helpProgram = Program.make("help", {
  args,
  inputs,
  events: { described: Schema.Struct(described).annotate({ final: true }), refused: Refused },
  outputs: { answer: Schema.NullOr(HelpAnswer) },
  startup,
  needs: [{ service: InspectHelp, contract: inspectHelp }],
});
/** `help --program p` or `help --process @t` ends with its description and each role its caller supplies, once. */
export const help = Result.getOrThrow(
  Program.bind({
    declaration: helpProgram,
    implementation: Program.implement(helpProgram, {
      inputs: {
        "@wake": (_, { args: target }) =>
          Program.gen(function* () {
            const { metadata } = yield* Program.Step;
            const provider = yield* InspectHelp;
            const answer = yield* provider.call({ target, metadata });
            yield* helpAnswer.set(answer);
            yield* HelpAnswer.match(answer, {
              described: ({ _tag, ...shown }) => Program.emit(helpProgram, "described", shown),
              refused: ({ reason }) => Program.emit(helpProgram, "refused", { reason }),
            });
          }),
      },
      outputs: () =>
        Program.gen(function* () {
          return { answer: yield* helpAnswer };
        }),
    }),
  }),
);

/** A program a caller may name: its declaration and uses for the version the checker selected. */
export interface Selection {
  readonly registration: string;
  readonly version: string;
  readonly room: string;
  readonly declaration: Program.Declaration;
  /** A script's uses. A native program's uses are its needs. */
  readonly uses?: ReadonlyArray<Traced>;
  /** What a script asks for when a start leaves an argument out. A native program has none. */
  readonly defaults?: ReadonlyArray<Default>;
}

/** What the inspector reads. It starts nothing, binds no implementation and reads no settings. */
export interface InspectHost {
  readonly select: (name: string) => Effect.Effect<Option.Option<Selection>>;
  readonly canRead: (metadata: Program.Metadata, room: string) => Effect.Effect<boolean>;
  /** The defaults of the script a process runs, by its program and version. */
  readonly defaults: (program: string, version: string) => ReadonlyArray<Default>;
  readonly ledger: Pick<Ledger["Service"], "transaction">;
}

const refuse = (reason: Refusal["reason"]): Refusal => ({ _tag: "refused", reason });
const launched = Schema.decodeUnknownOption(
  Schema.Struct({
    args: Schema.Record(Schema.String, Schema.Json),
    borrowed: BorrowedList,
  }),
);
/** One argument of a running script: the value its launch gave, the default its job took, or that it still has to ask. */
function shownArg(
  { arg, role, answer }: Default,
  given: Readonly<Record<string, Schema.Json>>,
  taken: ReturnType<typeof takenDefault>,
): typeof Arg.Type {
  const text = (saved: Schema.Json) => {
    const value = Schema.decodeUnknownOption(Schema.toCodecJson(answer))(saved);
    return Option.isSome(value) ? { value: valueText(value.value) } : {};
  };
  if (Object.hasOwn(given, arg))
    return { name: arg, ...text(given[arg]!), source: "given at launch" };
  if (!taken) return { name: arg, source: "pending @" + role };
  return { name: arg, ...text(taken.answer), source: `@${role} · ${taken.source} at launch` };
}
const json = Schema.decodeUnknownSync(Schema.Json);

/** The answers before they are encoded: exactly one target, read access on its room, then the checker's plan or the saved launch. */
export function answers(host: InspectHost) {
  const exactlyOne = (target: Target) =>
    (target.program === undefined) !== (target.process === undefined);
  const program = Effect.fnUntraced(function* (name: string, metadata: Program.Metadata) {
    const found = yield* host.select(name);
    if (Option.isNone(found)) return refuse("unknown");
    if (!(yield* host.canRead(metadata, found.value.room))) return refuse("denied");
    return found.value;
  });
  const usesOf = (selected: Selection) => selected.uses ?? needsOf(selected.declaration);
  const process = Effect.fnUntraced(function* (
    name: typeof Process.Name.Type,
    metadata: Program.Metadata,
  ) {
    const start = yield* host.ledger
      .transaction((tx) => {
        const read = ProcessLedger.registration(tx, name);
        return Result.isSuccess(read) ? read.success.holder : undefined;
      })
      .pipe(Effect.orDie);
    if (!start) return refuse("unknown");
    if (!(yield* host.canRead(metadata, start.room ?? ""))) return refuse("denied");
    return start;
  });
  const deps = Effect.fnUntraced(function* (target: Target, metadata: Program.Metadata) {
    if (!exactlyOne(target) || target.program === undefined) return refuse("invalid");
    const selected = yield* program(target.program, metadata);
    if ("_tag" in selected) return selected;
    return { _tag: "listed", uses: usesOf(selected).map(rowOf) } as const;
  });
  const help = Effect.fnUntraced(function* (target: Target, metadata: Program.Metadata) {
    if (!exactlyOne(target)) return refuse("invalid");
    if (target.program !== undefined) {
      const selected = yield* program(target.program, metadata);
      if ("_tag" in selected) return selected;
      const description = Program.inspect(selected.declaration);
      if (Result.isFailure(description)) return refuse("invalid");
      const open = usesOf(selected).filter((u) => u.choice._tag === "outstanding");
      return {
        _tag: "described",
        name: target.program,
        description: json(description.success),
        roles: [...new Set(open.map((u) => u.role))].map((role) => ({ role })),
        args: (selected.defaults ?? []).map(({ arg, role, operation, answer }) => {
          const type = typeText(answer);
          const source = `asks @${role}.${operation} if omitted`;
          return { name: arg, ...(type && { type }), source };
        }),
      } as const;
    }
    const start = yield* process(target.process!, metadata);
    if (start._tag === "refused") return start;
    // A script's launch keeps the ids it chose, whoever holds those names now.
    const launch = Option.getOrUndefined(launched(start.args));
    const chosen = launch?.borrowed ?? [];
    const defaults = launch ? host.defaults(start.program, start.version ?? "") : [];
    const taken = yield* host.ledger
      .transaction((tx) => defaults.map(({ arg }) => takenDefault(tx, start.id, arg)))
      .pipe(Effect.orDie);
    return {
      _tag: "described",
      name: start.process,
      description: { program: start.program, version: start.version ?? null },
      roles: chosen.map((entry) => ({ role: entry.role, chosen: entry })),
      args: defaults.map((asked, i) => shownArg(asked, launch?.args ?? {}, taken[i])),
    } as const;
  });
  return { deps, help };
}

/** The host's providers for `deps` and `help`. */
export const inspector = (host: InspectHost) => {
  const answer = answers(host);
  return Context.make(InspectDeps, {
    contract: inspectDeps,
    call: ({ target, metadata }) => answer.deps(target, metadata),
  }).pipe(
    Context.add(InspectHelp, {
      contract: inspectHelp,
      call: ({ target, metadata }) => answer.help(target, metadata),
    }),
  );
};
