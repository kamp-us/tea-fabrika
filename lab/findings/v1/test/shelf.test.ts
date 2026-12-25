/**
 * Q4. Undo, Audit and Search are three libraries that do not import each other. One page takes them. The same seven moves
 * are sent each time: two saves, a find, an archive, a find, an undo by its button, a find.
 */
import { afterEach, describe, expect, it } from "vitest";

import * as Audit from "../lib/Audit.ts";
import { type Line, type Options, Shelf, shelfLayer } from "../Shelf.ts";
import { flat, folder, open, rows, said } from "./kit.ts";

afterEach(() => void (Audit.fault.die = false));
const all: ReadonlyArray<Line> = ["undo", "audit", "search"];
const ended = (how: string) =>
  /"reason":"([^"]+)"/.exec(how)?.[1] ??
  (how.includes(`"Stopped"`) ? "STOPPED" : flat(JSON.parse(how).value));
const moves = async (dir: string, options: Options) => {
  const p = await open(dir, Shelf, shelfLayer(options));
  const s1 = ended(await p.how("save", { text: "buy milk" }, "s1"));
  const s2 = ended(await p.how("save", { text: "call the bank" }, "s2"));
  const find1 = ended(await p.how("find", { word: "milk" }, "f1"));
  const archive = ended(await p.how("archive", { id: 1 }, "a1"));
  const find2 = ended(await p.how("find", { word: "milk" }, "f2"));
  const button = (await p.tryRead("nextUndo")) as {
    _tag?: string;
    of?: string;
    edit?: string;
    reason?: string;
  };
  const undo = ended(await p.how("undo", { edit: button.edit ?? "none" }, "u1"));
  const find3 = ended(await p.how("find", { word: "milk" }, "f3"));
  const active = await p.tryRead("active");
  const trail = await p.tryRead("trail");
  const record = rows(dir, "steps/p")
    .filter(({ type }) => type !== "opened")
    .map(({ size, type }) => `${type}:${size}`)
    .join(" ");
  const events = said(dir, "p").length;
  await p.kill().catch(() => {});
  return {
    answers: [
      s1 === "STOPPED" ? s1 : "saved",
      s2 === "STOPPED" ? s2 : "saved",
      find1,
      archive.startsWith("{") ? "archived" : archive,
      find2,
      `${button._tag}${button.of === undefined ? "" : ` ${button.of}`}`,
      undo,
      find3,
    ].join(" | "),
    active: Array.isArray(active) ? active.map((note) => note.text).join(",") : "STOPPED",
    trail: Array.isArray(trail) ? trail.map((line) => line.name).join(",") : "STOPPED",
    record,
    events,
  };
};
const healthy = {
  answers: `saved | saved | [1] | archived | [] | Ready archive | "undone" | [1]`,
  active: "buy milk,call the bank",
  trail: "save,save,archive,undo",
  events: 2,
};

describe("control and order", () => {
  it("all three, in each of the six orders of their lines: the same answers, outputs and events, and a record of the same size, byte for byte", async () => {
    const orders: ReadonlyArray<ReadonlyArray<Line>> = [
      ["undo", "audit", "search"],
      ["undo", "search", "audit"],
      ["audit", "undo", "search"],
      ["audit", "search", "undo"],
      ["search", "undo", "audit"],
      ["search", "audit", "undo"],
    ];
    const seen = [];
    for (const lines of orders) seen.push(await moves(folder(), { lines }));
    for (const one of seen) expect(one).toEqual(seen[0]);
    expect(seen[0]).toMatchObject(healthy);
  }, 60000);

  it("each library alone, and each pair: every library does its own part the same, with or without the others", async () => {
    const seen: Record<string, Awaited<ReturnType<typeof moves>>> = {};
    for (const lines of [
      [],
      ["undo"],
      ["audit"],
      ["search"],
      ["undo", "audit"],
      ["undo", "search"],
      ["audit", "search"],
    ] as ReadonlyArray<ReadonlyArray<Line>>)
      seen[lines.join("+") || "none"] = await moves(folder(), { lines });
    const undone = `saved | saved | [1] | archived | [] | Ready archive | "undone" | [1]`;
    const kept = `saved | saved | [1] | archived | [] | Empty | "blocked" | []`;
    expect(
      Object.fromEntries(
        Object.entries(seen).map(([name, one]) => [name, `${one.answers} // ${one.trail}`]),
      ),
    ).toEqual({
      none: `${kept} // `,
      undo: `${undone} // `,
      audit: `${kept} // save,save,archive`,
      search: `${kept} // `,
      "undo+audit": `${undone} // save,save,archive,undo`,
      "undo+search": `${undone} // `,
      "audit+search": `${kept} // save,save,archive`,
    });
    // What each one costs in the record, in bytes over the page with none: they add up, to the byte.
    const bytes = (name: string) =>
      seen[name]!.record.split(" ").reduce((sum, row) => sum + Number(row.split(":")[1]), 0) -
      seen.none!.record.split(" ").reduce((sum, row) => sum + Number(row.split(":")[1]), 0);
    expect(bytes("undo+audit") - bytes("undo") - bytes("audit")).toBeLessThan(200); // Audit also writes a line for the undo step, 129 bytes here
    expect(bytes("audit+search")).toBe(bytes("audit") + bytes("search"));
  }, 60000);
});

describe("failure", () => {
  it("COUNTEREXAMPLE. Audit refuses when its trail is full: the author's archive is refused, and so is UNDO. One library has a veto over every step, another library's way back included", async () => {
    const dir = folder();
    expect(await moves(dir, { lines: all, auditLimit: 2 })).toMatchObject({
      answers: `saved | saved | [1] | audit: the trail is full | [1] | Ready save | audit: the trail is full | [1]`,
      trail: "save,save",
      active: "buy milk,call the bank",
    });
    // The refusals are kept as refused steps. Nothing else is lost, and a bigger trail lets the same button work.
    const p = await open(dir, Shelf, shelfLayer({ lines: all, auditLimit: 9 }));
    const button = await p.read("nextUndo");
    expect(await p.ask("undo", { edit: button.edit })).toBe("undone");
    // The message that was refused stays refused: one answer for one message id.
    expect(ended(await p.how("archive", { id: 1 }, "a1"))).toBe("audit: the trail is full");
    await p.kill();
  });

  it("COUNTEREXAMPLE. A bug in Audit's watcher: every input of the page stops the process, reads too. When the library is mended, every message that was sent runs, in order", async () => {
    const dir = folder();
    Audit.fault.die = true;
    expect(await moves(dir, { lines: all })).toMatchObject({
      answers: Array(5).fill("STOPPED").concat(["undefined", "STOPPED", "STOPPED"]).join(" | "),
      active: "STOPPED",
      record: "",
    });
    Audit.fault.die = false;
    const p = await open(dir, Shelf, shelfLayer({ lines: all }));
    await new Promise((resolve) => setTimeout(resolve, 400));
    // The undo was sent with the name "none", for no button could be read. So it is `changed`, and the archive stands.
    expect(
      ((await p.read("active")) as ReadonlyArray<{ text: string }>).map(({ text }) => text),
    ).toEqual(["call the bank"]);
    expect(
      ((await p.read("trail")) as ReadonlyArray<{ name: string }>).map(({ name }) => name),
    ).toEqual(["save", "save", "archive"]);
    await p.kill();
  });

  it("the same bug with the page's answers guarded (`recover: refuse` guards handlers, not watchers): still stopped. A watcher's death has no guard an author can write", async () => {
    // The page's handlers end well. The death is in the library's watcher, after them, where no code of the author runs.
    Audit.fault.die = true;
    const p = await open(folder(), Shelf, shelfLayer({ lines: ["audit"] }));
    expect(ended(await p.how("save", { text: "a" }))).toBe("STOPPED");
    await p.kill().catch(() => {});
  });
});

describe("one library is taken out", () => {
  const start = async () => {
    const dir = folder();
    const p = await open(dir, Shelf, shelfLayer({ lines: all }));
    await p.ask("save", { text: "buy milk" });
    const held = (await p.read("nextUndo")) as { edit: string };
    await p.kill();
    return { dir, held };
  };
  const without = (gone: Line) => all.filter((line) => line !== gone);
  const named = { undo: "edits", audit: "audit", search: "search" } as const;

  it.each(all)(
    "%s: with its line just deleted, the process does not open, and the refusal names the library and both cures",
    async (gone) => {
      const { dir } = await start();
      const error = await open(dir, Shelf, shelfLayer({ lines: without(gone) })).then(
        () => "opened",
        flat,
      );
      expect(error).toContain(`.make(\\"${named[gone]}\\") is not here, and what it kept is saved`);
      expect(error).toContain(`State.retire(\\"${named[gone]}\\")`);
    },
  );

  it.each(all)("%s: retired, the page opens and the other two go on as before", async (gone) => {
    const { dir, held } = await start();
    const p = await open(dir, Shelf, shelfLayer({ lines: without(gone), retired: [named[gone]] }));
    expect(await p.ask("find", { word: "milk" })).toEqual([1]);
    await p.ask("save", { text: "more milk" });
    expect(await p.ask("find", { word: "milk" })).toEqual([1, 2]);
    expect(((await p.read("trail")) as ReadonlyArray<unknown>).length).toBe(
      gone === "audit" ? 0 : 2,
    );
    expect(await p.ask("undo", { edit: held.edit })).toBe(gone === "undo" ? "blocked" : "changed");
    await p.kill();
  });

  it("COUNTEREXAMPLE. Search is out for one save and comes back: its index is old, and `find` misses the note with no sign. With a mark of the list kept beside the index, it reads right", async () => {
    const seen: Record<string, unknown> = {};
    for (const checked of [false, true]) {
      const { dir } = await start();
      let p = await open(dir, Shelf, shelfLayer({ lines: without("search"), retired: ["search"] }));
      await p.ask("save", { text: "more milk" });
      await p.kill();
      p = await open(dir, Shelf, shelfLayer({ lines: all, searchChecked: checked }));
      seen[checked ? "marked" : "plain"] = await p.ask("find", { word: "milk" });
      await p.kill();
    }
    expect(seen).toEqual({ plain: [1], marked: [1, 2] });
  });

  it("COUNTEREXAMPLE. Audit is out for one save and comes back: its trail has a hole and nothing marks it. A library is not told that it was away", async () => {
    const { dir } = await start();
    let p = await open(dir, Shelf, shelfLayer({ lines: without("audit"), retired: ["audit"] }));
    await p.ask("save", { text: "more milk" });
    await p.kill();
    p = await open(dir, Shelf, shelfLayer({ lines: all }));
    await p.ask("save", { text: "eggs" });
    expect(
      ((await p.read("trail")) as ReadonlyArray<{ at: number; name: string }>).map(
        ({ name }) => name,
      ),
    ).toEqual(["save", "save"]);
    expect(((await p.read("active")) as ReadonlyArray<unknown>).length).toBe(3);
    await p.kill();
  });

  it("Undo is out for one save and comes back: it knows. Its button says `Blocked, away`, since it keeps a mark of what it is over", async () => {
    const { dir, held } = await start();
    let p = await open(dir, Shelf, shelfLayer({ lines: without("undo"), retired: ["edits"] }));
    await p.ask("save", { text: "more milk" });
    await p.kill();
    p = await open(dir, Shelf, shelfLayer({ lines: all }));
    expect(await p.read("nextUndo")).toMatchObject({ _tag: "Blocked", reason: "away" });
    expect(await p.ask("undo", { edit: held.edit })).toBe("blocked");
    // The next edit starts a new history.
    await p.ask("save", { text: "eggs" });
    expect(await p.read("nextUndo")).toMatchObject({ _tag: "Ready", of: "save" });
    await p.kill();
  });

  it.each(all)("%s: back while still marked retired is refused, by name", async (gone) => {
    const { dir } = await start();
    const p = await open(dir, Shelf, shelfLayer({ lines: without(gone), retired: [named[gone]] }));
    await p.kill();
    expect(
      await open(dir, Shelf, shelfLayer({ lines: all, retired: [named[gone]] })).then(
        () => "opened",
        flat,
      ),
    ).toContain("is retired and made");
  });
});

describe("names and states that are not one's own", () => {
  it('COUNTEREXAMPLE. Two libraries made under one name are not refused: Undo and Audit both as `edits`. `State.retire("edits")` then means both', async () => {
    const dir = folder();
    expect(await moves(dir, { lines: ["undo", "audit"], names: { audit: "edits" } })).toMatchObject(
      { trail: "save,save,archive,undo" },
    );
    // The author takes Audit out and retires it by its name. Undo, still made, is caught by the same word.
    expect(
      await open(
        dir,
        Shelf,
        shelfLayer({ lines: ["undo"], names: { audit: "edits" }, retired: ["edits"] }),
      ).then(() => "opened", flat),
    ).toContain("is retired and made");
  });

  it("the same library twice under one name is refused", async () => {
    expect(
      await open(folder(), Shelf, shelfLayer({ lines: ["audit", "audit"] })).then(
        () => "opened",
        flat,
      ),
    ).toMatch(/twice|already|two/);
  });

  it("COUNTEREXAMPLE. A library that the author calls in a handler (Tally, a reversible count) and Undo's local rule: every save is `Blocked, shared` until the author names Tally's state to Undo. The libraries need not know each other, the author must, and the library has to hand out its state", async () => {
    const seen: Record<string, string> = {};
    for (const tally of ["hidden", "named"] as const) {
      const p = await open(folder(), Shelf, shelfLayer({ lines: all, tally }));
      await p.ask("save", { text: "buy milk" });
      const button = (await p.read("nextUndo")) as { _tag: string; edit?: string; reason?: string };
      const answer =
        button.edit === undefined ? "none" : await p.ask("undo", { edit: button.edit });
      seen[tally] =
        `${button._tag} ${button.reason ?? ""} ${answer}, saves counted ${await p.read("saves")}`;
      await p.kill();
    }
    expect(seen).toEqual({
      hidden: "Blocked shared none, saves counted 1",
      named: "Ready  undone, saves counted 0",
    });
  });
});
