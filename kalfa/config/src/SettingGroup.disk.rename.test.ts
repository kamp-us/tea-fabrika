// Ticket 1843, slice 3, kalfa/config (new work): D4 of the approved plan (.kalfa/quests/kalfa-config-edit-PLAN.md,
// with its Amendment 1), for the disk calls `SettingGroup.set` and `SettingGroup.remove` (SettingGroup.ts), read through
// the package's root entry (index.ts). Written before the code.
// The disk laws run in four files by law group, so each runs in its own worker (ticket 2811): write (D1, D6, D7, D8),
// rename (D4), faults (D3, D9) and refused (D2, D5, D10, D11). What a disk call does, as these laws hold it to, and the
// classes they draw are in SettingGroup.disk.test-support.ts. Each law names its plant: break one thing in the code, run
// the law, see it red, undo it.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import {
  changing,
  DiskDraw,
  done,
  held,
  label,
  names,
  PARTS,
  place,
  renameRefused,
  renames,
  run,
  seedFor,
  third,
  USER_PLACES,
  writeRefused,
  writes,
} from "./SettingGroup.disk.test-support.ts";
import {
  doSet,
  groupFor,
  mustText,
  Reach,
  targetSetting,
} from "./SettingGroup.edit.test-support.ts";

// ---------------------------------------------------------------------------------------------
// D4, the file sees one rename
// ---------------------------------------------------------------------------------------------

// Plants: (v) write the new text into the file in place (in internal/disk.ts, write to the file's own path in place of the
// lock, and skip the rename): a write to the file's path is recorded, red; (w) leave the lock behind when the rename
// fails (do not remove the lock on failure): a lock is left, red.
// D4 is three laws of its own with all of their runs, one for each way the call can go: a run of the whole took 14.7 s in CI as one law, since
// each of its draw's changes runs the call three times on a watched disk. The success law runs it once and each fault law once, so each is a
// third of the work.
const renamedOnce = (draw: DiskDraw) =>
  Effect.gen(function* () {
    const reach = new Reach<string>(["u:repo", ...USER_PLACES, "v:file"]);

    for (const [n, { p, value }] of changing(draw).entries()) {
      const at = place(draw, p, p.file, n);
      const path = at.path ?? "";
      const group = groupFor(p);
      const setting = targetSetting(p);
      const wanted = mustText(yield* doSet(group, p.located.text, p.file, setting, value));
      const named = label(p, at);
      const op = { kind: "set", value } as const;

      const found = yield* run({
        group,
        setting,
        place: at,
        seed: seedFor(at, "file", held(draw, p.located.text)),
        op,
      });

      expect(found.answer, named).toEqual(done);
      expect(renames(found.calls), `${named}: one rename, from the lock over the file`).toEqual([
        [`${path}.lock`, path],
      ]);
      expect(writes(found.calls, path), `${named}: no write to the file's own path`).toEqual([]);
      expect(
        found.after.files,
        `${named}: the file holds the new text and no lock is left`,
      ).toEqual({
        [path]: wanted,
      });
      reach.mark(`u:${at.site}`, "v:file");
    }

    reach.done();
  });

const refusedAtLock = (id: "w:lock-write" | "w:rename") => (draw: DiskDraw) =>
  Effect.gen(function* () {
    const reach = new Reach<string>(["u:repo", ...USER_PLACES, "v:file", id]);

    for (const [n, { p, value }] of changing(draw).entries()) {
      const at = place(draw, p, p.file, n);
      const path = at.path ?? "";
      const lock = `${path}.lock`;
      const group = groupFor(p);
      const setting = targetSetting(p);
      const wanted = mustText(yield* doSet(group, p.located.text, p.file, setting, value));
      const fault =
        id === "w:lock-write"
          ? writeRefused(lock, draw.disk.write)
          : renameRefused(lock, draw.disk.rename);
      const base = held(draw, p.located.text);
      const op = { kind: "set", value } as const;
      const refusedAt = yield* run({
        group,
        setting,
        place: at,
        seed: seedFor(at, "file", base, [fault]),
        op,
      });
      const failing = `${label(p, at)} with ${id}`;

      expect(refusedAt.answer._tag, `${failing}: the call fails`).toBe("failed");

      if (refusedAt.answer._tag === "failed") {
        expect(refusedAt.answer.reason, `${failing}: it is a write error`).toBe("write");
        expect(names(refusedAt.answer, at.name), `${failing}: it names the file`).toBe(true);
        expect(refusedAt.answer.printed, `${failing}: it never holds the new text`).not.toContain(
          wanted,
        );
      }

      expect(
        refusedAt.after.files,
        `${failing}: the file is as it was and no lock is left`,
      ).toEqual({
        [path]: p.located.text,
      });
      expect(refusedAt.after.folders, `${failing}: the folders are as they were`).toEqual(
        refusedAt.before.folders,
      );
      expect(writes(refusedAt.calls, path), `${failing}: no write to the file's own path`).toEqual(
        [],
      );
      reach.mark(id, `u:${at.site}`, "v:file");
    }

    reach.done();
  });

for (const part of PARTS) {
  it.effect.prop(
    "D4 the file sees one rename: on success no write touches the file's own path and one rename comes from its lock" +
      ` (part ${part} of ${PARTS.length})`,
    DiskDraw.fields,
    renamedOnce,
    third,
  );
}

for (const part of PARTS) {
  it.effect.prop(
    "D4 the file sees one rename: with the lock's write refused the call fails `write`, the file is as it was and no lock is left" +
      ` (part ${part} of ${PARTS.length})`,
    DiskDraw.fields,
    refusedAtLock("w:lock-write"),
    third,
  );
}

for (const part of PARTS) {
  it.effect.prop(
    "D4 the file sees one rename: with the rename refused the call fails `write`, the file is as it was and no lock is left" +
      ` (part ${part} of ${PARTS.length})`,
    DiskDraw.fields,
    refusedAtLock("w:rename"),
    third,
  );
}
