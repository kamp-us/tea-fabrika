import { describe, expect, it } from "vitest";

import { folder, open, said } from "../../../test/kit.ts";
import { client } from "../../client.ts";
import { Room, RoomLive } from "../Room.ts";

const start = async (dir: string) => {
  const p = await open(dir, Room, RoomLive);
  return {
    ...p,
    /** A read with a payload, typed by the contract. */
    query: client(Room, p).query,
  };
};
describe("Room", () => {
  it("plain use: join, say, the reads `last(n)` and `search(word)`, an event, leave", async () => {
    const dir = folder();
    const p = await start(dir);
    await p.ask("join", { who: "ada" });
    expect(await p.ask("join", { who: "bo" })).toEqual(["ada", "bo"]);
    await p.ask("say", { who: "ada", text: "hello room" });
    await p.ask("say", { who: "bo", text: "hello ada" });
    await p.ask("say", { who: "ada", text: "bye" });
    expect((await p.query("last", { n: 2 })).map((m) => m.text)).toEqual(["hello ada", "bye"]);
    expect(await p.query("search", { word: "Hello" })).toEqual([1, 2]);
    expect(await p.ask("leave", { who: "bo" })).toEqual(["ada"]);
    expect(said(dir, "p").length).toBe(3);
    await p.kill();
  });

  it("a failure: only a member may say. `NotMember` is typed, declared on `say` and `unsay`, and not on `join` or `undo`", async () => {
    const p = await start(folder());
    expect(await p.how("say", { who: "ada", text: "hi" })).toContain(`"NotMember","who":"ada"`);
    await p.ask("join", { who: "ada" });
    await p.ask("say", { who: "ada", text: "hi" });
    await p.ask("leave", { who: "ada" });
    expect(await p.how("say", { who: "ada", text: "again" })).toContain(`"NotMember"`);
    expect((await p.query("last", { n: 9 })).length).toBe(1);
    const under = (input: string) =>
      [...(Room.declaration.inputs.requests.get(input) as any).middlewares].length;
    expect([under("say"), under("unsay"), under("join"), under("undo")]).toEqual([1, 1, 0, 0]);
    await p.kill();
  });

  it("a reopen keeps the room, and `unsay` takes back your own last message only", async () => {
    const dir = folder();
    let p = await start(dir);
    await p.ask("join", { who: "ada" });
    await p.ask("join", { who: "bo" });
    await p.ask("say", { who: "ada", text: "one" });
    await p.ask("say", { who: "bo", text: "two" });
    await p.kill();
    p = await start(dir);
    expect(await p.ask("unsay", { who: "ada" })).toMatchObject({ id: 1, text: "one" });
    expect((await p.query("last", { n: 9 })).map((m) => m.text)).toEqual(["two"]);
    expect(await p.query("search", { word: "one" })).toEqual([]);
    expect(await p.how("unsay", { who: "ada" })).toContain(`"NothingSaid"`);
    await p.kill();
  });

  it("WHAT THE API CANNOT SAY. The Undo button has no sender: anyone's click, a non-member's too, takes back the last message, whoever said it. And a lie in `who` passes the member check", async () => {
    const p = await start(folder());
    await p.ask("join", { who: "ada" });
    await p.ask("say", { who: "ada", text: "mine" });
    // Nothing in this click says who clicks. It could be bo, who never joined.
    const button = await p.read("nextUndo");
    expect(await p.ask("undo", { edit: button.edit })).toBe("undone");
    expect(await p.query("last", { n: 9 })).toEqual([]);
    // bo is no member, and says a thing as ada.
    expect(await p.ask("say", { who: "ada", text: "not ada" })).toMatchObject({ by: "ada" });
    await p.kill();
  });

  it("a held Undo button, after someone else spoke", async () => {
    const p = await start(folder());
    await p.ask("join", { who: "ada" });
    await p.ask("join", { who: "bo" });
    await p.ask("say", { who: "ada", text: "mine" });
    const button = await p.read("nextUndo");
    await p.ask("say", { who: "bo", text: "theirs" });
    const how = await p.ask("undo", { edit: button.edit });
    const left = (await p.query("last", { n: 9 })).map((m) => m.text);
    // Found by running it: the click is refused as `changed`, and both messages stay. The room's messages are one
    // state, so once anyone speaks, nobody's earlier message can be taken back by the Undo library.
    expect({ how, left }).toEqual({ how: "changed", left: ["mine", "theirs"] });
    await p.kill();
  });

  it("the same message id sent twice says once", async () => {
    const p = await start(folder());
    await p.ask("join", { who: "ada" });
    const first = await p.ask("say", { who: "ada", text: "hi" }, "m1");
    expect(await p.ask("say", { who: "ada", text: "hi" }, "m1")).toEqual(first);
    expect((await p.query("last", { n: 9 })).length).toBe(1);
    await p.kill();
  });
});
