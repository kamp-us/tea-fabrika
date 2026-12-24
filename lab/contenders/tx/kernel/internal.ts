import { Context, type Schema, type TxRef } from "effect";

/** One resolved cell of one process: the declaration and the live `TxRef`. */
export interface Hot {
  readonly name: string;
  readonly schema: Schema.Top;
  readonly initial: unknown;
  readonly ref: TxRef.TxRef<any>;
  readonly encode: (value: unknown) => Schema.Json;
  readonly decode: (json: unknown) => unknown;
}

/** The memory of one process. */
export interface Registry {
  readonly id: string;
  /** Stored values, by name, of cells that no code has asked for yet in this life. */
  readonly cold: TxRef.TxRef<ReadonlyMap<string, Schema.Json>>;
  readonly hot: Map<string, Hot>;
  readonly byRef: Map<TxRef.TxRef<any>, Hot>;
  /** Every event this process ever said, encoded. Its index is the event's number. */
  readonly outbox: TxRef.TxRef<ReadonlyArray<Schema.Json>>;
}

/** The process a step runs in. `transact` provides it, so code that needs it only runs inside a step. */
export class Current extends Context.Service<Current, Registry>()("kalfa/Process/Current") {}
