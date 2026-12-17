// Ticket 1843, slice 3, kalfa/config (new work): D2, D5, D10 and D11 of the approved plan (.kalfa/quests/kalfa-config-edit-PLAN.md,
// with its Amendment 1), for the disk calls `SettingGroup.set` and `SettingGroup.remove` (SettingGroup.ts), read through
// the package's root entry (index.ts). Written before the code.
// The disk laws run in four files by law group, so each runs in its own worker (ticket 2811): write (D1, D6, D7, D8),
// rename (D4), faults (D3, D9) and refused (D2, D5, D10, D11). What a disk call does, as these laws hold it to, and the
// classes they draw are in SettingGroup.disk.test-support.ts. Each law names its plant: break one thing in the code, run
// the law, see it red, undo it.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import {
  asWas,
  check,
  createRefused,
  DiskDraw,
  done,
  held,
  label,
  names,
  PARTS,
  place,
  placeFor,
  readRefused,
  renameRefused,
  run,
  seedFor,
  type Seen,
  siteFor,
  third,
  USER_PLACES,
  writeRefused,
} from "./SettingGroup.disk.test-support.ts";
import {
  broken,
  doRemove,
  doSet,
  faulty,
  flat,
  groupFor,
  mustText,
  positions,
  Reach,
  refused,
  scoped,
  targetSetting,
  valued,
  valuesFor,
} from "./SettingGroup.edit.test-support.ts";

// ---------------------------------------------------------------------------------------------
// D2, a refused edit writes nothing
// ---------------------------------------------------------------------------------------------

// Plants: rename the lock over the file even when the edit refused, writing the old text back (in internal/disk.ts, after
// the edit fails, write the old text into the lock and rename it): a rename is recorded, red. Make the app's own folder
// before the edit is checked and leave it when the edit refuses: a set into a repo with no `.<app>/` folder leaves one
// behind, red. Check a remove's scope only after the lock is made: a remove of a user-only key from a file whose folder
// is missing succeeds, red.
for (const part of PARTS) {
  it.effect.prop(
    "D2 a refused edit writes nothing: each refusal of the in-memory edit fails the same way on disk, the file is as it was, no rename is recorded, no lock is left, and a folder the call made is gone while one that was there stays" +
      ` (part ${part} of ${PARTS.length})`,
    DiskDraw.fields,
    (draw) =>
      Effect.gen(function* () {
        const reach = new Reach<string>([
          "u:repo",
          ...USER_PLACES,
          "v:file",
          "v:no-file",
          "v:no-folder",
          "v:no-parent",
        ]);

        const port = draw.values.port;

        // A refusal that needs no text (a file scope, a value) is also tried with no file, no folder and no parent.
        const scenes = [
          ...scoped(draw).map((s) => ({ ...s, value: port, removes: true, bare: true })),
          ...refused(draw).map((s) => ({ ...s, removes: false, bare: true })),
          ...faulty(draw).map((s) => ({ ...s, value: port, removes: true, bare: false })),
          ...flat(draw).map((s) => ({ ...s, removes: true, bare: false })),
          ...broken(draw).map((s) => ({ ...s, value: port, removes: true, bare: false })),
        ];

        for (const [n, s] of scenes.entries()) {
          const at = placeFor(s.app, siteFor(draw, s.file, n), draw.disk.moved);

          for (const state of s.bare
            ? (["file", "no-file", "no-folder", "no-parent"] as const)
            : (["file"] as const)) {
            const seed = seedFor(at, state, held(draw, s.text));
            const text = state === "file" ? s.text : "";
            const named = `${s.target.name} in ${at.site} ${state}`;

            const set = yield* run({
              group: s.group,
              setting: s.target,
              place: at,
              seed,
              op: { kind: "set", value: s.value },
            });

            const pure = yield* doSet(s.group, text, s.file, s.target, s.value);

            expect(pure._tag, `${named}: the in-memory edit refuses`).toBe("error");
            expect(set.answer._tag, `${named}: the disk call refuses`).toBe("failed");

            // With the folder's parent missing the call may fail on the folder first: it fails, and writes nothing.
            if (pure._tag === "error" && set.answer._tag === "failed" && state !== "no-parent") {
              expect(names(set.answer, at.name), `${named}: it names the file`).toBe(true);

              // A `$DEMO_HOME` that is not there is refused as a place, before the edit.
              if (!(state === "no-folder" && at.site === "demo-home")) {
                expect(set.answer.reason, `${named}: the edit's reason`).toBe(pure.reason);
                expect(set.answer.line, `${named}: the edit's line`).toBe(pure.line);
              }
            }

            // The files, the folders and the links are as they were: a folder this call made is gone.
            asWas(set, named);

            if (s.removes) {
              const remove = yield* run({
                group: s.group,
                setting: s.target,
                place: at,
                seed,
                op: { kind: "remove" },
              });
              const pureRemove = yield* doRemove(s.group, text, s.file, s.target);

              expect(pureRemove._tag, `${named}: the in-memory remove refuses`).toBe("error");
              expect(
                remove.answer._tag,
                `${named}: the disk remove refuses, whatever the disk holds`,
              ).toBe("failed");

              if (pureRemove._tag === "error" && remove.answer._tag === "failed") {
                expect(remove.answer.reason, `${named}: the remove's reason`).toBe(
                  pureRemove.reason,
                );
                expect(remove.answer.line, `${named}: the remove's line`).toBe(pureRemove.line);
              }

              asWas(remove, `${named} remove`);
            }

            reach.mark(`v:${state}`);
          }

          reach.mark(`u:${at.site}`);
        }

        reach.done();
      }),
    third,
  );
}

// ---------------------------------------------------------------------------------------------
// D5, a missing folder or file
// ---------------------------------------------------------------------------------------------

// Plants: skip making the folder (in internal/disk.ts, drop the `makeDirectory` call): a set into a repo with no
// `.<app>/` folder fails, red; make a `$<APP>_HOME` that is not there when its parent is: the set succeeds where it must
// fail `write`, red; leave a folder this call made when a later step fails: a folder is left, red.
for (const part of PARTS) {
  it.effect.prop(
    "D5 a missing folder or file: a set makes the file and the app's own folder and no more, a missing parent of that folder fails `write`, and a remove of a missing file or folder succeeds and writes nothing" +
      ` (part ${part} of ${PARTS.length})`,
    DiskDraw.fields,
    (draw) =>
      Effect.gen(function* () {
        const reach = new Reach<string>([
          "u:repo",
          ...USER_PLACES,
          "v:no-file",
          "v:no-folder",
          "v:no-parent",
        ]);

        for (const [n, p] of valued(draw).entries()) {
          const group = groupFor(p);
          const setting = targetSetting(p);
          const value = valuesFor(draw, p)[0];
          const wanted = mustText(yield* doSet(group, "", p.file, setting, value));

          const at = place(draw, p, p.file, n);
          const path = at.path ?? "";
          const dir = at.dir ?? "";
          const lock = `${path}.lock`;

          for (const state of ["no-file", "no-folder", "no-parent"] as const) {
            const seed = seedFor(at, state, held(draw, ""));
            const named = label(p, at, state);

            // A `.<app>/` folder is made. A `$<APP>_HOME` that is not there is not, with its parent there or not, and nor is
            // a folder whose parent is not there: the call fails `write` and makes nothing.
            const made = state === "no-file" || (state === "no-folder" && at.site !== "demo-home");

            const set = yield* run({ group, setting, place: at, seed, op: { kind: "set", value } });

            if (made) {
              expect(set.answer, named).toEqual(done);
              expect(
                set.after.files,
                `${named}: the file is made with the edit's text and no lock is left`,
              ).toEqual({
                [path]: wanted,
              });
              // The one folder is made, and nothing above it.
              expect(
                set.after.folders,
                `${named}: the app's own folder is made, and no other`,
              ).toEqual([...new Set([...set.before.folders, dir])].sort());
            } else {
              expect(set.answer._tag, `${named}: a missing home or parent fails`).toBe("failed");

              if (set.answer._tag === "failed") {
                expect(set.answer.reason, `${named}: it is a write error`).toBe("write");
                expect(names(set.answer, at.name), `${named}: it names the file`).toBe(true);
              }

              asWas(set, named);
            }

            // A folder this call made is gone when the call then fails: at the lock's create, its write and the rename.
            if (state === "no-folder" && made) {
              for (const fault of [
                createRefused(lock, draw.disk.create),
                writeRefused(lock, draw.disk.write),
                renameRefused(lock, draw.disk.rename),
              ]) {
                const failed = yield* run({
                  group,
                  setting,
                  place: at,
                  seed: seedFor(at, state, held(draw, ""), [fault]),
                  op: { kind: "set", value },
                });

                expect(failed.answer._tag, `${named}: a refused write fails`).toBe("failed");
                const after = `${named} with a refused write`;

                expect(failed.after.folders, `${after}: the folder this call made is gone`).toEqual(
                  failed.before.folders,
                );
                expect(failed.after.files, `${after}: no file or lock is left`).toEqual(
                  failed.before.files,
                );
              }
            }

            const remove = yield* run({ group, setting, place: at, seed, op: { kind: "remove" } });

            expect(remove.answer, `${named} remove`).toEqual(done);
            asWas(remove, `${named} remove`);
            expect(remove.after.files, `${named} remove: no file is made`).toEqual({});
            reach.mark(`v:${state}`, `u:${at.site}`);
          }
        }

        reach.done();
      }),
    third,
  );
}

// ---------------------------------------------------------------------------------------------
// D10, no home
// ---------------------------------------------------------------------------------------------

// Plant: with no home, write to `.<app>/<app>.toml` under the current folder (in internal/disk.ts, in place of failing,
// build the path from an empty home): a file is written, red.
it.effect.prop(
  "D10 no home: with neither the app's home variable nor HOME, a set to the user file fails `write` naming both variables, and a remove succeeds with no file call",
  DiskDraw.fields,
  (draw) =>
    Effect.gen(function* () {
      const reach = new Reach<string>(["u:no-home"]);
      const users = positions(draw).filter((p) => p.file === "user");

      expect(users.length, "the draw has user files").toBeGreaterThan(0);

      for (const p of users) {
        const at = place(draw, p, "user", 0, "no-home");
        const group = groupFor(p);
        const setting = targetSetting(p);
        const variable = `${p.app.toUpperCase()}_HOME`;

        const set = yield* run({
          group,
          setting,
          place: at,
          seed: {},
          op: { kind: "set", value: valuesFor(draw, p)[0] },
        });

        const named = label(p, at);

        expect(set.answer._tag, `${named}: a set fails`).toBe("failed");

        if (set.answer._tag === "failed") {
          expect(set.answer.reason, `${named}: it is a write error`).toBe("write");
          expect(set.answer.message, `${named}: it names the app's variable`).toContain(variable);
          // `HOME` on its own, not as the end of the app's variable.
          expect(set.answer.message, `${named}: it names HOME`).toMatch(/(?<![A-Z_])HOME/u);
        }

        asWas(set, named);
        expect(set.after.files, `${named}: nothing is written`).toEqual({});

        const remove = yield* run({ group, setting, place: at, seed: {}, op: { kind: "remove" } });

        expect(remove.answer, `${named} remove`).toEqual(done);
        expect(remove.calls, `${named} remove: no file call`).toEqual([]);
        reach.mark("u:no-home");
      }

      reach.done();
    }),
  check,
);

// ---------------------------------------------------------------------------------------------
// D11, every failure says the file was not changed
// ---------------------------------------------------------------------------------------------

/**
 * A failure's message ends with the closing sentence of an edit: the file as a person reads it, and that it was not changed.
 * `subject` is what the sentence names: the file's name where the file is known. A failure that comes before the file is
 * known, as an environment that cannot be read (it may move the user file), names the configuration instead.
 */
const closes = (found: Seen, subject: string, named: string) => {
  expect(found.answer._tag, `${named}: the call fails`).toBe("failed");

  if (found.answer._tag === "failed") {
    const last = found.answer.message.trimEnd().split("\n").at(-1)?.trim();

    expect(last, `${named}: the closing sentence`).toBe(`${subject} was not changed.`);
  }
};

// Plant: end a disk failure with the start's closing sentence, `<app> did not start.` (in internal/place.ts, where `stop`
// takes its default closing, or in internal/disk.ts where `fail` builds a message): the closing sentence is the start's,
// red.
for (const part of PARTS) {
  it.effect.prop(
    "D11 every disk failure ends by naming the file and saying it was not changed: a refused edit, a held lock, a refused read, a refused lock, a missing parent, an environment that cannot be read and no home" +
      ` (part ${part} of ${PARTS.length})`,
    DiskDraw.fields,
    (draw) =>
      Effect.gen(function* () {
        const reach = new Reach<string>([
          "u:repo",
          ...USER_PLACES,
          "u:no-home",
          "v:lock",
          "v:no-parent",
          "w:read",
          "w:lock-create",
          "w:environment",
        ]);

        for (const [n, s] of scoped(draw).entries()) {
          const at = placeFor(s.app, siteFor(draw, s.file, n), draw.disk.moved);
          const seed = seedFor(at, "file", held(draw, s.text));

          for (const op of [
            { kind: "set", value: draw.values.port },
            { kind: "remove" },
          ] as const) {
            closes(
              yield* run({ group: s.group, setting: s.target, place: at, seed, op }),
              at.name,
              `${s.target.name} in ${at.site} ${op.kind}`,
            );
          }

          reach.mark(`u:${at.site}`);
        }

        for (const [n, p] of positions(draw).entries()) {
          const at = place(draw, p, p.file, n);
          const path = at.path ?? "";
          const group = groupFor(p);
          const setting = targetSetting(p);
          const op = { kind: "set", value: valuesFor(draw, p)[0] } as const;
          const base = held(draw, p.located.text);

          const failures = [
            ["a held lock", seedFor(at, "lock", base), "v:lock"],
            [
              "a refused read",
              seedFor(at, "file", base, [readRefused(path, draw.disk.read)]),
              "w:read",
            ],
            [
              "a refused lock",
              seedFor(at, "file", base, [createRefused(`${path}.lock`, draw.disk.create)]),
              "w:lock-create",
            ],
            ["a missing parent", seedFor(at, "no-parent", base), "v:no-parent"],
          ] as const;

          for (const [cause, seed, id] of failures) {
            closes(
              yield* run({ group, setting, place: at, seed, op }),
              at.name,
              `${label(p, at)} ${cause}`,
            );
            reach.mark(id);
          }

          closes(
            yield* run({
              group,
              setting,
              place: at,
              seed: seedFor(at, "file", base),
              unreadable: true,
              op,
            }),
            // The file may be `$<APP>_HOME/<app>.toml` or `~/.<app>/<app>.toml`: no path is known to name.
            at.file === "repo" ? "The repo configuration" : "The user configuration",
            `${label(p, at)} an environment that cannot be read`,
          );

          reach.mark("w:environment");

          if (p.file === "user") {
            const none = placeFor(p.app, "no-home", draw.disk.moved);

            closes(
              yield* run({ group, setting, place: none, seed: {}, op }),
              none.name,
              `${label(p, none)} no home`,
            );
            reach.mark("u:no-home");
          }

          reach.mark(`u:${at.site}`);
        }

        reach.done();
      }),
    third,
  );
}
