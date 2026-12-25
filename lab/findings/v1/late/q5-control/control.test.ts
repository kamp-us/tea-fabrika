// Control for question 5: no special mechanism. The preview is handed a local outbox
// in place of the real sender. Reject drops the outbox. Adopt would flush it.
import { readFileSync } from "node:fs";

import { expect, test } from "vitest";

const input = JSON.parse(
  readFileSync(new URL("../../study/futures/two-futures/input.json", import.meta.url), "utf8"),
);

type Send = (text: string) => void;
type Note = { id: number; text: string };

// Proposal B: saving a note also asks the spell checker.
const save = (notes: Note[], text: string, send: Send): Note[] => {
  send(text);
  return [...notes, { id: notes.length + 1, text }];
};

test("a rejected preview's work stays local: the real recorder sees 0", () => {
  const real: string[] = []; // recorder of real requests, sends nothing
  const sendReal: Send = (t) => real.push(t);

  let original: Note[] = [];
  for (const m of input.start)
    original = [...original, { id: original.length + 1, text: m.payload.text }];

  // Open preview B: a copy of the notes and a local outbox.
  const outbox: string[] = [];
  let preview = [...original];
  const b1 = input["while both previews are open"].find((m: { id: string }) => m.id === "b1");
  preview = save(preview, b1.payload.text, (t) => outbox.push(t));

  expect(outbox).toEqual(["pay rent"]); // the preview did send work
  expect(real).toHaveLength(0);

  // Reject B: drop the copy and the outbox. Nothing is flushed.
  outbox.length = 0;
  preview = [];

  expect(real).toHaveLength(0);
  expect(original.map((n) => n.text)).toEqual(["buy milk", "call the plumber"]);

  // Sanity: the same save with the real sender does reach the recorder.
  save(original, "pay rent", sendReal);
  expect(real).toHaveLength(1);
});
