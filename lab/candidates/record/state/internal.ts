/** The step that is running, as the free functions of `State` and `Step` reach it. Nobody else needs this. */
import { Context, type Schema } from "effect";
import type { Declaration } from "./State.ts";
import type { Info, Past, Write } from "./Step.ts";

/** A state, or one member of a family. */
export type Cell = Declaration & { readonly key: Schema.Json | undefined };

export interface CurrentStep {
  readonly info: Info;
  readonly get: (state: Cell) => unknown;
  readonly entries: (family: Declaration & { readonly keySchema: Schema.Codec<any, any> }) => ReadonlyArray<readonly [unknown, unknown]>;
  readonly set: (state: Cell, value: unknown) => void;
  readonly remove: (state: Cell) => void;
  readonly history: () => ReadonlyArray<Past>;
  readonly since: () => number;
  /** Puts back what `write` found (`back`), or makes it again (`to`). Says why when it cannot. */
  readonly move: (write: Write, direction: "back" | "to") => "overtaken" | "unknown" | "unreadable" | undefined;
  /** Remembers the draft as it is, and gives back a function that returns to it. */
  readonly save: () => () => void;
  readonly serial: () => number;
}

export class Current extends Context.Service<Current, CurrentStep>()("@kalfa/state/Current") {}
