// What `/etc/config` answers comes from the project alone (ticket 3831). Each law reads through the real settings package, from stand-in files and
// a stand-in environment. The expected value and source are written here, never taken from the code.
import { readFileSync } from "node:fs";

import { expect, it } from "@effect/vitest";
import { inspectScript } from "@kalfa/fabsh";
import { ProjectId } from "@kalfa/identity";
import { defaults, EntryId, Ledger, Revision } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { openStartup, prepareStartup, StartupHost } from "@kalfa/os/startup";
import { ProgramVersion } from "@kalfa/os/version";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  ConfigProvider,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  PlatformError,
  Schema,
  Stream,
} from "effect";

import { declaration } from "./config.fab.ts";
import { answers } from "./settings.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 30, full: 100 }) } };
const version = ProgramVersion.make("a".repeat(64));
const project = "/p/.kalfa/kalfa.toml";
const table = (seconds: number | string) => `[delivery]\nreview-max-age = "${seconds}"\n`;
const variable = "KALFA_DELIVERY_REVIEW_MAX_AGE";

/** Read the answers from these files and this environment. `opened` lists every file that was asked for. */
const read = (
  files: Readonly<Record<string, string>>,
  env: Record<string, string>,
  flag?: string,
) => {
  const opened: string[] = [];
  const open = (path: string) => {
    opened.push(path);
    const text = files[path];
    return text === undefined
      ? Effect.fail(
          PlatformError.systemError({ _tag: "NotFound", module: "FileSystem", method: "open" }),
        )
      : Effect.succeed(text);
  };
  const loaded = answers({
    repo: "/p",
    version,
    ...(flag !== undefined && { flags: { "delivery.review-max-age": Option.some(flag) } }),
  }).pipe(
    Effect.provide(Layer.merge(FileSystem.layerNoop({ readFileString: open }), Path.layer)),
    Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env })),
  );
  return { opened, loaded };
};
const answer = (seconds: number, source: string) => [
  {
    program: "/etc/config",
    operation: "reviewMaxAge",
    version,
    answer: { _tag: "Millis", value: seconds * 1000 },
    source,
  },
];

const personal = {
  absent: undefined,
  valid: "",
  conflicting: table("7 seconds"),
  broken: "[delivery\nreview-max-age = ",
} as const;
const Seconds = Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9999 })));

// D8. Plant: give the settings package the environment as it is, and every personal file but the absent one is red.
it.effect.prop(
  "D8 property: the answer comes from the first of start flag, project environment, project file and declared default, whatever the person's own file says and wherever it is",
  {
    flag: Seconds,
    environment: Seconds,
    file: Seconds,
    given: Arbitrary.schema(
      Schema.Struct({ flag: Schema.Boolean, environment: Schema.Boolean, file: Schema.Boolean }),
    ),
  },
  ({ given, ...seconds }) =>
    Effect.forEach(
      Object.entries(personal).flatMap(([kind, text]) =>
        (["HOME", "KALFA_HOME"] as const).map((home) => ({ kind, text, home })),
      ),
      ({ kind, text, home }) =>
        Effect.gen(function* () {
          const place = home === "HOME" ? "/me/.kalfa/kalfa.toml" : "/me/kalfa.toml";
          const { opened, loaded } = read(
            {
              ...(given.file && { [project]: table(seconds.file + " seconds") }),
              ...(text !== undefined && { [place]: text }),
            },
            {
              [home]: "/me",
              ...(given.environment && { [variable]: seconds.environment + " seconds" }),
            },
            given.flag ? seconds.flag + " seconds" : undefined,
          );
          const expected = given.flag
            ? answer(seconds.flag, "start flag")
            : given.environment
              ? answer(seconds.environment, "project environment")
              : given.file
                ? answer(seconds.file, "project file")
                : answer(300, "declared default");
          expect(yield* loaded, kind + " " + home).toEqual(expected);
          expect(opened, kind + " " + home).not.toContain(place);
        }),
      { discard: true },
    ),
  depth,
);

it.effect(
  "D8 scenario: a project file that cannot be read as settings is refused before it is accepted, so the last good answers stay",
  () =>
    Effect.gen(function* () {
      const ledger = yield* Ledger.pipe(Effect.provide(Memory.layer(defaults, [])));
      const p = yield* openStartup.pipe(
        Effect.provideService(StartupHost, {
          computer: {
            _tag: "project",
            project: ProjectId.make("p1"),
            place: Process.Place.make("c1"),
          },
          root: Process.Id.make(crypto.randomUUID()),
          ledger,
          installation: yield* prepareStartup({
            packs: [],
            changes: [],
            direct: [],
            restart: ProcessLedger.restartAfter([]),
          }),
          registry: () => Effect.succeed({} as never),
          contracts: new Map(),
          available: () => true,
          authorize: () => true,
          grants: () => true,
          supply: () => undefined,
        }),
      );
      const accept = (request: string, text: string) =>
        Effect.flatMap(read({ [project]: text }, {}).loaded, (loaded) =>
          p.deploy({
            request: EntryId.make(request),
            deploy: request,
            source: "",
            answers: loaded,
          }),
        );
      yield* accept("good", table("30 seconds"));
      for (const [i, bad] of [
        table("30"),
        table("0 seconds"),
        "[delivery]\nreview-max-age = 30\n",
        personal.broken,
      ].entries()) {
        const refused = yield* Effect.flip(accept("bad" + i, bad));
        expect(refused._tag, bad).toBe("SettingsError");
      }
      const rows = yield* Stream.runCollect(ledger.read("os/startup", Revision.make(0)));
      expect(rows.filter((row) => row.type === "activated").map((row) => row.body)).toMatchObject([
        { record: { file: { request: "good" }, answers: answer(30, "project file") } },
      ]);
    }).pipe(Effect.scoped),
);

it.effect("D8 vector: this project's file says five minutes", () =>
  Effect.gen(function* () {
    const text = readFileSync(new URL("../kalfa.toml", import.meta.url), "utf8");
    expect(text).toContain(`[delivery]`);
    expect(yield* read({ [project]: text }, {}).loaded).toEqual(answer(300, "project file"));
  }),
);

it("D8 scenario: a script can leave its review age to this project's `@config`", () => {
  const review = Program.make("review", {
    args: { age: Program.Schema.Duration },
    inputs: {},
    events: {},
    outputs: {},
    startup: { actions: [] },
    needs: [],
  });
  const inspected = inspectScript({
    name: "land",
    source:
      "use @config\nfrom . use review\nargs --reviewMaxAge = @config.reviewMaxAge\nreview --age $reviewMaxAge",
    handle: { path: "/packs/example/land", revision: "r1" },
    programs: new Map([
      [
        "review",
        {
          declaration: review,
          version: "1",
          room: "sample",
          registration: "/packs/example/review",
        },
      ],
    ]),
    actors: new Map([
      ["config", { declaration, version, room: "etc", registration: "/etc/config" }],
    ]),
  });
  expect(inspected).toMatchObject({
    _tag: "Success",
    success: {
      defaults: [{ arg: "reviewMaxAge", role: "config", operation: "reviewMaxAge", version }],
    },
  });
});
