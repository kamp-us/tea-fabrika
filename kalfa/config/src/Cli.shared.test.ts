// Ticket 2057, kalfa/config (new work): SH3, SH4b and SH6b of the approved plan
// (.kalfa/quests/kalfa-config-foreign-keys-PLAN.md), the laws that read a configuration file several packages share
// through the `config` command. They are the command's half of SH3, SH4 and SH6 (SettingGroup.shared.test.ts), and they sit
// in a `Cli*` file because the layer rules let the command's files read the package and not the other way round. Written
// before the code.
//
// What the code does, as these laws hold it to (the plan's "The shape"): a group's start leaves out the keys no setting of
// the group names, since another package may own them, and the command, which joins every group of the app, keeps the strict
// check and is where a key no installed package owns is reported, with the nearest name.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Exit } from "effect";

import { failure, printed, run, unknownTexts } from "./Cli.test-support.ts";
import { filePlace } from "./SettingGroup.edit.test-support.ts";
import {
  editScenes,
  edited,
  environment,
  faulty,
  FAR,
  FILES,
  type File,
  forms,
  groupsFor,
  HINTED,
  type Hinted,
  hintScenes,
  layout,
  loud,
  NEEDED,
  namesIn,
  needed,
  number,
  places,
  plains,
  Reach,
  ROOT,
  SharedDraw,
  settingsFor,
  shared,
  startOn,
  typo,
  expectedValues,
} from "./SettingGroup.shared.test-support.ts";

const check = { arbitrary: { runs: runsFor({ fast: 25, full: 100 }), size: 100 } };

/** The command's world: both groups of the app, the files, and the environment that sets A's required setting. */
const worldFor = (draw: SharedDraw, texts: Partial<Record<File, string>>) => {
  const names = places(draw.app);
  const { a, b } = groupsFor(draw);

  return {
    app: draw.app,
    groups: [a, b],
    repo: ROOT,
    env: needed(draw),
    files: Object.fromEntries(
      FILES.flatMap((file) => (texts[file] === undefined ? [] : [[names[file].path, texts[file]]])),
    ),
  };
};

// ---------------------------------------------------------------------------------------------
// SH3, a typo is caught by the command, not at a start
// ---------------------------------------------------------------------------------------------

type Typed = "p1" | "p2" | "q";

const TYPED: ReadonlyArray<Typed> = ["p1", "p2", "q"];

// Plants, one at a time on the product, each seen red: (p) build the command's reader with `others: "ignore"`: `list`
// succeeds; (q) drop the two-edit bound in `near`: a far key gets a hint.
it.effect.prop(
  "SH3 a typo is caught by the command, not at a start: for a generated app, with one key one or two edits from B's name or far from every name added to the shared text, both layers start as without it, and `config(app, [A, B])` `list` fails with exactly one `unknown` error at the key's line, its message naming the key and the nearest name when one is within two edits, ending `<app> would not start with these settings.`, and prints nothing; on the text with no such key it succeeds",
  { draw: SharedDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      const reach = new Reach<Typed>(TYPED);
      const { a, b } = groupsFor(draw);
      const names = places(draw.app);
      const aSpecs = settingsFor(draw, "A");
      const bSpecs = settingsFor(draw, "B");

      for (const file of FILES) {
        const clean = shared(draw);
        const fine = yield* run(worldFor(draw, { [file]: clean.text.text }), ["list"]);

        expect(Exit.isSuccess(fine.exit), `the text with no stray key: the command succeeds`).toBe(
          true,
        );

        for (const id of TYPED) {
          const stray =
            id === "q"
              ? { key: FAR, name: `${layout(draw).t0}.${FAR}` }
              : typo(draw, id === "p1" ? 1 : 2);

          const label = `${id} in the ${file} file`;
          const doc = shared(draw, {
            strays: [{ key: stray.key, text: `${stray.key} = ${number(draw, 14)}` }],
          });
          const on = { [file]: doc.text.text };

          // Both layers read the text as they read it without the key.
          for (const [side, group] of [
            ["A", a],
            ["B", b],
          ] as const) {
            const got = yield* startOn(group, {
              texts: on,
              ...(side === "A" ? { env: needed(draw) } : {}),
            });

            expect(got.started, `${label}, ${side} starts: ${got.message}`).toBe(true);

            expect(got.values, `${label}, ${side}'s values`).toEqual(
              expectedValues(
                side === "A" ? aSpecs : bSpecs,
                doc.wrote,
                side === "A" ? NEEDED(draw) : {},
              ),
            );

            expect(got.logs.filter(loud), `${label}, ${side} logs no warning`).toEqual([]);
          }

          const ran = yield* run(worldFor(draw, on), ["list"]);
          const out = failure(ran);
          const line = doc.text.lineAt(stray.key);

          expect(out.reason, `${label}: the reason`).toBe("unknown");
          expect(out.place, `${label}: the place`).toEqual(filePlace(file, names[file].name, line));

          expect(
            unknownTexts(namesIn(draw, file), stray.name).map(
              (text) =>
                `${names[file].name}, line ${line}: ${text}\n  ${draw.app} would not start with these settings.`,
            ),
            `${label}: the message`,
          ).toContain(out.message);

          expect(ran.stdout, `${label}: nothing is printed`).toBe("");
          reach.mark(id);
        }
      }

      reach.done();
    }),
  check,
);

// ---------------------------------------------------------------------------------------------
// SH3b, the hint names only a setting the file may set
// ---------------------------------------------------------------------------------------------

// Plants, one at a time on the product (internal/check.ts, the `near` call in `explain`), each seen red: guess among
// `settings.map` in place of `own.map`, every setting whatever file it may be set in (leak, bound, far); drop `near`'s
// sort, so the first name within two edits is the guess (order); sort it the other way round, so the farthest is (order);
// let the bound be three edits (bound); let it be one edit (leak).
it.effect.prop(
  "SH3b the hint names only a setting the file may set: for a generated app, a key nobody owns that is nearer to a setting of the other file alone than to any the file may set, `config(app, [A, B])` `list` fails `unknown` at the key's line and names the nearest setting the file may set when one is within two edits, and none when none is, never the other file's; of two such names within two edits it names the nearer, whichever is declared first, in one group or in two",
  { draw: SharedDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      const reach = new Reach<Hinted>(HINTED);
      const names = places(draw.app);

      for (const file of FILES) {
        for (const scene of hintScenes(draw, file)) {
          const label = `${scene.id} (${scene.label}) in the ${file} file`;

          const ran = yield* run(
            {
              app: draw.app,
              groups: scene.groups,
              repo: ROOT,
              env: environment(),
              files: { [names[file].path]: scene.text },
            },
            ["list"],
          );

          const out = failure(ran);

          expect(out.reason, `${label}: the reason`).toBe("unknown");
          expect(out.place, `${label}: the place`).toEqual(
            filePlace(file, names[file].name, scene.line),
          );

          expect(out.message, `${label}: the message`).toBe(
            `${names[file].name}, line ${scene.line}: there is no setting ${scene.typed}.${scene.hint === undefined ? "" : ` Did you mean ${scene.hint}?`}\n  ${draw.app} would not start with these settings.`,
          );

          expect(ran.stdout, `${label}: nothing is printed`).toBe("");
          reach.mark(scene.id);
        }
      }

      reach.done();
    }),
  check,
);

// ---------------------------------------------------------------------------------------------
// SH4b, the command edits as the group does
// ---------------------------------------------------------------------------------------------

// Plant, run once on the product and never kept: build the command's reader from the first group only, so it reads B's keys
// as keys no package owns and refuses the edit.
it.effect.prop(
  "SH4b the command edits as the group does: for a generated app, `config(app, [A, B])` `set` and `remove` of a setting of A on a shared text give the new text `SettingGroup.edit(A, text, file)` gives",
  { draw: SharedDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      const { a } = groupsFor(draw);
      const names = places(draw.app);

      for (const scene of editScenes(draw)) {
        for (const file of FILES) {
          for (const kind of scene.moves) {
            const label = `(${scene.id}) ${kind} of ${scene.name} in the ${file} file`;
            const old = scene.doc.text.text;
            const value = number(draw, 20);

            const via = yield* Effect.exit(
              edited(a, old, file, scene.name, kind === "set" ? { kind, value } : { kind }),
            );

            expect(Exit.isSuccess(via), `${label}: the edit in memory succeeds`).toBe(true);

            const command = yield* run(
              worldFor(draw, { [file]: old }),
              kind === "set"
                ? ["set", scene.name, String(value), "--file", file]
                : ["remove", scene.name, "--file", file],
            );

            expect(Exit.isSuccess(command.exit), `${label}: the command succeeds`).toBe(true);
            expect(command.files[names[file].path], `${label}: the command's text`).toBe(
              Exit.isSuccess(via) ? via.value : "",
            );
          }
        }
      }
    }),
  check,
);

// ---------------------------------------------------------------------------------------------
// SH4c, the command's set and remove stay strict
// ---------------------------------------------------------------------------------------------

type Strict = "set" | "remove";

const STRICT: ReadonlyArray<Strict> = ["set", "remove"];

// Plants, one at a time on the product, each seen red: build the command's reader with `others: "ignore"` for the `set` call
// alone, for the `remove` call alone, and for both (Cli.ts): the edit goes through the stray key, and the file changes.
it.effect.prop(
  "SH4c the command's set and remove stay strict: for a generated app, with one key one or two edits from B's name or far from every name in the shared text, `config(app, [A, B])` `set` and `remove` of a setting of A fail with exactly one `unknown` error at the key's line, naming it, leave every file as it was and print nothing; the same calls on the text with no such key succeed",
  { draw: SharedDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      const reach = new Reach<Strict>(STRICT);
      const names = places(draw.app);
      const name = layout(draw).a.shared.name;

      for (const file of FILES) {
        for (const move of STRICT) {
          const args =
            move === "set"
              ? ["set", name, String(number(draw, 20)), "--file", file]
              : ["remove", name, "--file", file];

          const fine = shared(draw, { only: ["b"] });
          const control = yield* run(worldFor(draw, { [file]: fine.text.text }), args);

          expect(
            Exit.isSuccess(control.exit),
            `${move} in the ${file} file with no stray key: the command succeeds`,
          ).toBe(true);

          for (const id of ["p1", "p2", "q"] as const) {
            const stray =
              id === "q"
                ? { key: FAR, name: `${layout(draw).t0}.${FAR}` }
                : typo(draw, id === "p1" ? 1 : 2);

            const label = `${move} with ${id} in the ${file} file`;

            const doc = shared(draw, {
              only: ["b"],
              strays: [{ key: stray.key, text: `${stray.key} = ${number(draw, 14)}` }],
            });

            const ran = yield* run(worldFor(draw, { [file]: doc.text.text }), args);
            const out = failure(ran);

            expect(out.reason, `${label}: the reason`).toBe("unknown");
            expect(out.place, `${label}: the place`).toEqual(
              filePlace(file, names[file].name, doc.text.lineAt(stray.key)),
            );
            expect(out.message, `${label}: the message names the key`).toContain(
              `there is no setting ${stray.name}`,
            );
            expect(ran.files[names[file].path], `${label}: the file is as it was`).toBe(
              doc.text.text,
            );
            expect(ran.stdout, `${label}: nothing is printed`).toBe("");
          }

          reach.mark(move);
        }
      }

      reach.done();
    }),
  check,
);

// ---------------------------------------------------------------------------------------------
// SH2b, the command refuses a plain value where a table of settings belongs
// ---------------------------------------------------------------------------------------------

// Plant, run once on the product and never kept: leave a date as it is where a table belongs, in the strict check
// (internal/check.ts), so the decode takes it for an empty table.
it.effect.prop(
  "SH2b the command refuses a plain value where a table of settings belongs: for a generated app and each plain value the draw makes (a number, a string, a boolean, a float, an array, each form of a TOML date) where A's table belongs, `config(app, [A, B])` `list` fails with exactly one `invalid` error at the key's line, saying it is a table of settings, not a value",
  { draw: SharedDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      const names = places(draw.app);

      for (const file of FILES) {
        for (const plain of plains(draw)) {
          const label = `${plain} in the ${file} file`;
          const one = faulty(draw, "g", file, plain);
          const doc = one.docs[file];

          expect(doc, `${label}: the fault has a text`).toBeDefined();

          const ran = yield* run(worldFor(draw, { [file]: doc?.text.text }), ["list"]);
          const out = failure(ran);

          expect(out.reason, `${label}: the reason`).toBe("invalid");
          expect(out.place, `${label}: the place`).toEqual(
            filePlace(file, names[file].name, doc?.text.lineAt("#g")),
          );
          expect(out.message, `${label}: a table, not a value`).toContain(
            "is a table of settings, not a value.",
          );
          expect(ran.stdout, `${label}: nothing is printed`).toBe("");
        }
      }
    }),
  check,
);

// ---------------------------------------------------------------------------------------------
// SH6b [secrets], the command's failure holds no value under another key
// ---------------------------------------------------------------------------------------------

// Plant, run once on the product and never kept: print the left-out value in the command's `unknown` message.
it.effect.prop(
  "SH6b [secrets] the command's failure holds no value under another key: for a generated secret that is the value of one of B's keys and of one key no group owns, `config(app, [A, B])` `list` fails with `unknown` and the secret appears raw, JSON-escaped or URL-encoded in none of its message, cause, spans, log lines or what it printed",
  { draw: SharedDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      for (const file of FILES) {
        const doc = shared(draw, {
          secret: draw.secret,
          strays: [{ key: FAR, text: `${FAR} = ${JSON.stringify(draw.secret)}` }],
        });

        const ran = yield* run(worldFor(draw, { [file]: doc.text.text }), ["list"]);
        const out = failure(ran);

        expect(out.reason, "the command refuses the key nobody owns").toBe("unknown");

        for (const output of [...printed(ran), out.message, out.printed]) {
          for (const form of forms(draw.secret)) {
            expect(output).not.toContain(form);
          }
        }
      }
    }),
  check,
);
