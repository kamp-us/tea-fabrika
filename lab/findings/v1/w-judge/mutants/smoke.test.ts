/** Every copy opens, saves, shows a button and takes the save back without a crash. */
import { describe, expect, it } from "vitest";

import { Notes } from "../../candidate2/pages.ts";
import { folder, open } from "../../test/kit.ts";
import { mutants } from "./index.ts";

describe("the broken copies run", () => {
  it.each(Object.keys(mutants))("%s", async (name) => {
    const p = await open(folder(), Notes, mutants[name]!.layer);
    expect(await p.ask("save", { text: "milk" })).toEqual({ id: 1, text: "milk", archived: false });
    const button = await p.read("nextUndo");
    expect(button._tag).toBe("Ready");
    expect(await p.ask("undo", { edit: button.edit })).toBe("undone");
    expect(await p.read("active")).toEqual([]);
  });
});
