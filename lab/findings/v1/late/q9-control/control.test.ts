// Plain control: the undo log is data in a file. Version 1 writes an edit and its undo entry.
// Version 2 is a new program object that shares no memory with version 1. It reads the same log and undoes.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

type Entry = { id: number; key: string; before: string | null };
type Disk = { notes: Record<string, string>; undo: Entry[] };

const load = (file: string): Disk => JSON.parse(readFileSync(file, "utf8"));
const save = (file: string, disk: Disk) => writeFileSync(file, JSON.stringify(disk));

// Version 1 of the program.
const v1 = (file: string) => ({
  edit(key: string, text: string): number {
    const disk = load(file);
    const id = disk.undo.length + 1;
    disk.undo.push({ id, key, before: disk.notes[key] ?? null });
    disk.notes[key] = text;
    save(file, disk);
    return id;
  },
});

// Version 2: new code, a new feature (upper-case titles), same log shape.
const v2 = (file: string) => ({
  version: 2,
  edit(key: string, text: string): number {
    const disk = load(file);
    const id = disk.undo.length + 1;
    disk.undo.push({ id, key, before: disk.notes[key] ?? null });
    disk.notes[key] = text.toUpperCase();
    save(file, disk);
    return id;
  },
  undo(id: number): "undone" | "gone" {
    const disk = load(file);
    const at = disk.undo.findIndex((e) => e.id === id);
    if (at < 0) return "gone";
    const [entry] = disk.undo.splice(at, 1);
    if (entry === undefined) return "gone";
    if (entry.before === null) delete disk.notes[entry.key];
    else disk.notes[entry.key] = entry.before;
    save(file, disk);
    return "undone";
  },
});

test("an undo made before the upgrade still works after it", () => {
  const file = join(mkdtempSync(join(tmpdir(), "q9-")), "disk.json");
  save(file, { notes: { a: "first" }, undo: [] });

  const id = v1(file).edit("a", "second");
  expect(load(file).notes.a).toBe("second");

  // Upgrade: version 1 is dropped. Only the file is carried over.
  const next = v2(file);
  expect(next.undo(id)).toBe("undone");
  expect(load(file).notes.a).toBe("first");
  expect(next.undo(id)).toBe("gone"); // used once, not twice
});
