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
import { runsFor } from "@kampus/vitest";
import { Effect, Exit } from "effect";
import { failure, printed, run, unknownTexts } from "./Cli.test-support.ts";
import { filePlace } from "./SettingGroup.edit.test-support.ts";
import {
  editScenes,
  edited,
  FAR,
  FILES,
  type File,
  forms,
  groupsFor,
  layout,
  loud,
  NEEDED,
  namesIn,
  needed,
  number,
  places,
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

        expect(Exit.isSuccess(fine.exit), `the text with no stray key: the command succeeds`).toBe(true);

        for (const id of TYPED) {
          const stray = id === "q" ? { key: FAR, name: `${layout(draw).t0}.${FAR}` } : typo(draw, id === "p1" ? 1 : 2);

          const label = `${id} in the ${file} file`;
          const doc = shared(draw, { strays: [{ key: stray.key, text: `${stray.key} = ${number(draw, 14)}` }] });
          const on = { [file]: doc.text.text };

          // Both layers read the text as they read it without the key.
          for (const [side, group] of [
            ["A", a],
            ["B", b],
          ] as const) {
            const got = yield* startOn(group, { texts: on, ...(side === "A" ? { env: needed(draw) } : {}) });

            expect(got.started, `${label}, ${side} starts: ${got.message}`).toBe(true);

            expect(got.values, `${label}, ${side}'s values`).toEqual(
              expectedValues(side === "A" ? aSpecs : bSpecs, doc.wrote, side === "A" ? NEEDED(draw) : {}),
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
