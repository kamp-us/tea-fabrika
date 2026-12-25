/**
 * Today's product: six commits for one message, and which of them decides. Every cut here is a kill just before one
 * commit, which is what a crash can do. Nothing stored is edited, unless a test says so.
 */
import { Program, State } from "@kalfa/program";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import {
  folder,
  one,
  program,
  rows,
  saved,
  sleep,
  until,
} from "../../../contenders/today/test/support.ts";

const { Schema } = Program;
const Empty = Schema.Struct({});
const seen = State.make("seen", { schema: Schema.Array(Schema.String), defaultValue: () => [] });

/** `go` puts today's word of the world in the state and says it. `ran` counts how often the author's code ran. */
const world = { word: "first", ran: 0, dies: false };
const Go = program("p", { go: Empty, other: Empty }, { did: Schema.String }, (d) => ({
  inputs: {
    go: () =>
      Effect.gen(function* () {
        world.ran += 1;
        if (world.dies)
          return yield* Effect.die(new Error("the new code cannot take this message"));
        const word = world.word;
        yield* seen.update((all) => [...all, word]);
        yield* Program.emit(d, "did", word as never);
      }),
    other: () => seen.update((all) => [...all, "other"]),
  },
}));
const reset = () => Object.assign(world, { word: "first", ran: 0, dies: false });

/** The kinds of the entries of one message, in order. A `message` that holds a step's answer is named for it. */
const kinds = (dir: string) =>
  rows(dir, "")
    .filter(({ stream }) => stream.startsWith("inbox/p") || stream.startsWith("journal/p#"))
    .map(({ body, stream, type }) =>
      stream.startsWith("inbox/") ? "inbox" : type === "message" ? body.record.msg._tag : type,
    )
    .filter((kind) => kind !== "opened" && kind !== "birth");

const ALL = ["inbox", "input", "applied", "step_ok", "applied", "confirmed"];

/**
 * Kills just before entry `at` of the message `go-1` is committed, then opens again with the world changed. A send makes
 * one more transaction first, which writes nothing, so entry `at` is commit `at + 1`.
 */
const cut = async (at: number, change: Partial<typeof world>) => {
  reset();
  const dir = folder();
  const p = await one(dir, Go);
  p.disk.killAt(at + 1);
  await p.tell("go", {}, "go-1").catch(() => undefined);
  await p.kill();
  const kept = kinds(dir);
  const ranBefore = world.ran;
  Object.assign(world, { word: "second" }, change);
  return { dir, kept, ranBefore };
};

describe("one message is six commits, and the kill falls just before one of them", () => {
  it("with no kill the entries are these", async () => {
    reset();
    const dir = folder();
    const p = await one(dir, Go);
    await p.tell("go", {}, "go-1");
    await until(() => kinds(dir).length === 6);
    expect(kinds(dir)).toEqual(ALL);
  });

  // [commit the kill falls before, runs of the author's code after the reopen, whose word is saved]
  it.each([
    [2, 1, "second"], // only the inbox entry: this copy never began
    [3, 1, "second"], // the engine took the message in, and had not said what it owes
    [4, 1, "second"], // the step is owed, and its code ran once already, with nothing to show for it
    [5, 1, "first"], //  the answer is in: the author's code runs again, and what it says is thrown away
    [6, 1, "first"], //  the answer is in and folded, and only the engine's own receipt is missing: the same
  ])(
    "before commit %i: after a reopen the code runs %i times, and the word saved is the %s one",
    async (at, again, word) => {
      const { dir, kept, ranBefore } = await cut(at, {});
      expect(kept).toEqual(ALL.slice(0, at - 1));
      expect(ranBefore).toBe(at >= 4 ? 1 : 0);
      const p = await one(dir, Go);
      await p.tell("go", {}, "go-1");
      await until(() => kinds(dir).includes("confirmed"));
      expect(world.ran - ranBefore).toBe(again);
      expect(saved(dir)).toEqual({ seen: [word] });
      expect(await p.said()).toEqual([{ did: word }]);
    },
  );
});

/** Sends `other` and says how it ended. "no answer" after a second and a half. */
const takesMore = (p: Awaited<ReturnType<typeof one>>, tag = "other", id?: string) =>
  Promise.race([
    p.tell(tag, {}, id).then(
      () => "taken",
      (error) => String(error),
    ),
    sleep(1500).then(() => "no answer"),
  ]);
const life = (dir: string) => rows(dir, "processes/p").map(({ type }) => type);

describe("two marks for `done`: the step's answer, and the engine's receipt", () => {
  // `window.test.ts` shows that a dying message ends the process with no stop too. New here: the step was done.
  it("a step that is done and has no receipt runs again. New code that dies on it ends the process for good, with every message already handled", async () => {
    const { dir, kept, ranBefore } = await cut(6, { dies: true });
    expect(kept).toEqual(["inbox", "input", "applied", "step_ok", "applied"]);
    // Done by every reading of the record: the answer, the event and the state are all there, and nothing waits.
    expect(saved(dir)).toEqual({ seen: ["first"] });
    const p = await one(dir, Go);
    expect(await takesMore(p)).toBe("no answer");
    expect(world.ran - ranBefore).toBe(4); // The first life and three restarts.
    expect(life(dir).slice(-2)).toEqual(["ended", "released"]);
    await p.kill();
    // The old code does not bring it back.
    world.dies = false;
    const back = await one(dir, Go).then(
      (again) => takesMore(again),
      (error) => String(error),
    );
    expect(back).not.toBe("taken");
    expect(saved(dir)).toEqual({ seen: ["first"] });
  });

  it("control: with the receipt kept, the same new code opens the process and takes the next message", async () => {
    reset();
    const dir = folder();
    const p = await one(dir, Go);
    await p.tell("go", {}, "go-1");
    await until(() => kinds(dir).length === 6);
    await p.kill();
    world.dies = true;
    expect(await takesMore(await one(dir, Go))).toBe("taken");
    expect(saved(dir)).toEqual({ seen: ["first", "other"] });
  });
});

describe("two cursors into the inbox: the saved one, and the one in the host's memory", () => {
  const Renamed = program("p", { went: Empty, other: Empty }, { did: Schema.String }, () => ({
    inputs: {
      went: () => seen.update((all) => [...all, "went"]),
      other: () => seen.update((all) => [...all, "other"]),
    },
  }));
  /** An accepted `go`, opened by code whose input has another name. The life dies on it, and the host starts the next. */
  const misfit = async () => {
    const { dir, kept } = await cut(2, {});
    expect(kept).toEqual(["inbox"]);
    const p = await one(dir, Renamed);
    await until(() => life(dir).filter((type) => type === "started").length === 3);
    return { dir, p };
  };

  it("the saved cursor decides when the host stops first: the old code then handles the accepted message", async () => {
    const { dir, p } = await misfit();
    await p.kill();
    expect(await takesMore(await one(dir, Go), "go", "go-1")).toBe("taken");
    expect(saved(dir)).toEqual({ seen: ["second"] });
  });

  it("the memory cursor decides when one more message comes first: the accepted message is passed over for good, old code or not", async () => {
    const { dir, p } = await misfit();
    expect(await takesMore(p)).toBe("taken");
    await p.kill();
    expect(await takesMore(await one(dir, Go), "go", "go-1")).toBe("no answer");
    expect(saved(dir)).toEqual({ seen: ["other"] });
    // The journal never names the message that was passed over.
    expect(JSON.stringify(rows(dir, "journal/p#"))).not.toContain("go-1");
  });
});
