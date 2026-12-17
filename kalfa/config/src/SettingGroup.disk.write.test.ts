// Ticket 1843, slice 3, kalfa/config (new work): D1, D6, D7 and D8 of the approved plan (.kalfa/quests/kalfa-config-edit-PLAN.md,
// with its Amendment 1), for the disk calls `SettingGroup.set` and `SettingGroup.remove` (SettingGroup.ts), read through
// the package's root entry (index.ts). Written before the code.
// The disk laws run in four files by law group, so each runs in its own worker (ticket 2811): write (D1, D6, D7, D8),
// rename (D4), faults (D3, D9) and refused (D2, D5, D10, D11). What a disk call does, as these laws hold it to, and the
// classes they draw are in SettingGroup.disk.test-support.ts. Each law names its plant: break one thing in the code, run
// the law, see it red, undo it.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import {
  accepted,
  asWas,
  cases,
  changing,
  check,
  DiskDraw,
  done,
  dotfile,
  held,
  label,
  PARTS,
  place,
  placeFor,
  renames,
  run,
  seedFor,
  type Seen,
  type Site,
  siteFor,
  third,
  USER_PLACES,
  writes,
} from "./SettingGroup.disk.test-support.ts";
import {
  doRemove,
  doSet,
  forms,
  groupFor,
  hiding,
  mustText,
  positions,
  Reach,
  targetSetting,
  unchanged,
} from "./SettingGroup.edit.test-support.ts";

// ---------------------------------------------------------------------------------------------
// D1, on disk is the edit and one write
// ---------------------------------------------------------------------------------------------

// Plant, run once and never kept: find the user file from `HOME` before `$DEMO_HOME` (in internal/disk.ts, or in
// internal/place.ts where it picks the user's path): a user file at `$DEMO_HOME` is not found, so the set writes a
// second file under `HOME` and the file at `$DEMO_HOME` is as it was, red.
for (const part of PARTS) {
  it.effect.prop(
    "D1 on disk is the edit and one write: a set and a remove leave the file holding what the in-memory edit answers, for the repo file and the user file in both homes" +
      ` (part ${part} of ${PARTS.length})`,
    DiskDraw.fields,
    (draw) =>
      Effect.gen(function* () {
        const reach = new Reach<string>(["u:repo", ...USER_PLACES, "v:file"]);

        for (const [n, { p, value }] of cases(draw).entries()) {
          const at = place(draw, p, p.file, n);
          const group = groupFor(p);
          const setting = targetSetting(p);
          const wanted = mustText(yield* doSet(group, p.located.text, p.file, setting, value));
          const seed = seedFor(at, "file", held(draw, p.located.text));
          const found = yield* run({ group, setting, place: at, seed, op: { kind: "set", value } });

          expect(found.answer, label(p, at)).toEqual(done);
          expect(
            found.after.files,
            `${label(p, at)}: only the file is there, holding the edit's text`,
          ).toEqual({
            [at.path ?? ""]: wanted,
          });
          expect(found.after.folders, `${label(p, at)}: no folder is made`).toEqual(
            found.before.folders,
          );
          reach.mark(`u:${at.site}`, "v:file");
        }

        for (const [n, p] of positions(draw).entries()) {
          const at = place(draw, p, p.file, n + 1);
          const group = groupFor(p);
          const setting = targetSetting(p);
          const wanted = mustText(yield* doRemove(group, p.located.text, p.file, setting));
          const seed = seedFor(at, "file", held(draw, p.located.text));
          const found = yield* run({ group, setting, place: at, seed, op: { kind: "remove" } });

          expect(found.answer, label(p, at, "remove")).toEqual(done);
          expect(
            found.after.files,
            `${label(p, at, "remove")}: only the file is there, holding the edit's text`,
          ).toEqual({
            [at.path ?? ""]: wanted,
          });
          reach.mark(`u:${at.site}`);
        }

        reach.done();
      }),
    third,
  );
}

// ---------------------------------------------------------------------------------------------
// D6, no change writes nothing
// ---------------------------------------------------------------------------------------------

// Plant: rename even when the text did not change (in internal/disk.ts, drop the `next === old` early return): a rename
// is recorded, red.
it.effect.prop(
  "D6 no change writes nothing: a set of the value the file holds, or a remove of a key it lacks, renames nothing and leaves no lock",
  DiskDraw.fields,
  (draw) =>
    Effect.gen(function* () {
      const reach = new Reach<string>(["u:repo", ...USER_PLACES, "v:file"]);

      const sets = unchanged(draw).map((p) => ({ p, op: { kind: "set", value: p.old } as const }));

      const removes = positions(draw).flatMap((p) =>
        p.located.value === undefined ? [{ p, op: { kind: "remove" } as const }] : [],
      );

      for (const [n, { p, op }] of [...sets, ...removes].entries()) {
        const at = place(draw, p, p.file, n);
        const path = at.path ?? "";
        const group = groupFor(p);
        const setting = targetSetting(p);
        const named = label(p, at, op.kind);

        const pure = yield* op.kind === "set"
          ? doSet(group, p.located.text, p.file, setting, op.value)
          : doRemove(group, p.located.text, p.file, setting);

        expect(mustText(pure), `${named}: the in-memory edit changes nothing`).toBe(p.located.text);

        const found = yield* run({
          group,
          setting,
          place: at,
          seed: seedFor(at, "file", held(draw, p.located.text)),
          op,
        });

        expect(found.answer, named).toEqual(done);
        asWas(found, named);
        expect(found.after.files, `${named}: the file is the same bytes`).toEqual({
          [path]: p.located.text,
        });
        expect(writes(found.calls, path), `${named}: the file's own path is not written`).toEqual(
          [],
        );
        reach.mark(`u:${at.site}`, "v:file");
      }

      reach.done();
    }),
  check,
);

// ---------------------------------------------------------------------------------------------
// D7, a link stays a link
// ---------------------------------------------------------------------------------------------

// Plant: lock and rename at the link's own path (in internal/disk.ts, skip the `realPath` call and use the file's path):
// the link becomes a plain file, red.
for (const part of PARTS) {
  it.effect.prop(
    "D7 a link stays a link: when the file's path is a link the new text lands at its target, the link is never written or renamed over, and the lock sits beside the target" +
      ` (part ${part} of ${PARTS.length})`,
    DiskDraw.fields,
    (draw) =>
      Effect.gen(function* () {
        const reach = new Reach<string>(["u:repo", ...USER_PLACES, "v:link"]);

        const sets = changing(draw).map(({ p, value }) => ({
          p,
          op: { kind: "set", value } as const,
        }));
        const removes = positions(draw).map((p) => ({ p, op: { kind: "remove" } as const }));

        for (const [n, { p, op }] of [...sets, ...removes].entries()) {
          const at = place(draw, p, p.file, n);
          const path = at.path ?? "";
          const target = dotfile(at, draw.disk.dots);
          const group = groupFor(p);
          const setting = targetSetting(p);
          const named = label(p, at, op.kind);

          const pure = yield* op.kind === "set"
            ? doSet(group, p.located.text, p.file, setting, op.value)
            : doRemove(group, p.located.text, p.file, setting);

          const wanted = mustText(pure);

          const found = yield* run({
            group,
            setting,
            place: at,
            seed: seedFor(at, "link", held(draw, p.located.text)),
            op,
          });

          expect(found.answer, named).toEqual(done);
          expect(found.after.links, `${named}: the link still points to its target`).toEqual({
            [path]: target,
          });
          expect(
            found.after.files,
            `${named}: the target holds the edit's text, and no lock is left`,
          ).toEqual({
            [target]: wanted,
          });

          // The link's own path and the lock beside it are never touched; the lock sits beside the target.
          expect(writes(found.calls, path), `${named}: the link is not written`).toEqual([]);
          expect(writes(found.calls, `${path}.lock`), `${named}: no lock beside the link`).toEqual(
            [],
          );

          expect(
            renames(found.calls)
              .flat()
              .filter((to) => to === path || to === `${path}.lock`),
            `${named}: the link is not renamed over`,
          ).toEqual([]);

          if (wanted !== p.located.text) {
            expect(
              renames(found.calls),
              `${named}: the lock beside the target goes over the target`,
            ).toEqual([[`${target}.lock`, target]]);
            expect(
              writes(found.calls, `${target}.lock`).length,
              `${named}: the lock beside the target is written`,
            ).toBeGreaterThan(0);
          }

          reach.mark(`u:${at.site}`, "v:link");
        }

        reach.done();
      }),
    third,
  );
}

// ---------------------------------------------------------------------------------------------
// D8, the span
// ---------------------------------------------------------------------------------------------

/** What a span, a log line and the answer can print, as lines of text. */
const printed = (seen: Seen) => [
  ...seen.logs,
  ...seen.spans.flatMap((span) => [
    span.name,
    ...[...span.attributes.entries()].map(([key, value]) => `${key}=${String(value)}`),
    ...span.events.flatMap(([name, , attributes]) => [
      name,
      ...Object.entries(attributes).map(([key, value]) => `${key}=${String(value)}`),
    ]),
  ]),
  ...(seen.answer._tag === "failed" ? [seen.answer.printed] : []),
];

// Plants: put the new text in a span attribute (in internal/disk.ts, annotate the span with the text): the secret is in
// an attribute, red; leave `kalfa.config.changed` out of the span: red.
it.effect.prop(
  "D8 [secrets] the span: each disk call ends one span, `config.set` or `config.remove`, with the app, the setting's name, the file and whether it changed, and no attribute, event or log line holds a secret value or the file's text",
  DiskDraw.fields,
  (draw) =>
    Effect.gen(function* () {
      const reach = new Reach<string>(["u:repo", ...USER_PLACES]);
      const secret = draw.secret;

      const refusals = hiding(draw).map((h, n) => ({
        name: h.name,
        group: h.group,
        setting: h.target,
        // A refusal is about one file, the one its text and scope make it for.
        wheres: [siteFor(draw, h.file, n)],
        text: h.text,
        op: { kind: "set", value: h.value } as const,
        changed: undefined,
      }));

      // The secret accepted and written, written again as it is, and taken out. The file's own text holds it in a comment.
      const everywhere: ReadonlyArray<Site> = ["repo", "demo-home", "home"];
      const own = { ...accepted(draw), wheres: everywhere };

      const quoted = JSON.stringify(secret);
      const note = `# note ${secret}\n[${own.table}]\n`;
      const kept = `${note}secret = ${quoted}\nother = 7\n`;

      const scenes = [
        ...refusals,
        {
          ...own,
          name: "accepted",
          text: `${note}secret = "old"\nother = 7\n`,
          op: { kind: "set", value: secret } as const,
          changed: true,
        },
        {
          ...own,
          name: "same",
          text: kept,
          op: { kind: "set", value: secret } as const,
          changed: false,
        },
        { ...own, name: "removed", text: kept, op: { kind: "remove" } as const, changed: true },
      ];

      for (const [s, home] of scenes.flatMap((scene) =>
        scene.wheres.map((at) => [scene, at] as const),
      )) {
        const at = placeFor(draw.app, home, draw.disk.moved);
        const seed = seedFor(at, "file", held(draw, s.text));
        const found = yield* run({ group: s.group, setting: s.setting, place: at, seed, op: s.op });
        const named = `${s.name} in ${at.site}`;

        const spans = found.spans.filter((span) => span.name.startsWith("config."));

        expect(
          spans.map((span) => span.name),
          `${named}: one span`,
        ).toEqual([`config.${s.op.kind}`]);
        expect(spans[0]?.attributes.get("kalfa.config.app"), `${named}: the app`).toBe(draw.app);
        expect(spans[0]?.attributes.get("kalfa.config.setting"), `${named}: the setting`).toBe(
          s.setting.name,
        );
        expect(spans[0]?.attributes.get("kalfa.config.file"), `${named}: the file`).toBe(at.file);

        if (s.changed === undefined) {
          expect(found.answer._tag, `${named}: a refusal`).toBe("failed");
          expect(
            spans[0]?.attributes.get("kalfa.config.changed"),
            `${named}: a refusal is not a change`,
          ).not.toBe(true);
        } else {
          expect(found.answer, named).toEqual(done);
          expect(
            spans[0]?.attributes.get("kalfa.config.changed"),
            `${named}: whether the text changed`,
          ).toBe(s.changed);
        }

        for (const output of printed(found)) {
          for (const form of forms(secret)) {
            expect(output, `${named}: no output holds the secret`).not.toContain(form);
          }
        }

        reach.mark(`u:${at.site}`);
      }

      reach.done();
    }),
  check,
);
