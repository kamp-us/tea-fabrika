import { Layer } from "effect";

import { folder, one, said } from "../../../../../../candidates/joined/test/support.ts";
import * as OneRecord from "../after/one-record.ts";
import * as Recorded from "../after/recorded.ts";
import * as StepWide from "../after/stepwide.ts";
import { Desk, DeskBefore, DeskBeforeLayer, withoutUndo } from "../Desk.ts";

export { folder, said };

/** Every way to give the program undo that the tests compare. */
export const ways = {
  stepwide: () => StepWide.layer(),
  recorded: () => Recorded.layer(),
  "recorded, strong": () => Recorded.layer({ strong: true }),
} as const;
export type Way = keyof typeof ways;
export { OneRecord, Recorded, StepWide };

export const before = (dir: string, id = "p") =>
  one(dir, DeskBefore, DeskBeforeLayer as never, { id });
/** The program with its undo taken out on purpose. */
export const away = (dir: string, retired: ReadonlyArray<string>) =>
  one(dir, DeskBefore, withoutUndo(retired) as never, { id: "p" });
export const open = async (dir: string, layer: Layer.Layer<any, never, never>, id = "p") => {
  const copy = await one(dir, Desk, layer as never, { id });
  const screen = () =>
    copy.run(copy.p.view("screen")) as Promise<{
      notes: ReadonlyArray<{ id: number; text: string }>;
      pins: ReadonlyArray<number>;
      draft: string;
    }>;
  /** Sends inputs one after another: `"type milk"`, `"save"`, `"archive 1"`. A failure or a refusal is given back as text. */
  const act = async (...lines: ReadonlyArray<string>) => {
    const out: Array<string> = [];
    for (const line of lines) {
      const [tag, ...rest] = line.split(" ");
      const word = rest.join(" ");
      const data =
        tag === "type" || tag === "find"
          ? { text: word }
          : tag === "archive" || tag === "unpin" || tag === "check" || tag === "drop"
            ? { id: Number(word) }
            : {};
      const exit = String(await copy.exit(tag!, data));
      out.push(exit.includes("Success") ? "ok" : exit.replace(/\s+/g, " ").slice(0, 200));
    }
    return out;
  };
  /** What a screen shows, in one line. */
  const shows = async () => {
    const { draft, notes, pins } = await screen();
    return `notes ${notes.map((note) => `${note.id}:${note.text}${pins.includes(note.id) ? "*" : ""}`).join(",") || "-"} | draft ${draft || "-"}`;
  };
  /** The last thing an undo library said. */
  const last = () => {
    const event = said(dir, id)
      .filter((event) => /undo|redo|done|nothing|cannot/i.test(Object.keys(event)[0]!))
      .at(-1);
    return event === undefined
      ? ""
      : `${Object.keys(event)[0]} ${JSON.stringify(Object.values(event)[0])}`;
  };
  return { ...copy, act, shows, last, screen };
};
