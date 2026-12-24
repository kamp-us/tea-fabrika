// Ticket 2057, kalfa/config (new work): SH1 to SH6 of the approved plan (.kalfa/quests/kalfa-config-foreign-keys-PLAN.md),
// for a configuration file that several packages of one app share. SH7 is in internal/check.types.test.ts. Written before
// the code.
//
// What the code does, as these laws hold it to (the plan's "The shape"):
// - A group's start, its edits, its disk set and remove, and its file follower read only the keys on the way to one of
//   the group's own settings, or inside one. Every other key is left out before the strict check runs, so every fault on
//   an own key still stops the start as it did.
// - The `config` command joins every group of the app and keeps the strict check: it is place a key no package owns is
//   caught, with the nearest name.
//
// A shared text is built row by row, and each row has an owner (see SettingGroup.shared.test-support.ts), so the twin of
// a text for one group, with the other group's rows blank, is the same file with the same line numbers. The oracle of each
// law is the draw's own account of what it wrote, and the twin is the second witness.
import { expect, it } from "@effect/vitest";
import * as Diagnostic from "@kalfa/diagnostics/Diagnostic";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Exit, Schema, Scope } from "effect";

import { Setting, SettingGroup } from "./index.ts";
import { filePlace } from "./SettingGroup.edit.test-support.ts";
import {
  bootRunning,
  CLASSES,
  type Class,
  dateForms,
  DEFAULT,
  type Doc,
  edited,
  editScenes,
  environment,
  type File,
  FAULTS,
  FILES,
  FORMS,
  faulty,
  fieldFor,
  flush,
  forms,
  groupsFor,
  layout,
  lineIn,
  loud,
  lull,
  number,
  type Move,
  NEEDED,
  needed,
  onDisk,
  places,
  plains,
  Reach,
  SharedDraw,
  shared,
  settingsFor,
  startOn,
  type Started,
  until,
  updates,
  variable,
  WINDOW_NAME,
  without,
  blanked,
  expectedOrigins,
  expectedValues,
  FAR,
} from "./SettingGroup.shared.test-support.ts";
import { Origin } from "./Sources.ts";

const check = { arbitrary: { runs: runsFor({ fast: 25, full: 100 }), size: 100 } };

// ---------------------------------------------------------------------------------------------
// SH1, two groups share one file
// ---------------------------------------------------------------------------------------------

/** Every text the law starts both groups on: one text for each class alone, class (a) in each form, and one with every class. */
const texts = (draw: SharedDraw): ReadonlyArray<{ readonly id: Class; readonly built: Doc }> => [
  ...FORMS.map((form) => ({ id: "a" as const, built: shared(draw, { only: ["a"], form }) })),
  ...CLASSES.filter((id) => id !== "a").map((id) => ({ id, built: shared(draw, { only: [id] }) })),
  ...FORMS.map((form) => ({ id: "a" as const, built: shared(draw, { form }) })),
];

// Plants, one at a time on the product, each seen red: (a) `keep` only below the top level, top-level keys pass through: A
// refuses B's table; (b) keep a whole table once any path goes through it: A refuses B's key in the shared table; (c)
// `keep` goes one level only: A refuses `x.y.w`; (d) test a path with a plain object index (`tree[key] !== undefined`):
// `constructor` is kept and refused; (e) keep the window's path for every group, as `<app>-version` is kept: A with no live
// setting refuses `config.watch`.
it.effect.prop(
  "SH1 two groups share one file: for a generated app and each class of B's keys among A's, `SettingGroup.layer(A)` and `SettingGroup.layer(B)` each start on the shared text in the repo file and in the user file, each group's values and origins are those the text writes and equal its values on the text with the other group's lines blank, and no warning is logged",
  { draw: SharedDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      const reach = new Reach<Class>(CLASSES);
      const { a, b } = groupsFor(draw);
      const aSpecs = settingsFor(draw, "A");
      const bSpecs = settingsFor(draw, "B");

      for (const { id, built } of texts(draw)) {
        for (const file of FILES) {
          const label = `class (${id}) in the ${file} file`;
          const on = { [file]: built.text.text };

          const one = (side: "A" | "B", got: Started, twin: Started) => {
            const specs = side === "A" ? aSpecs : bSpecs;
            const env = side === "A" ? NEEDED(draw) : {};

            expect(got.started, `${label}, ${side} starts: ${got.message}`).toBe(true);
            expect(got.values, `${label}, ${side}'s values`).toEqual(
              expectedValues(specs, built.wrote, env),
            );

            expect(got.origins, `${label}, ${side}'s origins`).toEqual(
              expectedOrigins(draw, specs, built, file, env, side === "B"),
            );

            expect(
              twin.values,
              `${label}, ${side}'s values on the text with the other's lines blank`,
            ).toEqual(got.values);

            expect(
              twin.origins,
              `${label}, ${side}'s origins on the text with the other's lines blank`,
            ).toEqual(got.origins);

            expect(got.logs.filter(loud), `${label}, ${side} logs no warning`).toEqual([]);
          };

          for (const side of ["A", "B"] as const) {
            const env = side === "A" ? needed(draw) : undefined;
            const group = side === "A" ? a : b;
            const got = yield* startOn(group, { texts: on, ...(env === undefined ? {} : { env }) });

            const twin = yield* startOn(group, {
              texts: { [file]: built.text.twin(side) },
              ...(env === undefined ? {} : { env }),
            });

            one(side, got, twin);
          }

          reach.mark(id);
        }
      }

      reach.done();
    }),
  check,
);

// ---------------------------------------------------------------------------------------------
// SH2, an own fault still stops the start
// ---------------------------------------------------------------------------------------------

const environmentFor = (draw: SharedDraw, one: ReturnType<typeof faulty>) => ({
  ...(one.need ? needed(draw) : environment()),
  ...(one.named ? { [variable(draw.app, layout(draw).a.fileOnly.name)]: "4242" } : {}),
  ...one.vars,
});

/** The values a class writes: class (g) is every plain value the draw makes (a number, a string, a boolean, a float, an array, and each form of a TOML date), class (s) is each form of a date, at the key of a text setting, and every other class writes one fault. */
const written = (
  draw: SharedDraw,
  id: (typeof FAULTS)[number],
): ReadonlyArray<string | undefined> => {
  if (id === "g") {
    return plains(draw);
  }

  return id === "s" ? dateForms(draw) : [undefined];
};

/** The text of each file a fault has. */
const textsFor = (
  one: ReturnType<typeof faulty>,
  take: (doc: Doc) => string,
): Partial<Record<File, string>> =>
  Object.fromEntries(
    FILES.flatMap((file) => (one.docs[file] === undefined ? [] : [[file, take(one.docs[file])]])),
  );

// Ticket 4307. The draw above gives each group settings for both files, so it never made this one: every setting of the
// group belongs to one file, and the other file names the same table for another package.
// Plant: leave a table that nothing of the group is in.
it.effect.each(
  FILES.flatMap((mine) =>
    ["", "[one.two]\n", '[one]\nother = "b"\n', '[one.two]\nother = "b"\n'].map((text) => ({
      mine,
      text,
    })),
  ),
)(
  "SH8 a group whose settings all belong to the $mine file starts when the other file has $text",
  ({ mine, text }) =>
    Effect.gen(function* () {
      const own: Setting.Any[] = [
        Setting.make("one.two.own", Schema.String).pipe(
          Setting.files([mine]),
          Setting.withDefault("a"),
          Setting.withDescription("One of this group."),
        ),
      ];
      const other = mine === "user" ? "repo" : "user";
      const got = yield* startOn(SettingGroup.make("demo", ...own), { texts: { [other]: text } });
      expect(got.message ?? "").toBe("");
      expect(got.started).toBe(true);
    }),
);

// Plants, one at a time on the product, each seen red: (f) in `ignore` mode skip the strict decode and pass the kept
// value on: the hidden bad value starts; (g) `keep` drops a key on the way to a path whose value is not a table: the start
// uses A's default; (h) `keep` goes on into a setting's value and drops the members no path names: the extra member passes;
// (i) build the paths from the settings of the file's scope only: the key is left out and A starts; (j) leave
// `<app>-version` out of the paths: the user file's version is dropped and A starts; (g) again, with the date forms:
// `keep` goes into a date as it goes into a table, and A starts on its defaults; (s) delete `&& path.length > 1` in
// `datesAsText` (internal/document.ts): a date at the key of A's text setting is written as text, which the setting takes,
// and A starts, since a variable sets the setting and the read never decodes the file's date.
it.effect.prop(
  "SH2 an own fault still stops the start: for a generated app, each fault of A's (a value its schema refuses that a stronger source hides, a plain value place its table belongs, a member its value does not name, a setting in a file its scope leaves out, `<app>-version` in the user file, a required setting nothing sets, a variable that names a file-only setting, each form of a TOML date at the key of a text setting that a variable also sets) with B's keys around it makes `SettingGroup.layer(A)` fail with exactly one `SettingsError` of the reason, place and message the same fault has on the text with B's lines blank",
  { draw: SharedDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      const reach = new Reach<(typeof FAULTS)[number]>(FAULTS);
      const { a, b } = groupsFor(draw);
      const names = places(draw.app);

      for (const id of FAULTS) {
        for (const file of FILES) {
          // A bad value hidden by the repo file, and the version, are faults of the user file alone.
          if ((id === "f" || id === "j") && file === "repo") {
            continue;
          }

          for (const plain of written(draw, id)) {
            const label = `fault (${id}${plain === undefined ? "" : ` = ${plain}`}) in the ${file} file`;
            const one = faulty(draw, id, file, plain);
            const env = environmentFor(draw, one);
            const got = yield* startOn(a, { texts: textsFor(one, (doc) => doc.text.text), env });
            const twin = yield* startOn(a, {
              texts: textsFor(one, (doc) => doc.text.twin("A")),
              env,
            });

            expect(got.started, `${label}: A does not start`).toBe(false);
            expect(got.reason, `${label}: the reason`).toBe(one.reason);

            const place =
              one.at !== undefined
                ? filePlace(
                    one.at.file,
                    names[one.at.file].name,
                    one.docs[one.at.file]?.text.lineAt(one.at.key),
                  )
                : one.named
                  ? Diagnostic.Place.cases.environment.make({
                      name: variable(draw.app, layout(draw).a.fileOnly.name),
                    })
                  : filePlace("repo", names.repo.name);

            expect(got.place, `${label}: the place`).toEqual(place);
            expect(twin.reason, `${label}: the reason with B's lines blank`).toBe(got.reason);
            expect(twin.place, `${label}: the place with B's lines blank`).toEqual(got.place);
            expect(twin.message, `${label}: the message with B's lines blank`).toBe(got.message);

            if (id === "g") {
              expect(got.message, `${label}: a table, not a value`).toContain(
                "is a table of settings, not a value.",
              );
            }

            // A date at a text setting's key is that setting's fault, the setting named and its value never.
            if (id === "s") {
              expect(got.message, `${label}: the text setting is named`).toContain(
                layout(draw).a.text.name,
              );
              expect(got.message, `${label}: not a table of settings`).not.toContain(
                "is a table of settings",
              );
            }

            // B reads none of these keys, so it starts on every text that only A's keys are wrong in.
            if (["f", "g", "h", "i", "s"].includes(id)) {
              const other = yield* startOn(b, { texts: textsFor(one, (doc) => doc.text.text) });

              expect(other.started, `${label}: B starts: ${other.message}`).toBe(true);
            }
          }

          reach.mark(id);
        }
      }

      reach.done();
    }),
  check,
);

// ---------------------------------------------------------------------------------------------
// SH4, an edit keeps the others' bytes
// ---------------------------------------------------------------------------------------------

type Edit = "m" | "n" | "o";

const EDITS: ReadonlyArray<Edit> = ["m", "n", "o"];

// Plants, one at a time on the product, each seen red: (m) build `SettingGroup.edit`'s reader with `others: "refuse"`: the
// edit fails `unknown` on B's key; (n) pass the kept document to the format's insert, so the new key goes under a second
// header of its table: the answer is refused `edit`; (o) compute the expected data from the kept value: the table B shares is
// expected gone, and the remove fails `edit`.
it.effect.prop(
  "SH4 an edit keeps the others' bytes: for a generated app, `SettingGroup.edit(A, text, file)` set and remove, `SettingGroup.set` and `SettingGroup.remove` on a disk in memory give the same new text on a shared text (SH4b holds the command to it), with every line that does not name the edited setting as it was, and B's start on the new text gives the values it gave on the old and its origins at the lines they have moved to",
  { draw: SharedDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      const reach = new Reach<Edit>(EDITS);
      const { a, b } = groupsFor(draw);
      const names = places(draw.app);
      const bSpecs = settingsFor(draw, "B");
      const scenes = editScenes(draw);

      for (const scene of scenes) {
        const word = scene.name.split(".").at(-1) ?? scene.name;

        for (const file of FILES) {
          for (const kind of scene.moves) {
            const label = `(${scene.id}) ${kind} of ${scene.name} in the ${file} file`;
            const old = scene.doc.text.text;
            const move: Move = kind === "set" ? { kind, value: number(draw, 20) } : { kind };

            const via = yield* Effect.exit(edited(a, old, file, scene.name, move));
            expect(Exit.isSuccess(via), `${label}: the edit in memory succeeds`).toBe(true);
            const fresh = Exit.isSuccess(via) ? via.value : "";

            const disk = yield* onDisk(a, old, file, scene.name, move);
            expect(Exit.isSuccess(disk.exit), `${label}: the edit on the disk succeeds`).toBe(true);
            expect(disk.text, `${label}: the disk holds the edit's text`).toBe(fresh);

            // Every line that does not name the setting is as it was, byte for byte.
            if (kind === "set") {
              expect(without(fresh, word), `${label}: the other lines`).toBe(without(old, word));
            } else {
              // A remove takes the key out and may leave the line it was on empty: nothing else moves.
              expect(
                [without(old, word), blanked(old, word)],
                `${label}: the other lines`,
              ).toContain(fresh);
            }

            expect(
              lineIn(fresh, word) !== undefined,
              `${label}: the key is there exactly when it was set`,
            ).toBe(kind === "set");

            // A reads the new value, or its default, and B reads what it read, its keys at the lines they moved to.
            const after = yield* startOn(a, { texts: { [file]: fresh }, env: needed(draw) });
            expect(after.started, `${label}: A starts on the new text: ${after.message}`).toBe(
              true,
            );

            expect(after.values[fieldFor(scene.name)], `${label}: A's value`).toBe(
              move.kind === "set" ? move.value : DEFAULT,
            );

            const before = yield* startOn(b, { texts: { [file]: old } });
            const now = yield* startOn(b, { texts: { [file]: fresh } });

            expect(now.started, `${label}: B starts on the new text: ${now.message}`).toBe(true);
            expect(now.values, `${label}: B's values`).toEqual(before.values);

            expect(now.origins, `${label}: B's origins`).toEqual(
              Object.fromEntries(
                [...bSpecs, { name: WINDOW_NAME }].map((spec) => {
                  const key = spec.name.split(".").at(-1) ?? spec.name;
                  const line = lineIn(fresh, key);

                  return [
                    spec.name,
                    scene.doc.wrote[spec.name] === undefined || line === undefined
                      ? Origin.cases.default.make({})
                      : Origin.cases.file.make({ file: names[file].name, line }),
                  ];
                }),
              ),
            );
          }
        }

        reach.mark(scene.id);
      }

      reach.done();
    }),
  check,
);

// ---------------------------------------------------------------------------------------------
// SH5, the follower ignores the others' keys
// ---------------------------------------------------------------------------------------------

type Moved = "change" | "add" | "remove" | "own";

const MOVED: ReadonlyArray<Moved> = ["change", "add", "remove", "own"];

// Plants: build the follower's `Setup` with `others: "refuse"` in `take` (internal/follow.ts): each of B's changes is
// refused with a warning; take out `Stream.changesWith(same)` in `typed` (SettingGroup.ts): each of B's changes gives a
// snapshot whose digest settles late, which only the real wait of `lull` lets a check see.
it.effect.prop(
  "SH5 the follower ignores the others' keys: for a generated app, A runs with a live setting on a shared text; a change, an addition and a removal of B's keys are taken with no warning, no refused update, and nothing new published; then a change to A's live key is published once",
  { draw: SharedDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      const reach = new Reach<Moved>(MOVED);
      const { a } = groupsFor(draw, true);
      const { a: an, b: bn } = layout(draw);

      for (const file of FILES) {
        const base = shared(draw, { only: ["b", "c", "d"], live: true });
        const site = places(draw.app)[file];
        const was = base.wrote[an.live.name];
        const sharedWord = bn.shared.name.split(".").at(-1) ?? "";
        const liveWord = an.live.name.split(".").at(-1) ?? "";
        const textWord = bn.text.name.split(".").at(-1) ?? "";
        const old = base.text.text;

        const bumped = (text: string, word: string, value: number) =>
          text
            .split("\n")
            .map((line) =>
              new RegExp(`^\\s*${word}\\s*=`, "u").test(line) ? `${word} = ${value}` : line,
            )
            .join("\n");

        // Only B's rows move, and none above A's, so no line of A's moves: its origins and values stay as they were.
        const moved = bumped(old, sharedWord, number(draw, 0) + 1);
        const added = `${moved}[${bn.text.name.split(".").slice(0, -1).join(".")}]\n${textWord} = "added"\n`;
        const changed = added.replace('"added"', '"changed"');

        const steps = [
          ["change", moved],
          ["add", added],
          ["change", changed],
          ["remove", moved],
        ] as const;

        const running = yield* bootRunning(
          a,
          { texts: { [file]: old }, env: needed(draw) },
          fieldFor(an.live.name),
        );

        expect(running.changes, `the first value of A's live key`).toEqual([was]);
        expect(running.snapshots, `the first snapshot`).toHaveLength(1);

        for (const [id, text] of steps) {
          const before = updates(running).length;

          yield* running.disk.write(site.path, text);
          yield* flush(running.disk);
          // A late snapshot (its digest settles on the platform's crypto) gets real time to show before a check says none came.
          yield* lull;

          const label = `${id} of B's keys in the ${file} file`;

          expect(updates(running).length, `${label}: the follower took the change`).toBeGreaterThan(
            before,
          );

          expect(
            updates(running).map((span) => span.attributes.get("kalfa.config.refused")),
            `${label}: no update is refused`,
          ).not.toContain(true);

          expect(running.logs.filter(loud), `${label}: no warning is logged`).toEqual([]);
          expect(running.changes, `${label}: A's live value publishes nothing new`).toEqual([was]);
          expect(running.snapshots, `${label}: no new snapshot`).toHaveLength(1);
          reach.mark(id);
        }

        // Then A's own live key changes beside B's keys: published once.
        yield* running.disk.write(site.path, bumped(moved, liveWord, number(draw, 12) + 1));
        yield* flush(running.disk);
        yield* until(() => running.snapshots.length >= 2);
        yield* lull;

        expect(running.changes, `A's live key changed: published once`).toEqual([
          was,
          number(draw, 12) + 1,
        ]);
        expect(running.snapshots, `A's live key changed: one new snapshot`).toHaveLength(2);
        reach.mark("own");
        yield* Scope.close(running.scope, Exit.void);
      }

      reach.done();
    }),
  check,
);

// ---------------------------------------------------------------------------------------------
// SH6 [secrets], a value under another key stays out
// ---------------------------------------------------------------------------------------------

// Plant, run once on the product and never kept: log each key a start leaves out with its value at debug, so the secret
// shows in a log line. SH6b holds the command's failure to the same.
it.effect.prop(
  "SH6 [secrets] a value under another key stays out: for a generated secret that is the value of one of B's keys and of one key no group owns, it appears raw, JSON-escaped or URL-encoded in none of A's values, origins and first snapshot, nor in any span or log line of A's start",
  { draw: SharedDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      const { a } = groupsFor(draw);

      for (const file of FILES) {
        const doc = shared(draw, {
          secret: draw.secret,
          strays: [{ key: FAR, text: `${FAR} = ${JSON.stringify(draw.secret)}` }],
        });

        const got = yield* startOn(a, { texts: { [file]: doc.text.text }, env: needed(draw) });

        expect(got.started, `A starts: ${got.message}`).toBe(true);

        const outputs = [
          JSON.stringify(got.values),
          JSON.stringify(got.origins),
          got.snapshot,
          ...got.logs.map((line) => line.raw),
          ...got.spans.flatMap((span) => [
            span.name,
            ...[...span.attributes.entries()].map(([key, held]) => `${key}=${String(held)}`),
          ]),
        ];

        for (const output of outputs) {
          for (const form of forms(draw.secret)) {
            expect(output).not.toContain(form);
          }
        }
      }
    }),
  check,
);
