// Ticket 1843, slice 3, kalfa/config (new work): D3 and D9 of the approved plan (.kalfa/quests/kalfa-config-edit-PLAN.md,
// with its Amendment 1), for the disk calls `SettingGroup.set` and `SettingGroup.remove` (SettingGroup.ts), read through
// the package's root entry (index.ts). Written before the code.
// The disk laws run in four files by law group, so each runs in its own worker (ticket 2811): write (D1, D6, D7, D8),
// rename (D4), faults (D3, D9) and refused (D2, D5, D10, D11). What a disk call does, as these laws hold it to, and the
// classes they draw are in SettingGroup.disk.test-support.ts. Each law names its plant: break one thing in the code, run
// the law, see it red, undo it.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import type * as MemoryFiles from "./MemoryFiles.test-support.ts";
import {
  asWas,
  cases,
  check,
  createRefused,
  DiskDraw,
  held,
  label,
  names,
  PARTS,
  place,
  readRefused,
  run,
  seedFor,
  third,
  USER_PLACES,
} from "./SettingGroup.disk.test-support.ts";
import {
  groupFor,
  positions,
  Reach,
  targetSetting,
  valuesFor,
} from "./SettingGroup.edit.test-support.ts";

// ---------------------------------------------------------------------------------------------
// D3, the lock
// ---------------------------------------------------------------------------------------------

// Plants: (v) remove the lock on failure even when another writer made it (in internal/disk.ts, release the lock whether
// or not this call took it): the held lock is gone, red; (v) write with no lock, so a held lock does not stop the call
// (take the lock with a plain write, or skip it): the call goes on, red.
it.effect.prop(
  "D3 the lock: with the lock already beside the file, a set and a remove fail `write` naming the lock, the file is unchanged, and the lock is still there with its own text",
  DiskDraw.fields,
  (draw) =>
    Effect.gen(function* () {
      const reach = new Reach<string>(["u:repo", ...USER_PLACES, "v:lock", "v:file", "v:no-file"]);

      for (const [n, p] of positions(draw).entries()) {
        const at = place(draw, p, p.file, n);
        const path = at.path ?? "";
        const group = groupFor(p);
        const setting = targetSetting(p);
        const value = valuesFor(draw, p)[0];

        // The file is there with a lock, or only the lock is there.
        const withFile = n % 2 === 0;

        const seed: MemoryFiles.Seed = withFile
          ? seedFor(at, "lock", held(draw, p.located.text))
          : { files: { [`${path}.lock`]: draw.disk.lock } };

        for (const op of [{ kind: "set", value }, { kind: "remove" }] as const) {
          const found = yield* run({ group, setting, place: at, seed, op });
          const named = label(p, at, op.kind);

          expect(found.answer._tag, `${named}: the call fails`).toBe("failed");

          if (found.answer._tag === "failed") {
            expect(found.answer.reason, `${named}: it is a write error`).toBe("write");
            expect(names(found.answer, `${at.name}.lock`), `${named}: it names the lock`).toBe(
              true,
            );
          }

          asWas(found, named);
          expect(found.after.files[`${path}.lock`], `${named}: the lock keeps its own text`).toBe(
            draw.disk.lock,
          );
          expect(found.after.files[path], `${named}: the file is unchanged`).toBe(
            withFile ? p.located.text : undefined,
          );
        }

        reach.mark(`u:${at.site}`, "v:lock", withFile ? "v:file" : "v:no-file");
      }

      reach.done();
    }),
  check,
);

// ---------------------------------------------------------------------------------------------
// D9, read and write faults
// ---------------------------------------------------------------------------------------------

// Plants: count every read failure as an empty file (in internal/disk.ts, answer "" for any failed read): a permission
// fault writes a file, red; answer `read` for a refused lock create: red.
// D9 is two laws of its own with all of their runs, one for each fault: each draw's changes ran four faulted calls, and the one law took 11.3 s.
const faulted = (only: "w:read" | "w:lock-create") => (draw: DiskDraw) =>
  Effect.gen(function* () {
    const reach = new Reach<string>(["u:repo", ...USER_PLACES, "v:file", only]);

    for (const [n, { p, value }] of cases(draw).entries()) {
      const at = place(draw, p, p.file, n);
      const path = at.path ?? "";
      const group = groupFor(p);
      const setting = targetSetting(p);
      const base = held(draw, p.located.text);

      const [fault, reason] =
        only === "w:read"
          ? ([readRefused(path, draw.disk.read), "read"] as const)
          : ([createRefused(`${path}.lock`, draw.disk.create), "write"] as const);

      for (const op of [{ kind: "set", value }, { kind: "remove" }] as const) {
        const found = yield* run({
          group,
          setting,
          place: at,
          seed: seedFor(at, "file", base, [fault]),
          op,
        });
        const named = `${label(p, at, op.kind)} with ${only}`;

        expect(found.answer._tag, `${named}: the call fails`).toBe("failed");

        if (found.answer._tag === "failed") {
          expect(found.answer.reason, named).toBe(reason);
          expect(names(found.answer, at.name), `${named}: it names the file`).toBe(true);

          if (p.located.text !== "") {
            expect(found.answer.printed, `${named}: it never holds the file's text`).not.toContain(
              p.located.text,
            );
          }
        }

        asWas(found, named);
        expect(found.after.files, `${named}: the file is as it was`).toEqual({
          [path]: p.located.text,
        });
      }

      reach.mark(only, `u:${at.site}`, "v:file");
    }

    reach.done();
  });

for (const part of PARTS) {
  it.effect.prop(
    "D9 a refused read fails `read`, naming the file and never its text, and nothing is written" +
      ` (part ${part} of ${PARTS.length})`,
    DiskDraw.fields,
    faulted("w:read"),
    third,
  );
}

for (const part of PARTS) {
  it.effect.prop(
    "D9 a refused lock create fails `write`, naming the file and never its text, and nothing is written" +
      ` (part ${part} of ${PARTS.length})`,
    DiskDraw.fields,
    faulted("w:lock-create"),
    third,
  );
}
