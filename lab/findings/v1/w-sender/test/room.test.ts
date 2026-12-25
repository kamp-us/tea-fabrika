import { describe, expect, it } from "vitest";

import { folder, rows, said } from "../../test/kit.ts";
import { host } from "../host.ts";
import { Room, RoomLive } from "../Room.ts";

const start = (dir: string) => host(dir, Room, RoomLive);
describe("Room with a sender", () => {
  it("plain use, and a non-member who names a member is refused", async () => {
    const dir = folder();
    const p = await start(dir);
    const ada = p.door("ada");
    const bo = p.door("bo");
    expect(await ada.ask("join")).toEqual(["ada"]);
    expect(await ada.ask("say", { text: "hello room" })).toMatchObject({ by: "ada" });
    // bo never joined. The old forgery: a name in the payload. It is not read, and the check sees bo.
    expect(await bo.how("say", { who: "ada", by: "ada", from: "ada", text: "not ada" })).toContain(
      `"NotMember","who":"bo"`,
    );
    expect((await p.query("last", { n: 9 })).map((m: any) => m.by)).toEqual(["ada"]);
    expect(said(dir, "p").length).toBe(1);
    await p.kill();
  });

  it("a message with no sender is nobody: the member check refuses it, and join makes no member of it", async () => {
    const p = await start(folder());
    expect(await p.door(null).how("say", { text: "hi" })).toContain(`"NotMember","who":"nobody"`);
    // A message that skips the envelope is not a message of this program at all.
    expect(await p.how("say", { text: "hi" })).not.toContain(`"id"`);
    await p.kill();
  });

  it("the sender is saved: it is in the record, and a reopen answers the same id with the same sender", async () => {
    const dir = folder();
    let p = await start(dir);
    await p.door("ada").ask("join");
    const first = await p.door("ada").ask("say", { text: "hi" }, "m1");
    expect(JSON.stringify(rows(dir, ""))).toContain(`"from":"ada"`);
    await p.kill();
    p = await start(dir);
    expect(await p.door("ada").ask("say", { text: "hi" }, "m1")).toEqual(first);
    expect((await p.query("last", { n: 9 })).length).toBe(1);
    // The same id from another sender is another content. It is not answered as ada's.
    const other = await p.door("bo").how("say", { text: "hi" }, "m1");
    expect(other).not.toContain(`"by":"bo"`);
    expect((await p.query("last", { n: 9 })).length).toBe(1);
    await p.kill();
  });

  it("Undo of your own: a held button works only for its maker, and Undo is under the member check", async () => {
    const p = await start(folder());
    const ada = p.door("ada");
    const bo = p.door("bo");
    await ada.ask("join");
    await ada.ask("say", { text: "mine" });
    const button = await p.read("nextUndo");
    // bo is no member: refused by the member check, with no line in the Undo library.
    expect(await bo.how("undo", { edit: button.edit })).toContain(`"NotMember","who":"bo"`);
    await bo.ask("join");
    // bo is a member now, and still not the maker.
    expect(await bo.ask("undo", { edit: button.edit })).toBe("blocked");
    expect((await p.query("last", { n: 9 })).length).toBe(1);
    expect(await ada.ask("undo", { edit: button.edit })).toBe("undone");
    expect(await p.query("last", { n: 9 })).toEqual([]);
    await p.kill();
  });

  it("the counterexample: after bo speaks, ada cannot take back her own, and bo can take back only his", async () => {
    const dir = folder();
    let p = await start(dir);
    await p.door("ada").ask("join");
    await p.door("bo").ask("join");
    await p.door("ada").ask("say", { text: "one" });
    await p.door("bo").ask("say", { text: "two" });
    await p.kill();
    p = await start(dir);
    const button = await p.read("nextUndo");
    expect(await p.door("ada").ask("undo", { edit: button.edit })).toBe("blocked");
    expect(await p.door("bo").ask("undo", { edit: button.edit })).toBe("undone");
    const next = await p.read("nextUndo");
    expect(await p.door("bo").ask("undo", { edit: next.edit })).toBe("blocked");
    expect(await p.door("ada").ask("undo", { edit: next.edit })).toBe("undone");
    expect(await p.query("last", { n: 9 })).toEqual([]);
    await p.kill();
  });
});
