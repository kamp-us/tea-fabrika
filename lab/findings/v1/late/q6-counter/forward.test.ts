/** Counter for question 6: one forward, with the sender wiring of `w-sender` as it is. */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";
import { describe, expect, it } from "vitest";

import { folder } from "../../test/kit.ts";
import { host } from "../../w-sender/host.ts";
import { Program, Sender } from "../../w-sender/kalfa.ts";
import { Room, RoomLive } from "../../w-sender/Room.ts";

/** A program that forwards. It answers what it would send on, with the sender it saw. */
const Relay = Program.make("relay", {
  inputs: RpcGroup.make(
    Rpc.make("pass", {
      payload: { text: Schema.String },
      success: Schema.Struct({ saw: Schema.String, text: Schema.String }),
    }),
  ),
  reads: RpcGroup.make(),
  events: {},
  outputs: {},
});
const RelayLive = Relay.toLayer(
  Effect.succeed({
    outputs: {},
    reads: {},
    inputs: {
      pass: Effect.fnUntraced(function* ({ text }: { text: string }) {
        return { saw: (yield* Sender) ?? "nobody", text };
      }),
    },
  }) as never,
);

describe("who sent it, after one forward", () => {
  it("the relay knows ada, the room behind it does not", async () => {
    const relay = await host(folder(), Relay, RelayLive);
    const room = await host(folder(), Room, RoomLive);
    await room.door("ada").ask("join");
    // Hop 1: ada to the relay. The relay sees ada.
    const out = await relay.door("ada").ask("pass", { text: "hi" });
    expect(out.saw).toBe("ada");
    // Hop 2: the relay to the room. The room's host knows only who is on its wire: the relay.
    const link = room.door("relay");
    // The relay names ada in the body. The body is not read, so ada, a member, is refused as the relay.
    expect(await link.how("say", { text: out.text, from: out.saw, by: out.saw })).toContain(
      `"NotMember","who":"relay"`,
    );
    // Once the relay joins, the message lands, and it is the relay's. Ada is gone from the record.
    await link.ask("join");
    expect(await link.ask("say", { text: out.text })).toMatchObject({ by: "relay" });
    expect((await room.query("last", { n: 9 })).map((m: any) => m.by)).toEqual(["relay"]);
    await relay.kill();
    await room.kill();
  });
});
