import { type Default, needsOf, ProgramSelection, rowOf, type Traced, Use } from "@kalfa/fabsh";
import type { Step, Transaction } from "@kalfa/ledger";
import { Process, Program, State } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Option, Result, Schema } from "effect";

import { Borrowed, BorrowedList } from "./Bindings.ts";
import { typeText, valueText } from "./Checked.ts";
import { takenDefault } from "./Defaults.ts";
import { runsPlain } from "./RunsWith.ts";

const { role, to } = Borrowed.cases.process.fields;
/** A role the caller supplies: its name alone, or with the process its launch saved for it. A step of the calling script stays unnamed. */
const Role = Schema.Struct({
  role: Schema.NonEmptyString,
  chosen: Schema.optionalKey(Schema.TaggedStruct("process", { role, to })),
});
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
  program: Schema.optionalKey(ProgramSelection),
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
  Program.bind(
    {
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
    },
    { name: "/bin/deps" },
  ),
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
  Program.bind(
    {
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
    },
    { name: "/bin/help" },
  ),
);

/** The program a caller selected: its declaration and uses for that version. */
export interface Selection {
  readonly registration: string;
  readonly version: string;
  readonly room: string;
  readonly declaration: Program.Declaration;
  /** A script's uses. A native program's uses are its needs. */
  readonly uses?: ReadonlyArray<Traced>;
  /** The rooms of the other programs its uses name. An answer names them too. */
  readonly named?: ReadonlyArray<string>;
  /** What a script asks for when a start leaves an argument out. A native program has none. */
  readonly defaults?: ReadonlyArray<Default>;
}

/** What the inspector reads, all of it in one transaction. It starts nothing, binds no implementation and reads no settings. */
export interface Look {
  readonly tx: Pick<Transaction, "read" | "get" | "head">;
  readonly select: (chosen: ProgramSelection) => Option.Option<Selection>;
  /** Whether an answer that names something in each of these rooms may be shown: to the caller, and where the answer lands. */
  readonly canRead: (rooms: ReadonlyArray<string>) => boolean;
  /** The room of a program at this version, if the project lists one. */
  readonly programRoom: (registration: string, version: string | undefined) => string | undefined;
  /** The defaults of a script at this version. */
  readonly defaults: (registration: string, version: string) => ReadonlyArray<Default>;
}
export interface InspectHost {
  /** Decide one answer from one moment of the project. A caller who is no longer in it has nothing to look at. */
  readonly read: <A>(
    metadata: Program.Metadata,
    step: (look: Look | undefined) => ReturnType<Step<A>>,
  ) => Effect.Effect<A>;
}

const refuse = (reason: Refusal["reason"]): Refusal => ({ _tag: "refused", reason });
const launched = Schema.decodeUnknownOption(
  Schema.Struct({
    args: Schema.Record(Schema.String, Schema.Json),
    borrowed: BorrowedList,
  }),
);
/** One argument of a script's job: the value its launch gave, the default the job took, or that it still has to ask. */
function shownArg(
  { arg, role, answer }: Default,
  given: Readonly<Record<string, Schema.Json>>,
  taken: ReturnType<typeof takenDefault>,
): typeof Arg.Type {
  const text = (saved: Schema.Json) => {
    const value = runsPlain(() => Schema.decodeUnknownOption(Schema.toCodecJson(answer))(saved));
    return Option.isSome(value) ? { value: valueText(value.value) } : {};
  };
  if (Object.hasOwn(given, arg))
    return { name: arg, ...text(given[arg]!), source: "given at launch" };
  if (!taken) return { name: arg, source: "pending @" + role };
  return { name: arg, ...text(taken.answer), source: `@${role} · ${taken.source} at launch` };
}
const json = Schema.decodeUnknownSync(Schema.Json);

/**
 * The answers before they are encoded: exactly one target, then the checker's plan or the saved launch. An answer names only what
 * its readers may read, so one room they may not read refuses it whole.
 */
export function answers(host: InspectHost) {
  const exactlyOne = (target: Target) =>
    (target.program === undefined) !== (target.process === undefined);
  const program = (look: Look | undefined, chosen: ProgramSelection) => {
    if (!look) return refuse("denied");
    const found = look.select(chosen);
    if (Option.isNone(found)) return refuse("unknown");
    const { room, named = [] } = found.value;
    return look.canRead([room, ...named]) ? found.value : refuse("denied");
  };
  const usesOf = (selected: Selection) => selected.uses ?? needsOf(selected.declaration);
  const job = (look: Look | undefined, name: typeof Process.Name.Type) => {
    if (!look) return refuse("denied");
    const read = ProcessLedger.registration(look.tx, name);
    const start = Result.isSuccess(read) ? read.success.holder : undefined;
    if (!start) return refuse("unknown");
    // A script's launch keeps the ids it chose, whoever holds those names now.
    const launch = Option.getOrUndefined(launched(start.args));
    const chosen = launch?.borrowed ?? [];
    const lent = chosen.flatMap((entry) => (entry._tag === "process" ? [entry.to.room] : []));
    // A program with no room to check stays unnamed.
    const home = look.programRoom(start.program, start.version);
    if (home === undefined || !look.canRead([start.room ?? "", home, ...lent]))
      return refuse("denied");
    // Whoever a default was asked of holds a role above, so its room is checked already.
    const defaults = launch ? look.defaults(start.program, start.version ?? "") : [];
    return {
      _tag: "described",
      name: start.process,
      description: { program: start.program, version: start.version ?? null },
      roles: chosen.map((entry) =>
        entry._tag === "process"
          ? { role: entry.role, chosen: { _tag: entry._tag, role: entry.role, to: entry.to } }
          : { role: entry.role },
      ),
      args: defaults.map((asked) =>
        shownArg(asked, launch?.args ?? {}, takenDefault(look.tx, start.id, asked.arg)),
      ),
    } as const;
  };
  const deps = Effect.fnUntraced(function* (target: Target, metadata: Program.Metadata) {
    const { program: chosen } = target;
    if (!exactlyOne(target) || chosen === undefined) return refuse("invalid");
    return yield* host.read(metadata, (look) => {
      const selected = program(look, chosen);
      if ("_tag" in selected) return selected;
      return { _tag: "listed", uses: usesOf(selected).map(rowOf) } as const;
    });
  });
  const help = Effect.fnUntraced(function* (target: Target, metadata: Program.Metadata) {
    if (!exactlyOne(target)) return refuse("invalid");
    const { program: chosen } = target;
    if (chosen === undefined)
      return yield* host.read(metadata, (look) => job(look, target.process!));
    return yield* host.read(metadata, (look) => {
      const selected = program(look, chosen);
      if ("_tag" in selected) return selected;
      const description = Program.inspect(selected.declaration);
      if (Result.isFailure(description)) return refuse("invalid");
      const open = usesOf(selected).filter((u) => u.choice._tag === "outstanding");
      return {
        _tag: "described",
        name: chosen.name,
        description: json(description.success),
        roles: [...new Set(open.map((u) => u.role))].map((role) => ({ role })),
        args: (selected.defaults ?? []).map(({ arg, role, operation, answer }) => {
          const type = typeText(answer);
          const source = `asks @${role}.${operation} if omitted`;
          return { name: arg, ...(type && { type }), source };
        }),
      } as const;
    });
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
