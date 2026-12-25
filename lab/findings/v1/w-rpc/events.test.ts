/**
 * Experiment 5. A program's events as an upstream Rpc stream. The Rpc is declared with `stream: true`, and the adapter
 * under the client feeds `process.events` to it as `Chunk` messages.
 */
import { Effect, Schema, Stream } from "effect";
import { Rpc, RpcClient, RpcGroup } from "effect/rpc";
import { describe, expect, it } from "vitest";

import { Notes, notesLayer } from "../candidate2/pages.ts";
import { folder, open } from "../test/kit.ts";

const Saved = Schema.Struct({ _tag: Schema.tag("saved"), id: Schema.Int });
const feed = RpcGroup.make(Rpc.make("events", { success: Saved, stream: true }));
let interrupts = 0;
const client = (events: Stream.Stream<any, any>) =>
  Effect.gen(function* () {
    const made: Effect.Success<
      ReturnType<typeof RpcClient.makeNoSerialization<RpcGroup.Rpcs<typeof feed>, never>>
    > = yield* RpcClient.makeNoSerialization(feed, {
      supportsAck: false,
      onFromClient: ({ message }) => {
        if (message._tag === "Interrupt") interrupts++;
        if (message._tag !== "Request") return Effect.void;
        return events.pipe(
          Stream.runForEachArray((values) =>
            made.write({
              _tag: "Chunk",
              clientId: 0,
              requestId: message.id,
              values: values as never,
            }),
          ),
          Effect.exit,
          Effect.flatMap((exit) =>
            made.write({ _tag: "Exit", clientId: 0, requestId: message.id, exit: exit as never }),
          ),
        );
      },
    });
    return made.client;
  });

describe("events as an upstream Rpc stream", () => {
  it("fits: the caller gets a typed `Stream` of every event from the first, old and new, and after a reopen the same ones again", async () => {
    const dir = folder();
    let p = await open(dir, Notes, notesLayer());
    await p.ask("save", { text: "one" });
    const firstTwo = (q: typeof p) =>
      q.run(
        Effect.scoped(
          Effect.flatMap(client(q.p.events), (c) =>
            c.events(undefined).pipe(Stream.take(2), Stream.runCollect),
          ),
        ),
      );
    // The second event is said while the stream is open.
    const waiting = firstTwo(p);
    await p.ask("save", { text: "two" });
    const seen = await waiting;
    const id: number = seen[0]!.id; // typed by upstream
    expect([id, seen[1]!.id]).toEqual([1, 2]);
    // Taking 2 ends the caller's stream, and upstream tells the adapter with an `Interrupt`.
    expect(interrupts).toBeGreaterThan(0);
    await p.kill();
    p = await open(dir, Notes, notesLayer());
    expect(Array.from(await firstTwo(p))).toEqual(Array.from(seen));
  });
});
