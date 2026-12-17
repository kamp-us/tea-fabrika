/**
 * The types of the flags of one group and of what a command's handler gets for them. Every import is a type, so loading this module loads nothing: the root entry names `FlagValues` and stays free of command-line code.
 */
import type * as Flag from "effect/cli/Flag";
import type * as Option from "effect/Option";

import type * as Setting from "../Declaration.ts";
import type { Watched } from "./window.ts";

/** One optional text flag: none when the person did not give it. */
export type Text = Flag.Flag<Option.Option<string>>;

/** One flag per setting a flag may set, by setting name, and the quiet window's for a group with a live setting. A file-only setting has none, so its key is left out and each other key is optional. Names that are only `string` make a plain record. */
export type Flags<R extends ReadonlyArray<Setting.Any>> = string extends R[number]["name"]
  ? Readonly<Record<string, Text>>
  : { readonly [S in Watched<R>[number] as S["fileOnly"] extends true ? never : S["name"]]?: Text };

/** What a command's handler gets for those flags: each flag's text, or none when the person did not give it. */
export type FlagValues<R extends ReadonlyArray<Setting.Any>> = string extends R[number]["name"]
  ? Readonly<Record<string, Option.Option<string>>>
  : {
      readonly [
        S in Watched<R>[number] as S["fileOnly"] extends true ? never : S["name"]
      ]?: Option.Option<string>;
    };
