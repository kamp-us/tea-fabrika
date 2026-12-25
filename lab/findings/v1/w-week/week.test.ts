/**
 * One bad week in the life of a notebook, under one fixed client: typed inputs sent by message id, and reads of
 * outputs. Run: `npx vitest run findings/v1/w-week/` from `lab/`. The trace of each run is in `results/`.
 */
import { mkdirSync, writeFileSync } from "node:fs";

import { Effect, Layer, Scope } from "effect";
import { describe, expect, it } from "vitest";

import { Connection } from "../../../candidates/joined/kalfa/index.ts";
import { Watch, WatchLayer, Worktree } from "../../../candidates/joined/programs/Watch.ts";
import { one } from "../../../candidates/joined/test/support.ts";
import { Notes, notesLayer } from "../candidate2/pages.ts";
import { flat, folder, open, rows, said, until } from "../test/kit.ts";
import { Brief, BriefLayer, layoutB, Notebook } from "./programs.ts";

export type Way = "control" | "inplace" | "copy" | "copy-fixed";
type Late = "U" | "R" | "S";
export const ORDERS: ReadonlyArray<ReadonlyArray<Late>> = [
  ["U", "R", "S"],
  ["U", "S", "R"],
  ["R", "U", "S"],
  ["R", "S", "U"],
  ["S", "U", "R"],
  ["S", "R", "U"],
];
const NAMES = {
  U: "the old Undo click",
  R: "the retry of the lost archive",
  S: "the late scan answer",
};
const results = new URL("./results/", import.meta.url);
mkdirSync(results, { recursive: true });

type Book = Awaited<ReturnType<typeof open>>;
const texts = async (p: Book) =>
  ((await p.read("active")) as ReadonlyArray<{ id: number; text: string }>)
    .map(({ id, text }) => `${id}:${text}`)
    .join(", ");

export const week = async (way: Way, order: ReadonlyArray<Late>) => {
  const trace: Array<string> = [`way ${way}, order ${order.join(" ")}`];
  const wrong: Array<string> = [];
  const gaps: Array<string> = [];
  let n = 0;
  const move = (what: string, expected: string, came: string) => {
    const ok = came.includes(expected);
    trace.push(
      `${String(++n).padStart(2)} ${ok ? "ok   " : "WRONG"} ${what}\n         expected: ${expected}\n         came:     ${came}`,
    );
    if (!ok) wrong.push(`move ${n}, ${what}: expected ${expected}, came ${came}`);
  };
  const note = (text: string) => trace.push(`   note  ${text}`);

  // Two notebooks, each in its own store, both with the process id `p`.
  const [dirA, dirB] = [folder(), folder()];
  const host: { a?: Book } = {};
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let scans = 0;
  const worktree = Layer.succeed(Worktree, {
    changes: () =>
      Effect.promise(async () => {
        scans++;
        await held;
        return [
          { path: "a.ts", change: "c1" },
          { path: "b.ts", change: "c1" },
        ];
      }),
  });
  const notebook = Layer.succeed(Notebook, {
    active: Effect.promise(() => host.a!.read("active") as Promise<any>),
  });
  let tree: Awaited<ReturnType<typeof one>> | undefined;
  let today: Awaited<ReturnType<typeof one>> | undefined;
  const connect = (name: string, from: any, event: string, to: any, input: string) =>
    from.run(
      Effect.provideService(
        Connection.make(name, { from: from.p, event, to: to.p, input, since: "now" } as never),
        Scope.Scope,
        from.scope,
      ) as never,
    );
  const wire = async (a: Book, saves: string) => {
    tree = (await one(dirA, Watch, WatchLayer.pipe(Layer.provide(worktree)) as never, {
      id: "tree",
      args: { folder: "project" },
    })) as never;
    today = (await one(dirA, Brief, BriefLayer.pipe(Layer.provide(notebook)) as never, {
      id: "today",
    })) as never;
    await connect(saves, a, "saved", today, "saved");
    await connect("scans", tree, "scanned", today, "scanned");
  };
  const told = (tag: string) =>
    said(dirA, "today")
      .filter((event) => tag in event)
      .map((event) => event[tag]);

  let a = await open(dirA, Notes, notesLayer(), "p");
  let b = await open(dirB, Notes, notesLayer(), "p");
  host.a = a;

  move(
    "A: client 1 saves milk",
    `"id":1`,
    await a.how("save", { text: "milk a.ts" }, "c1-save-milk"),
  );
  gaps.push("pin: candidate 2's Notes has no `pin` input, so the week saves and does not pin");
  const button = (await a.read("nextUndo")) as { edit: string };
  note(`client 1 keeps the Undo button ${flat(button)}`);
  move(
    "B: saves bread, also local id 1",
    `"id":1`,
    await b.how("save", { text: "bread a.ts" }, "c1-save-milk"),
  );
  move(
    "A: client 1 saves eggs",
    `"id":2`,
    await a.how("save", { text: "eggs b.ts" }, "c1-save-eggs"),
  );

  await wire(a, "saves");
  note("Brief is connected late, from now on, and Watch is started");
  move("A: client 1 saves tea", `"id":3`, await a.how("save", { text: "tea" }, "c1-save-tea"));
  await until(() => told("heard").length >= 1, 4000);
  move("Brief heard only what came after it was connected", `[{"id":3}]`, flat(told("heard")));

  await tree!.tell("scan", {}, "c1-scan");
  await until(() => scans >= 1, 4000);
  note("Watch was asked to scan two files. The outside answer is held back");

  // The other client archives milk. The notebook answers, and the client never sees the reply.
  const lost = await a.how("archive", { id: 1 }, "c2-archive-milk");
  move(
    "A: client 2 archives milk (the reply is lost on its way)",
    `"text":"milk a.ts","archived":true`,
    lost,
  );
  move("A shows", "2:eggs b.ts, 3:tea", await texts(a));

  // The layout change, then everything is stopped and opened again.
  const shown = (await a.read("active")) as ReadonlyArray<{ id: number; text: string }>;
  for (const each of [a, b, tree!, today!]) await each.kill();
  const sent = rows(dirA, "inbox/p").filter((row) => row.type === "input");
  const next = way === "control" ? notesLayer() : layoutB();
  const copied = way === "copy" || way === "copy-fixed";
  a = await open(dirA, Notes, next, copied ? "p-next" : "p");
  host.a = a;
  if (way === "copy") {
    for (const each of shown) await a.ask("save", { text: each.text }, `moved-${each.id}`);
    note(`a new record was filled from what the old one showed: ${flat(shown)}`);
  }
  if (way === "copy-fixed") {
    // THE ONE CHANGE: the new record is filled with the old one's inputs, in order, under their own message ids.
    for (const row of sent) await a.how(row.body.input, row.body.payload, row.id.slice(3));
    note(
      `a new record was filled with the old one's ${sent.length} inputs, under their own message ids`,
    );
  }
  b = await open(dirB, Notes, notesLayer(), "p");
  await wire(a, copied ? "saves-next" : "saves");
  note(`layout: ${way}. Everything was stopped and opened again`);
  const expected = way === "copy" ? "1:eggs b.ts, 2:tea" : "2:eggs b.ts, 3:tea";
  const eggs = way === "copy" ? 1 : 2;
  move("A shows after the reopen", expected, await texts(a));

  for (const late of order) {
    if (late === "U")
      move(
        `A: ${NAMES.U} (it named the save of milk, which the archive wrote over)`,
        `"value":"changed"`,
        await a.how("undo", { edit: button.edit }, "c1-undo"),
      );
    if (late === "R") {
      const again = await a.how("archive", { id: 1 }, "c2-archive-milk");
      move(`A: ${NAMES.R}, same message id`, `"text":"milk a.ts","archived":true`, again);
      if (again === lost)
        gaps.push(
          "a replayed answer is the same bytes as the first answer: the caller cannot tell a replay from a new answer",
        );
    }
    if (late === "S") {
      release();
      await until(() => told("matched").length >= 2, 3000);
      await new Promise((resolve) => setTimeout(resolve, 150));
      move(
        `Brief: ${NAMES.S}, matched against a new read of A`,
        flat([
          { path: "a.ts", notes: [] },
          { path: "b.ts", notes: [eggs] },
        ]),
        flat(told("matched")),
      );
    }
    move(`A shows after ${NAMES[late]}`, expected, await texts(a));
    move(`B shows after ${NAMES[late]}`, "1:bread a.ts", await texts(b));
  }
  const announced = said(dirA, copied ? "p-next" : "p")
    .filter((event) => "saved" in event)
    .map((event) => event.saved.id);
  move("A announced each save once", way === "copy" ? "[1,2]" : "[1,2,3]", flat(announced));
  move("Brief heard no save twice", `[{"id":3}]`, flat(told("heard")));
  for (const each of [a, b, tree!, today!]) await each.kill();

  trace.push(
    wrong.length === 0 ? "THE WEEK WENT RIGHT" : `THE FIRST WRONG ANSWER: ${wrong[0]}`,
    ...gaps.map((gap) => `   gap   ${gap}`),
  );
  const text = trace.join("\n");
  writeFileSync(new URL(`${way}-${order.join("")}.txt`, results), `${text}\n`);
  console.log(`\n${text}\n`);
  return { wrong, gaps };
};

describe.each(["control", "inplace", "copy-fixed"] as const)("the week, %s", (way) => {
  it.each(ORDERS.map((order) => order.join("")))("order %s goes right", async (order) => {
    const { wrong } = await week(way, [...order] as Array<Late>);
    expect(wrong).toEqual([]);
  });
});
describe("the week, copy: a new record filled from what the old one shows", () => {
  it.each(ORDERS.map((order) => order.join("")))(
    "order %s: the retry of the lost archive archives eggs",
    async (order) => {
      const { wrong } = await week("copy", [...order] as Array<Late>);
      expect(wrong[0]).toContain("the retry of the lost archive");
      expect(wrong[0]).toContain(`"text":"eggs b.ts","archived":true`);
    },
  );
});
describe("the smallest trace", () => {
  it("two saves, one archive whose reply is lost, a copy, the retry: 5 messages, and the wrong note is archived", async () => {
    const dir = folder();
    let p = await open(dir, Notes, notesLayer(), "p");
    await p.ask("save", { text: "milk" }, "m1");
    await p.ask("save", { text: "eggs" }, "m2");
    await p.ask("archive", { id: 1 }, "m3");
    const shown = (await p.read("active")) as ReadonlyArray<{ id: number; text: string }>;
    await p.kill();
    p = await open(dir, Notes, notesLayer(), "p-next");
    for (const each of shown) await p.ask("save", { text: each.text }, `moved-${each.id}`);
    expect(await texts(p)).toBe("1:eggs");
    expect(await p.ask("archive", { id: 1 }, "m3")).toEqual({
      id: 1,
      text: "eggs",
      archived: true,
    });
    expect(await texts(p)).toBe("");
    await p.kill();
  });
});

describe("a button that is still good at the layout change", () => {
  it.each(["control", "inplace", "copy-fixed"] as const)("%s", async (way) => {
    const dir = folder();
    let p = await open(dir, Notes, notesLayer(), "p");
    await p.ask("save", { text: "milk" }, "m1");
    await p.ask("save", { text: "eggs" }, "m2");
    const button = (await p.read("nextUndo")) as { edit: string };
    const sent = rows(dir, "inbox/p").filter((row) => row.type === "input");
    await p.kill();
    p = await open(
      dir,
      Notes,
      way === "control" ? notesLayer() : layoutB(),
      way === "copy-fixed" ? "p-next" : "p",
    );
    if (way === "copy-fixed")
      for (const row of sent) await p.how(row.body.input, row.body.payload, row.id.slice(3));
    const offered = flat(await p.read("nextUndo"));
    const came = await p.ask("undo", { edit: button.edit }, "m3");
    const line = `${way}: held ${flat(button)} | offered after ${offered} | click ${came} | shows ${await texts(p)}`;
    writeFileSync(new URL(`button-${way}.txt`, results), `${line}\n`);
    console.log(`BUTTON ${line}`);
    // The control takes the save back. Both layout changes refuse the click and keep both notes: safe, and the Undo is lost.
    expect([came, await texts(p)]).toEqual(
      way === "control" ? ["undone", "1:milk"] : ["changed", "1:milk, 2:eggs"],
    );
    await p.kill();
  });
});
