import { Program } from "@kalfa/program";
import type { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Option } from "effect";

import { scriptStart } from "./Script.ts";
import { Tree } from "./Tree.ts";

type Services = Context.Context<never>;
type Answer = Required<
  NonNullable<Parameters<typeof ProcessLedger.recoverOn>[1]["installation"]>
>["contextOf"];

/** What a host has for its programs. */
export interface Supplies {
  /** What the installer returned. A program with no declaration is the installer's own code, so it gets this whole. */
  readonly installer: Services;
  /** The services the host itself has that a declaration may name. */
  readonly host: Services;
}
/** Every service a declaration can find here. One that the host has itself comes before the installer's. */
export const known = ({ installer, host }: Supplies): Services => Context.merge(installer, host);
/** What the start file's programs get by their declarations, each with the checks of its own start line. */
export type Checked = ReadonlyMap<object, Services>;

/** The needs a program declares. A script's runner checks its steps before it starts them, so it holds theirs too. */
const needsOf = (program: Program.Any): Program.Declaration["needs"] => [
  ...(Program.binding(program).declaration?.needs ?? []),
  ...(scriptStart(program)?.children ?? []).flatMap((child) => needsOf(child.program)),
];
/** The services a program's declaration names, out of these. */
export const namedBy = (program: Program.Any, services: Services): Services =>
  Context.pick(...needsOf(program).map(({ service }) => service))(services) as Services;

/** Each program's whole context beside the runtime's parts. `runner` is what only a script's runner holds. */
export const contextOf = (
  supplies: Supplies,
  runner: Services,
  checked: Checked = new Map(),
): Answer => {
  const { installer, host } = supplies;
  const services = known(supplies);
  // A script's runner reads its launch's rooms again with the project tree the installer gave.
  const tree = Context.pick(Tree)(installer) as Services;
  const own = Context.merge(installer, Context.pick(Program.Follow)(host) as Services);
  return (given) => {
    // SAFETY: a registry asks only for the programs its host installed.
    const program = given as Program.Any;
    if (!Program.binding(program).declaration) return own;
    const named = checked.get(program) ?? namedBy(program, services);
    return scriptStart(program) ? Context.mergeAll(named, runner, tree) : named;
  };
};

/** The first script among these whose runner would find no project tree, as the installer returned none. A list of programs can hide this need. */
export const withoutTree = (programs: readonly Program.Any[], { installer }: Supplies) =>
  Option.isSome(Context.getOption(installer, Tree))
    ? undefined
    : programs.find((program) => scriptStart(program));
