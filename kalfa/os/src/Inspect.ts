import { needsOf, rowOf, type Traced, Use } from "@kalfa/fabsh";
import type { Ledger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Option, Result, Schema } from "effect";

import { Borrowed } from "./Bindings.ts";
import { Inspector, type Target } from "./programs/Inspect.ts";

const Refused = Schema.TaggedStruct("refused", {
  reason: Schema.Literals(["invalid", "unknown", "denied"]),
});
/** A role the caller supplies: for a program only its name, for a process what its launch saved for it. */
const Role = Schema.Struct({ role: Schema.NonEmptyString, chosen: Schema.optionalKey(Borrowed) });
const Listed = Schema.TaggedStruct("listed", { uses: Schema.Array(Use) });
const Described = Schema.TaggedStruct("described", {
  name: Schema.String,
  description: Schema.Json,
  roles: Schema.Array(Role),
});
/** What `deps` answers. */
export const DepsAnswer = Schema.Union([Listed, Refused]);
/** What `help` answers. */
export const HelpAnswer = Schema.Union([Described, Refused]);
type Refusal = typeof Refused.Type;

/** A program a caller may name: its declaration and uses for the version the checker selected. */
export interface Selection {
  readonly registration: string;
  readonly version: string;
  readonly room: string;
  readonly declaration: Program.Declaration;
  /** A script's uses. A native program's uses are its needs. */
  readonly uses?: ReadonlyArray<Traced>;
}

/** What the inspector reads. It starts nothing, binds no implementation and reads no settings. */
export interface InspectHost {
  readonly select: (name: string) => Effect.Effect<Option.Option<Selection>>;
  readonly canRead: (metadata: Program.Metadata, room: string) => Effect.Effect<boolean>;
  readonly ledger: Pick<Ledger["Service"], "transaction">;
}

const refused = (reason: Refusal["reason"]): Refusal => ({ _tag: "refused", reason });
const isLaunch = Schema.is(Schema.Struct({ borrowed: Schema.Array(Borrowed) }));
const json = Schema.decodeUnknownSync(Schema.Json);

/** The answers before they are encoded: exactly one target, read access on its room, then the checker's plan or the saved launch. */
export function answers(host: InspectHost) {
  const exactlyOne = (target: Target) =>
    (target.program === undefined) !== (target.process === undefined);
  const program = Effect.fnUntraced(function* (name: string, metadata: Program.Metadata) {
    const found = yield* host.select(name);
    if (Option.isNone(found)) return refused("unknown");
    if (!(yield* host.canRead(metadata, found.value.room))) return refused("denied");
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
    if (!start) return refused("unknown");
    if (!(yield* host.canRead(metadata, start.room ?? ""))) return refused("denied");
    return start;
  });
  const deps = Effect.fnUntraced(function* (target: Target, metadata: Program.Metadata) {
    if (!exactlyOne(target) || target.program === undefined) return refused("invalid");
    const selected = yield* program(target.program, metadata);
    if ("_tag" in selected) return selected;
    return { _tag: "listed", uses: usesOf(selected).map(rowOf) } as const;
  });
  const help = Effect.fnUntraced(function* (target: Target, metadata: Program.Metadata) {
    if (!exactlyOne(target)) return refused("invalid");
    if (target.program !== undefined) {
      const selected = yield* program(target.program, metadata);
      if ("_tag" in selected) return selected;
      const description = Program.inspect(selected.declaration);
      if (Result.isFailure(description)) return refused("invalid");
      const open = usesOf(selected).filter((u) => u.choice._tag === "outstanding");
      return {
        _tag: "described",
        name: target.program,
        description: json(description.success),
        roles: [...new Set(open.map((u) => u.role))].map((role) => ({ role })),
      } as const;
    }
    const start = yield* process(target.process!, metadata);
    if (start._tag === "refused") return start;
    // A script's launch keeps the ids it chose, whoever holds those names now.
    const chosen = isLaunch(start.args) ? start.args.borrowed : [];
    return {
      _tag: "described",
      name: start.process,
      description: { program: start.program, version: start.version ?? null },
      roles: chosen.map((entry) => ({ role: entry.role, chosen: entry })),
    } as const;
  });
  return { deps, help };
}

/** The host's `Inspector` for `deps` and `help`. */
export function inspector(host: InspectHost): Inspector["Service"] {
  const answer = answers(host);
  return Inspector.of({
    deps: (target, metadata) =>
      Effect.map(answer.deps(target, metadata), (a) => json(Schema.encodeSync(DepsAnswer)(a))),
    help: (target, metadata) =>
      Effect.map(answer.help(target, metadata), (a) => json(Schema.encodeSync(HelpAnswer)(a))),
  });
}
