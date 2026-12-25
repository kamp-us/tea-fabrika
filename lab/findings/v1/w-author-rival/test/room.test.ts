import { describe, expect, it } from "vitest";

import { room } from "../room.ts";
import { ended, folder, said, start } from "./kit.ts";

describe("room on the rival", () => {
  it("plain use: join, say, leave, last(n), search, events", async () => {
    const dir = folder();
    const p = await start(dir, room);
    expect(await p.ask("join", { who: "ada" })).toBe(1);
    expect(await p.ask("join", { who: "bo" })).toBe(2);
    expect(await p.ask("join", { who: "bo" })).toBe(2);
    await p.ask("say", { who: "ada", text: "hello room" });
    await p.ask("say", { who: "bo", text: "Hello ada" });
    await p.ask("say", { who: "ada", text: "bye" });
    expect((await p.out("last", 2)).map((message: any) => message.text)).toEqual([
      "Hello ada",
      "bye",
    ]);
    expect(await p.out("last", 0)).toEqual([]);
    expect(await p.out("find", "hello")).toEqual([1, 2]);
    expect(await p.ask("leave", { who: "bo" })).toBe(1);
    expect(await p.out("members")).toEqual(["ada"]);
    expect(said(dir, "p")).toEqual([
      { joined: { who: "ada" } },
      { joined: { who: "bo" } },
      { said: { id: 1, by: "ada" } },
      { said: { id: 2, by: "bo" } },
      { said: { id: 3, by: "ada" } },
      { left: { who: "bo" } },
    ]);
    await p.kill();
  });

  it("failures: only a member may say or leave, and an empty message is refused, each typed", async () => {
    const p = await start(folder(), room);
    await p.ask("join", { who: "ada" });
    expect(ended(await p.how("say", { who: "eve", text: "hi" }))).toBe("NotMember");
    expect(ended(await p.how("leave", { who: "eve" }))).toBe("NotMember");
    expect(ended(await p.how("say", { who: "ada", text: " " }))).toBe("Empty");
    await p.ask("leave", { who: "ada" });
    expect(ended(await p.how("say", { who: "ada", text: "still here?" }))).toBe("NotMember");
    expect(await p.out("last", 5)).toEqual([]);
    await p.kill();
  });

  it("a reopen, and the same message id sent twice: one message", async () => {
    const dir = folder();
    let p = await start(dir, room);
    await p.ask("join", { who: "ada" });
    expect(await p.ask("say", { who: "ada", text: "once" }, "m1")).toMatchObject({ id: 1 });
    await p.kill();
    p = await start(dir, room);
    expect(await p.ask("say", { who: "ada", text: "once" }, "m1")).toMatchObject({ id: 1 });
    expect(await p.out("last", 9)).toHaveLength(1);
    expect(await p.out("find", "once")).toEqual([1]);
    expect(await p.out("members")).toEqual(["ada"]);
    await p.kill();
  });

  it("Undo of your own last message only, by a held button: another member's click is refused with a typed failure, and so is their redo", async () => {
    const p = await start(folder(), room);
    await p.ask("join", { who: "ada" });
    await p.ask("join", { who: "bo" });
    await p.ask("say", { who: "ada", text: "oops" });
    const button = await p.out("nextUndo");
    expect(button).toMatchObject({ _tag: "Ready", of: "say" });
    expect(ended(await p.how("undo", { edit: button.edit, who: "bo" }))).toBe("NotYours");
    expect(await p.out("last", 1)).toHaveLength(1);
    expect(await p.ask("undo", { edit: button.edit, who: "ada" })).toBe("undone");
    expect(await p.out("last", 1)).toEqual([]);
    expect(await p.out("find", "oops")).toEqual([]);
    const again = await p.out("nextRedo");
    expect(ended(await p.how("redo", { edit: again.edit, who: "bo" }))).toBe("NotYours");
    expect(await p.ask("redo", { edit: again.edit, who: "ada" })).toBe("redone");
    expect(await p.out("find", "oops")).toEqual([1]);
    await p.kill();
  });

  it("STUMBLE. `who` is what the payload says: the room cannot tell a sender, so anyone who names ada may take back ada's message", async () => {
    const p = await start(folder(), room);
    await p.ask("join", { who: "ada" });
    await p.ask("say", { who: "ada", text: "mine" });
    const button = await p.out("nextUndo");
    // Sent by somebody else, who typed "ada".
    expect(await p.ask("undo", { edit: button.edit, who: "ada" })).toBe("undone");
    await p.kill();
  });

  it("STUMBLE. Undo is one line for the room, not one for each member: after bo speaks, ada's button is `changed`, and ada cannot take back her last message", async () => {
    const p = await start(folder(), room);
    await p.ask("join", { who: "ada" });
    await p.ask("join", { who: "bo" });
    await p.ask("say", { who: "ada", text: "oops" });
    const button = await p.out("nextUndo");
    await p.ask("say", { who: "bo", text: "hi" });
    expect(await p.ask("undo", { edit: button.edit, who: "ada" })).toBe("changed");
    expect(ended(await p.how("undo", { edit: (await p.out("nextUndo")).edit, who: "ada" }))).toBe(
      "NotYours",
    );
    expect(await p.out("last", 9)).toHaveLength(2);
    await p.kill();
  });
});
