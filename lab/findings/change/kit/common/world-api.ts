/** How a script talks to the running programs. The same for every model. */
import { Context, Effect, Exit, Layer, Scope } from "effect";

/** One event that a process said. */
export interface Event {
  readonly event: string;
  readonly data: any;
}

/** One running copy of two connected processes, `notes` and `brief`, over one folder of saved data. */
export interface World {
  /** Sends one input and waits for its step. Gives the events that step said. Rejects when the step fails. */
  send(
    process: "notes" | "brief",
    input: string,
    payload: unknown,
    id?: string,
  ): Promise<ReadonlyArray<Event>>;
  /** Every event `process` has said since this copy was opened. */
  said(process: "notes" | "brief"): ReadonlyArray<Event>;
  /** Waits for messages between processes to arrive. */
  settle(): Promise<void>;
  /** Stops everything. Open the same folder again to restart. */
  close(): Promise<void>;
}

export type Send = (
  process: "notes" | "brief",
  input: string,
  payload: any,
  id: string,
) => Effect.Effect<ReadonlyArray<Event>, unknown>;

/** `setup` gives the way to send, and `heard`: every event said so far, by process. */
export const run = async <R>(
  layer: Layer.Layer<R, any, never>,
  setup: Effect.Effect<
    {
      readonly send: Send;
      readonly heard: Record<"notes" | "brief", () => ReadonlyArray<Event>>;
      readonly settle: Effect.Effect<void, any, never>;
    },
    any,
    R | Scope.Scope
  >,
): Promise<World> => {
  const scope = Effect.runSync(Scope.make());
  const close = () => Effect.runPromise(Scope.close(scope, Exit.void)).then(() => undefined);
  try {
    const context = await Effect.runPromise(Layer.buildWithScope(layer, scope));
    const world = await Effect.runPromise(
      setup.pipe(
        Effect.provideContext(
          Context.add(context, Scope.Scope, scope) as Context.Context<R | Scope.Scope>,
        ),
      ),
    );
    return {
      send: (process, input, payload, id = crypto.randomUUID()) =>
        Effect.runPromise(world.send(process, input, payload, id)),
      said: (process) => world.heard[process](),
      settle: () => Effect.runPromise(world.settle),
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
};
