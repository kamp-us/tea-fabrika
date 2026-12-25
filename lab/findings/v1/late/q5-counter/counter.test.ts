/**
 * Counter for question 5. The smallest input: one save in a preview of proposal B, then the preview is rejected.
 * Run from `lab/`: `npx vitest run findings/v1/late/q5-counter`.
 */
import { rmSync } from "node:fs";

import { expect, it } from "vitest";

import {
  NotesB,
  notesLayerB,
  recorder,
} from "../../study/futures/two-futures/skeptic/proposalB.ts";
import { folder, open } from "../../test/kit.ts";

it("one save in a rejected preview still reaches the recorder of real requests", async () => {
  recorder.requests.length = 0;
  // The preview: proposal B on an empty folder of its own. No original is needed to show the break.
  const dir = folder();
  const preview = await open(dir, NotesB, notesLayerB());
  await preview.ask("save", { text: "pay rent" }, "b1");
  // Reject: stop the preview and drop its folder.
  await preview.stop();
  rmSync(dir, { recursive: true, force: true });
  // Wanted: 0. Seen: 1. Dropping the folder takes back the note, not the request.
  expect(recorder.requests).toEqual(["pay rent"]);
});
