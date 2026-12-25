/** One real forward: a person, Front, Desk. Two processes, two hosts, two folders. */
import { Effect, Layer } from "effect";
import { describe, expect, it } from "vitest";

import { folder, rows, until } from "../../test/kit.ts";
import { type Design, type Host, host, wire } from "./host.ts";
import * as Peer from "./Peer.ts";
import { Desk, DeskLive, Front, frontLayer } from "./programs.ts";

type How = Parameters<typeof wire>[2] & { readonly lie?: Parameters<typeof frontLayer>[0] };
const desk = (dir: string) => host(dir, Desk, DeskLive, "desk");
const front = (dir: string, to: () => Host, how: How) =>
  host(
    dir,
    Front,
    frontLayer(how.lie).pipe(Layer.provide(wire("front", { desk: to }, how))) as never,
    "front",
  );
const pair = async (how: How) => {
  const dirs = { front: folder(), desk: folder() };
  const d = await desk(dirs.desk);
  const f = await front(dirs.front, () => d, how);
  return { dirs, d, f };
};
const filed = async (d: Host, n = 1) => {
  await until(async () => (await d.read("filed")).length >= n);
  return (await d.read("filed")) as ReadonlyArray<any>;
};
const each: ReadonlyArray<Design> = ["one", "list"];

describe("control: the forward works", () => {
  it.each(each)(
    "ada's text reaches Desk once, and the answer comes back to Front (%s)",
    async (design) => {
      const { d, f } = await pair({ design });
      await f.door("ada").ask("pass", { text: "hi" });
      expect((await filed(d)).map((row) => row.text)).toEqual(["hi"]);
      await until(async () => (await f.read("answers")).length === 1);
      await f.kill();
      await d.kill();
    },
  );
});

describe("what Desk knows about the person, by design", () => {
  it("one name: Desk sees front, and ada is nowhere in Desk's record but the payload", async () => {
    const { d, f, dirs } = await pair({ design: "one" });
    await f.door("ada").ask("pass", { text: "hi" });
    expect(await filed(d)).toEqual([{ text: "hi", one: "front", list: ["front"], claimed: "ada" }]);
    expect(JSON.stringify(rows(dirs.desk, ""))).toContain(`"from":["front"]`);
    await f.kill();
    await d.kill();
  });

  it("a list: Desk sees ada then front, and the list is in both records", async () => {
    const { d, f, dirs } = await pair({ design: "list" });
    await f.door("ada").ask("pass", { text: "hi" });
    expect(await filed(d)).toEqual([
      { text: "hi", one: "front", list: ["ada", "front"], claimed: "ada" },
    ]);
    expect(JSON.stringify(rows(dirs.desk, ""))).toContain(`"from":["ada","front"]`);
    // Front's record holds the list of the ask too: it is the saved request of the command.
    expect(JSON.stringify(rows(dirs.front, ""))).toContain(
      `"from":["ada"],"body":{"text":"hi","by":"ada"}`,
    );
    await f.kill();
    await d.kill();
  });
});

describe("can a forwarder lie?", () => {
  it("in the payload: yes, with one line of the author's code, under both designs", async () => {
    for (const design of each) {
      const { d, f } = await pair({ design, lie: { payload: "root" } });
      await f.door("eve").ask("pass", { text: "hi" });
      expect((await filed(d))[0].claimed).toBe("root");
      await f.kill();
      await d.kill();
    }
  });

  it("in the list, by the author's code: no. Another value for `Senders` around the ask sends nothing new", async () => {
    const { d, f } = await pair({ design: "list", lie: { senders: "root" } });
    await f.door("eve").ask("pass", { text: "hi" });
    expect((await filed(d))[0].list).toEqual(["eve", "front"]);
    await f.kill();
    await d.kill();
  });

  it("in the list, by the forwarder's host: yes for every name before its own, never for its own", async () => {
    const { d, f } = await pair({ design: "list", forge: ["root"] });
    await f.door("eve").ask("pass", { text: "hi" });
    // Desk's host wrote "front" itself. The names before it are Front's host's word.
    expect((await filed(d))[0].list).toEqual(["root", "front"]);
    await f.kill();
    await d.kill();
  });

  it("the smallest lie in the list by code: a page that imports the wiring's own `Chain`", async () => {
    // Nothing but the module line stops an author from this. It is one import and one call.
    const { d, f } = await pair({ design: "list", lie: { chain: "root" } });
    await f.door("eve").ask("pass", { text: "hi" });
    expect((await filed(d))[0].list).toEqual(["root", "front"]);
    await f.kill();
    await d.kill();
  });

  it("one name: nobody can lie about front, and nobody can say ada", async () => {
    const { d, f } = await pair({ design: "one", forge: ["root"], lie: { senders: "root" } });
    await f.door("ada").ask("pass", { text: "hi" });
    expect((await filed(d))[0].list).toEqual(["front"]);
    await f.kill();
    await d.kill();
  });
});

describe("reopen and resend", () => {
  it.each(each)(
    "Front killed between ask and answer: Desk files once, same senders (%s)",
    async (design) => {
      const dirs = { front: folder(), desk: folder() };
      const d = await desk(dirs.desk);
      const first = await front(dirs.front, () => d, { design, hold: true });
      await first.door("ada").ask("pass", { text: "hi" });
      const before = await filed(d);
      await first.kill();
      const again = await front(dirs.front, () => d, { design });
      await until(async () => (await again.read("answers")).length === 1);
      expect(await d.read("filed")).toEqual(before);
      expect(await again.read("answers")).toEqual(before);
      await again.kill();
      await d.kill();
    },
  );

  it("Desk reopened: the filed row and the saved list are the same, and the same id is answered the same", async () => {
    const dirs = { front: folder(), desk: folder() };
    let d = await desk(dirs.desk);
    const first = await d.door("front", ["ada"]).ask("file", { text: "hi", by: "ada" }, "m1");
    await d.kill();
    d = await desk(dirs.desk);
    expect(await d.read("filed")).toEqual([first]);
    expect(await d.door("front", ["ada"]).ask("file", { text: "hi", by: "ada" }, "m1")).toEqual(
      first,
    );
    expect((await d.read("filed")).length).toBe(1);
    await d.kill();
  });

  it("the same id with another list is not answered as the first, and files nothing", async () => {
    const d = await desk(folder());
    await d.door("front", ["ada"]).ask("file", { text: "hi", by: "ada" }, "m1");
    const other = await d.door("front", ["bo"]).how("file", { text: "hi", by: "ada" }, "m1");
    expect(other).not.toContain(`"list"`);
    expect((await d.read("filed")).length).toBe(1);
    await d.kill();
  });

  it("the same person sends the same id to Front twice: one ask, one row at Desk", async () => {
    const { d, f } = await pair({ design: "list" });
    await f.door("ada").ask("pass", { text: "hi" }, "m1");
    await f.door("ada").ask("pass", { text: "hi" }, "m1");
    await filed(d);
    await until(async () => (await f.read("answers")).length === 1);
    expect((await d.read("filed")).length).toBe(1);
    await f.kill();
    await d.kill();
  });

  it("smallest break of the list: the forwarder's host changes its mind across a reopen", async () => {
    // The ask is saved with ["ada"]. A new host of Front that forges sends ["root"] under the same id.
    const dirs = { front: folder(), desk: folder() };
    const d = await desk(dirs.desk);
    const first = await front(dirs.front, () => d, { design: "list", hold: true });
    await first.door("ada").ask("pass", { text: "hi" });
    const before = await filed(d);
    await first.kill();
    const again = await front(dirs.front, () => d, { design: "list", forge: ["root"] });
    await new Promise((r) => setTimeout(r, 300));
    // Desk keeps the first list. It refuses the second as another content, so Front never gets its answer.
    expect(await d.read("filed")).toEqual(before);
    expect(await again.read("answers")).toEqual([]);
    await again.kill();
    await d.kill();
  });
});

describe("what the code cannot say yet", () => {
  it.fails("the step that takes the answer still knows the person the ask was for", async () => {
    const { d, f } = await pair({ design: "list" });
    await f.door("ada").ask("pass", { text: "hi" });
    await until(async () => (await f.read("answeredFor")).length === 1);
    // It reads []: an answer's step has no sender, so a second forward from there would lose ada.
    expect(await f.read("answeredFor")).toEqual([["ada"]]);
    await f.kill();
    await d.kill();
  });

  it.fails("Desk's host checks the handed names: a forged list is refused", async () => {
    const { d, f } = await pair({ design: "list", forge: ["root"] });
    await f.door("eve").ask("pass", { text: "hi" });
    await new Promise((r) => setTimeout(r, 200));
    expect(await d.read("filed")).toEqual([]);
    await f.kill();
    await d.kill();
  });
});
void Peer;
