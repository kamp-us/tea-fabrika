/** Atlas keeps an accepted input as a line of its own. What does code that has no such input do with it? */
import { Effect, Fiber, Schema } from "effect";
import { expect, it } from "vitest";

import { Journal, Process, Program, State } from "../../atlas/synthesis/kalfa/index.ts";

const heard = State.make("heard", { schema: Schema.Array(Schema.Int), defaultValue: () => [] });
const program = (name: string, first: Effect.Effect<void> = Effect.void) =>
  Program.make("listener", {
    states: [heard],
    inputs: {
      [name]: Program.input(
        { payload: { n: Schema.Int }, says: [] },
        function* ({ n }: { n: number }) {
          yield* first;
          yield* State.update(heard, (all) => [...all, n]);
        },
      ),
    },
  } as any) as Program.Program<any>;
const open = (code: Program.Program<any>, store: Journal.MemoryStore) =>
  Process.make(code, { id: "l" }).pipe(
    Effect.provideService(Journal.Journal, Journal.makeMemory(store)),
  ) as Effect.Effect<any, any, any>;

it("an accepted input that the new code does not have waits, also past other messages, and the old code takes it", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const store: Journal.MemoryStore = new Map();
        const old = yield* open(program("hear", Effect.never), store);
        const fiber = yield* Effect.forkChild(old.send.hear({ n: 1 }, { id: "1" }));
        yield* Effect.sleep(20);
        yield* Fiber.interrupt(fiber);
        const next = yield* open(program("listen"), store);
        yield* next.send.listen({ n: 2 }, { id: "2" });
        expect(yield* next.query(State.get(heard))).toEqual([2]);
        const back = yield* open(program("hear"), store);
        yield* back.send.hear({ n: 3 }, { id: "3" });
        expect(yield* back.query(State.get(heard))).toEqual([2, 1, 3]);
      }),
    ) as Effect.Effect<void>,
  ));
