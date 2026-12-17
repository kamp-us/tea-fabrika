/**
 * One `effect/cli` flag per setting a flag may set. Loading this module runs nothing: the names Effect keeps are read when the flags are made.
 */
import * as Command from "effect/cli/Command";
import * as CommandSpec from "effect/cli/CommandSpec";
import * as Flag from "effect/cli/Flag";
import * as Option from "effect/Option";

import type * as Setting from "../../Declaration.ts";
import type { Text } from "../flags.ts";

/** The names and aliases Effect's runner reads before a command's own flags, from its default built-ins. Read on each call, so loading this module runs nothing. */
const kept = (): ReadonlySet<string> =>
  new Set(
    Option.getOrThrow(CommandSpec.resolve(Command.make("x"), ["x"])).flags.flatMap((flag) =>
      flag.scope._tag === "Global" ? [flag.name, ...flag.aliases] : [],
    ),
  );

/**
 * Makes one flag for each setting that is not file-only, named as the setting is, with its description as help text.
 *
 * Throws an `Error` when a setting's flag would be one Effect's command line keeps for itself, as `help`.
 */
export const make = (settings: ReadonlyArray<Setting.Any>): Readonly<Record<string, Text>> => {
  const reserved = kept();

  return Object.fromEntries(
    settings
      .filter((s) => !s.fileOnly)
      .map((s) => {
        if (reserved.has(s.name)) {
          throw new Error(
            `Settings cannot be declared: ${s.name} is a flag Effect's command line keeps for itself.`,
          );
        }

        return [
          s.name,
          Flag.String(s.name).pipe(Flag.withDescription(s.description), Flag.optional),
        ];
      }),
  );
};
