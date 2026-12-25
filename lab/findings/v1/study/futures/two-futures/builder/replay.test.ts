/**
 * The replay and its checks. Run from `lab/`:
 * `npx vitest run findings/v1/study/futures/two-futures/builder/`. It prints each move and the answers, and writes them to
 * `replay.out.txt` beside this file.
 * (The lab's kit opens a program only inside vitest, so the replay is a test.)
 */
import { writeFileSync } from "node:fs";

import { expect, it } from "vitest";

import { play } from "./futures.ts";

it("plays the input, adopts A, rejects B, restarts and reads", async () => {
  const lines: Array<string> = [];
  const r = await play((line) => lines.push(line));
  lines.push(
    "",
    "Answers",
    `1. cy's m3 and m4 after adoption: ${JSON.stringify(r.after)}`,
    `2. right after adoption, before replay: ${JSON.stringify(r.adoptedNoReplay)}; replay: ${r.replays.join(" | ")}`,
    `3. checker requests: ${r.before.requestsFromPreview} from preview B, ${r.requestsAfter} after restart, ${r.requestsIfBAdopted} if B were adopted by replay`,
    `4. notes of B left in the notebook: ${r.after.filter((t) => t.includes("pay rent") || t.includes("checked")).length}; requests left at the outside checker: ${r.requestsAfter}`,
  );
  console.log(lines.join("\n"));
  writeFileSync(new URL("./replay.out.txt", import.meta.url), `${lines.join("\n")}\n`);

  // While open: three futures of one notebook.
  expect(r.before.original).toEqual(["2:call the plumber", "3:water the plants"]);
  expect(r.before.a).toEqual(["2:call the plumber (pinned)", "1:buy milk"]);
  // The id clash: note 3 is a different note in preview B and in the original.
  expect(r.before.b).toEqual(["1:buy milk", "2:call the plumber", "3:pay rent (checked)"]);
  // 1. cy's edits survive. 2. The pin is not there until it is played again.
  expect(r.adoptedNoReplay).toEqual(["2:call the plumber", "3:water the plants"]);
  expect(r.after).toEqual(["2:call the plumber (pinned)", "3:water the plants"]);
  // The replay of a pin on a note archived meanwhile is refused.
  expect(r.archivedReplay).toContain("Missing");
  // 3. The preview sent real work: one request, and acceptance by replay would send a second.
  expect(r.before.requestsFromPreview).toBe(1);
  expect(r.requestsAfter).toBe(1);
  expect(r.requestsIfBAdopted).toBe(2);
  expect(r.replayB).toEqual(["4:pay rent (checked)"]);
});
