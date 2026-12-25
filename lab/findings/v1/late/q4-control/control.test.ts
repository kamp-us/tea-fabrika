/**
 * Control for question 4: no anchor mechanism. Each paragraph gets a plain id when it is added, and the pointer is
 * that id. Same made-up whiteboard as the moment study, read from its input.json.
 */
import { readFileSync } from "node:fs";

import { expect, it } from "vitest";

type Para = { id: string; text: string };

const input = JSON.parse(
  readFileSync(new URL("../../study/futures/moment/input.json", import.meta.url), "utf8"),
) as { revisions: { rev: number; paragraphs: string[] }[] };

const STORAGE = "Storage: keep one file for each note.";
const REWORDED = "Storage: every note gets its own file, named by its id.";

function build(): { doc: Para[]; pointer: string } {
  const six = input.revisions.find((revision) => revision.rev === 6)!;
  let next = 0;
  const add = (text: string): Para => ({ id: `p${++next}`, text });
  let doc = six.paragraphs.map(add);
  const pointer = doc.find((para) => para.text === STORAGE)!.id;
  // Revision 7: the storage line moves to the end.
  doc = [...doc.filter((para) => para.id !== pointer), doc.find((para) => para.id === pointer)!];
  // Revision 8: a copy is added under a new heading.
  doc = [...doc, add("Appendix"), add(STORAGE)];
  // Then: the decision's own line is reworded. The copy stays.
  doc = doc.map((para) => (para.id === pointer ? { ...para, text: REWORDED } : para));
  return { doc, pointer };
}

it("a plain id finds the reworded decision, not the appendix copy", () => {
  const { doc, pointer } = build();
  const hits = doc.filter((para) => para.id === pointer);
  expect(hits).toHaveLength(1);
  expect(hits[0]!.text).toBe(REWORDED);
  const appendix = doc.findIndex((para) => para.text === "Appendix");
  expect(doc.indexOf(hits[0]!)).toBeLessThan(appendix);
});

it("a search for the old words picks the copy", () => {
  const { doc, pointer } = build();
  const found = doc.filter((para) => para.text === STORAGE);
  expect(found).toHaveLength(1);
  expect(found[0]!.id).not.toBe(pointer);
  const appendix = doc.findIndex((para) => para.text === "Appendix");
  expect(doc.indexOf(found[0]!)).toBeGreaterThan(appendix);
});
