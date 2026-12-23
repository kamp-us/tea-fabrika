// Ticket 4371 on an opened project: real SQLite, a real `kalfa.toml`, and the project's own `/etc/config`. C4 and C6, without a script:
// a start file cannot start a pack's scripts yet.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { EntryId, type Ledger } from "@kalfa/ledger";
import { ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Context, Effect, Schema } from "effect";

import { repository } from "./AccessFile.test-support.ts";
import * as config from "./fixtures/config.fab.ts";
import { configOf } from "./fixtures/config.ts";
import { fileOf, seed } from "./node.test-support.ts";
import { Computer, openWith } from "./node.ts";
import { native, version } from "./Pack.test-support.ts";
import { prepare, withoutActions } from "./Project.ts";
import type { ProjectPlace } from "./ProjectSetup.ts";
import { read } from "./Send.test-support.ts";
import { draws, fixture } from "./Tree.test-support.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 25 }) }, timeout: 60_000 };
const seconds = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
/** Two values that no other draw of a run has, and neither is the declared default of 5 minutes. */
const values = { first: seconds(1, 99), second: seconds(100, 199) };
const configVersion = version(7);

/** A project's history on disk, with its programs in its tree. Its own config, or a pack that brings one which nobody accepted. */
const lab = Effect.fnUntraced(function* (draw: Parameters<typeof fixture>[0], own: boolean) {
  const f = yield* fixture(draw);
  const file = yield* fileOf;
  const folder = dirname(file);
  const computer = Computer.cases.project.make({ project: f.project, place: f.computer });
  const place: ProjectPlace = {
    project: f.project,
    computer: f.computer,
    repository,
    settings: folder,
    git: join(folder, "repository.git"),
  };
  /** The project's own `kalfa.toml`, as `project configure` leaves it. */
  const set = (age: number) =>
    Effect.promise(async () => {
      await mkdir(join(folder, ".kalfa"), { recursive: true });
      await writeFile(
        join(folder, ".kalfa", "kalfa.toml"),
        `[delivery]\nreview-max-age = "${age} seconds"\n`,
      );
    });
  const loaded = yield* prepare<ProjectPlace>(
    {
      packs: own
        ? []
        : [
            {
              name: "sample",
              files: [native("config", { ...config }, configVersion)],
              documents: [],
            },
          ],
      hosts: [],
      ...(own && {
        config: configOf({
          version: configVersion,
          load: Effect.succeed({ ...config, version: configVersion }),
        }),
      }),
    },
    { restart: ProcessLedger.restartAfter([10]) },
  );
  // A project is opened once before it has members, which gives it its root.
  yield* openWith({ file, computer, programs: [], senders: [f.host] }, () =>
    Effect.succeed(Context.empty()),
  ).pipe(Effect.scoped);
  for (const change of loaded.changes) yield* f.change(change);
  yield* seed(file, f.ledger);
  const source = `from ${own ? "." : "/packs/sample"} use config\nsummon config as config`;
  /** Opens the project and hands its start file over with its settings, as `project serve` does. */
  const opened = Effect.gen(function* () {
    let ledger: Ledger["Service"] | undefined;
    const answers = yield* loaded.answers(place);
    const { startup } = yield* openWith(
      {
        file,
        computer,
        programs: [],
        senders: [f.host],
        startup: { installation: loaded.installation, grants: withoutActions },
      },
      (host) => {
        ledger = host.ledger;
        return Effect.succeed(Context.empty());
      },
    );
    const reports = yield* startup!.deploySource(source, answers);
    /** What each accepted start file was saved with, in order. */
    const saved = Effect.map(read(ledger!, "os/startup"), (rows) =>
      rows.flatMap(({ type, body }) => (type === "activated" ? [body] : [])),
    );
    return { startup: startup!, answers, saved, statuses: reports.map(({ status }) => status) };
  });
  return { set, opened, source, answers: loaded.answers(place) };
});
const answered = (age: number) => [
  {
    program: "/etc/config",
    operation: "reviewMaxAge",
    version: configVersion,
    answer: { _tag: "Millis", value: age * 1000 },
    source: "project file",
  },
];

// C4. Plant: hand over an empty list of answers.
it.live.prop(
  "C4 property: an app without a config accepts no settings with its start file, whatever kalfa.toml says",
  { ...draws, ...values },
  ({ first, second: _second, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, false);
      yield* f.set(first);
      const { answers, saved, statuses } = yield* f.opened;
      expect([answers, statuses]).toEqual([undefined, ["started"]]);
      const [activated, ...rest] = yield* saved;
      expect(rest).toEqual([]);
      expect(activated).toHaveProperty("record.file.source", f.source);
      expect(activated).not.toHaveProperty("record.answers");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

// C6. Plants: read the settings once and keep them; hand over none; accept other settings for a request that is saved.
it.live.prop(
  "C6 property: each open accepts the project's own values with its start file, the same ones from the same files and the new one after a change, and an accepted request cannot change its settings",
  { ...draws, ...values },
  ({ first, second, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, true);
      yield* f.set(first);
      const ages = [first, first, second];
      for (const [open, age] of ages.entries()) {
        yield* f.set(age);
        yield* Effect.gen(function* () {
          const { startup, answers, saved, statuses } = yield* f.opened;
          expect(statuses).toEqual([open ? "running" : "started"]);
          const accepted = (yield* saved).map((body) => ({ body }));
          expect(accepted).toMatchObject(
            ages
              .slice(0, open + 1)
              .map((age) => ({ body: { record: { answers: answered(age) } } })),
          );
          if (open < ages.length - 1) return;
          const file = { request: EntryId.make("again"), deploy: "again", source: f.source };
          const once = yield* startup.deploy({ ...file, answers: answers! });
          yield* f.set(first);
          const changed = yield* f.answers;
          expect(changed).toEqual(answered(first));
          const error = yield* Effect.flip(startup.deploy({ ...file, answers: changed! }));
          expect(error).toMatchObject({ reason: "conflict" });
          expect(yield* startup.deploy({ ...file, answers: answers! })).toEqual(once);
          // The refused one left nothing: the request still holds the settings it was accepted with.
          expect((yield* saved).slice(ages.length)).toMatchObject([
            { record: { answers: answered(second) } },
          ]);
        }).pipe(Effect.scoped);
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
