import { Context, type Latch, type Schema } from "effect";

/** A stored value, and its decoded form once some code has read it. `json: undefined` means nothing is stored. */
export interface Slot {
  readonly json: Schema.Json | undefined;
  readonly schema?: Schema.Top;
  readonly value?: unknown;
}

/** The memory of one process: only what is stored, never a draft. */
export interface Memory {
  readonly id: string;
  readonly slots: Map<string, Slot>;
  readonly schemas: Map<string, Schema.Top>;
  readonly events: Array<Schema.Json>;
  /** Opened, and replaced, each time events are added. */
  heard: Latch.Latch;
}

/** One step: a draft over the memory. It is closed when the body ends, and a closed step refuses every use. */
export interface Step {
  readonly memory: Memory;
  draft: Map<string, Slot>;
  said: ReadonlyArray<Schema.Json>;
  open: boolean;
}

export class Current extends Context.Service<Current, Step>()("lab/buffer/Process/Current") {}
