/** Question 6: is the first sender still known after one program forwards a message to another? */
import { describe, expect, it } from "vitest";

import { folder, rows } from "../../test/kit.ts";
import { host } from "../../w-sender/host.ts";
import { Room, RoomLive } from "../../w-sender/Room.ts";

/** Two rooms, each its own process. The host forwards what `front` kept to `back`, through front's own door. */
const forward = async () => {
  const backDir = folder();
  const front = await host(folder(), Room, RoomLive);
  const back = await host(backDir, Room, RoomLive);
  await front.door("ada").ask("join");
  const first = await front.door("ada").ask("say", { text: "hello" }, "m1");
  // The host knows the message comes from the program `front`. That is all the transport can vouch for.
  const relay = back.door("front");
  await relay.ask("join");
  const second = await relay.ask("say", { text: first.text }, "fwd-m1");
  const kept = JSON.stringify(rows(backDir, ""));
  await front.kill();
  await back.kill();
  return { first, second, kept };
};

describe("q6: the sender after a forward", () => {
  it("as the lab is: the second program knows the forwarder, not the first sender", async () => {
    const { first, second, kept } = await forward();
    expect(first.by).toBe("ada");
    expect(second.by).toBe("front");
    expect(kept).toContain(`"from":"front"`);
    expect(kept).not.toContain("ada");
  });

  // The wanted behavior. `it.fails` passes only while this assertion fails, so it marks the gap.
  it.fails("wanted: the second program still names ada", async () => {
    const { second } = await forward();
    expect(second.by).toBe("ada");
  });
});
