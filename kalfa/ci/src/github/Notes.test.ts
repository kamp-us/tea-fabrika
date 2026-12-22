// GL6: why a build of GitHub's failed, as the host keeps it: each failed job, its failed step, and GitHub's notes or the end of the job's log.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Context, Effect, Layer, Option } from "effect";

import { between, HEX, LOWER, pick, text } from "../BuildHost.test-support.ts";
import { BuildHost } from "../BuildHost.ts";
import { Builds } from "../index.ts";
import {
  ASKED,
  POLL,
  proof,
  READ_TROUBLES,
  seatOf,
} from "./GitHubBuildHost.project.test-support.ts";
import {
  buildAt,
  ciBranch,
  commitAt,
  StandIn,
  standInLayer,
  type StandJob,
} from "./GitHubBuildHost.test-support.ts";
import * as Routes from "./Routes.ts";

const GENERIC = "Process completed with exit code 1.";
const bytes = (value: string) => new TextEncoder().encode(value).length;

it.effect.prop(
  "GL6 a failed job's log names each failed job of the run and its step, with GitHub's notes or the end of the job's own log, only from failed jobs and within ci.github.log-bytes, and what cannot be read changes no verdict",
  {
    pool: text(HEX, 40, 40),
    word: text(LOWER, 1, 12),
    bound: pick([1, 40, 200, 1000, 100_000]),
    jobs: Arbitrary.array(
      Arbitrary.all({
        conclusion: pick(["failure", "failure", "success", "skipped"]),
        notes: between(0, 3),
        generic: pick([true, false]),
        log: pick(["none", "short", "long"]),
        filler: pick(["x", "é", "字", "\u{1F600}"]),
      }),
      { minLength: 0, maxLength: 4 },
    ),
    required: pick(["failure", "success"]),
    // A log is plain text, so no log can be garbled.
    trouble: pick(READ_TROUBLES.filter(({ kind }) => kind !== "garbled")),
    broken: pick(["nothing", "notes", "logs"]),
  },
  (drawn) =>
    Effect.gen(function* () {
      const commit = commitAt(drawn.pool, 1);
      const world = yield* Layer.build(
        standInLayer({ held: [commit], poll: POLL, startAs: "in_progress" }),
      );
      const standIn = Context.get(world, StandIn);
      const context = yield* proof(standIn.github, { logBytes: drawn.bound });
      const work = seatOf(buildAt(drawn.word, 1), commit);
      yield* Context.get(context, BuildHost).start(work.build, work.commit, work.jobs);

      const lines = { none: 0, short: 2, long: 400 } as const;
      const made = drawn.jobs.map((each, index) => {
        const name = `tests ${index}`;
        const log = Array.from(
          { length: lines[each.log as keyof typeof lines] },
          (_, line) => `${name} said ${line} ${each.filler.repeat(20)}`,
        );
        const notes = Array.from({ length: each.notes }, (_, line) => ({
          message: `${name} note ${line} ${each.filler}`,
          annotation_level: "failure" as const,
          path: `src/${name}.ts`,
          start_line: line + 1,
        }));
        const job: StandJob = {
          name,
          conclusion: each.conclusion,
          failedStep: each.conclusion === "failure",
          notes: [
            { message: `${name} warned`, annotation_level: "warning", path: "a", start_line: 1 },
            ...notes,
            ...(each.generic ? [GENERIC] : []),
          ],
          // GitHub writes the time before each line it kept.
          ...(log.length === 0
            ? {}
            : { log: log.map((line) => `2026-12-22T07:00:00.1234567Z ${line}\n`).join("") }),
        };
        return { name, job, notes, log };
      });
      const required: StandJob = {
        name: "ci-required",
        conclusion: drawn.required,
        failedStep: drawn.required === "failure",
        notes: [GENERIC],
        log: `ci-required said so\n`,
      };
      yield* standIn.move(ciBranch(work.build), "completed", {
        conclusion: drawn.required,
        jobs: [...made.map(({ job }) => job), { name: "extra", conclusion: "success" }, required],
      });
      if (drawn.broken === "notes")
        yield* standIn.fail(Routes.ListAnnotations.route, drawn.trouble, 1000);
      if (drawn.broken === "logs") yield* standIn.fail(Routes.JobLog.route, drawn.trouble, 1000);

      const builds = Context.get(context, Builds.Builds);
      const proved = Option.getOrThrow(yield* builds.read(work));
      expect(proved.outcomes, "the outcomes say what GitHub said, whatever else is lost").toEqual({
        "ci-required": { _tag: "Concluded", conclusion: drawn.required },
        extra: { _tag: "Concluded", conclusion: "success" },
      });
      expect(proved.state).toMatchObject({
        _tag: "HostEnded",
        jobs: {
          "ci-required": drawn.required === "failure" ? "failed" : "passed",
          extra: "passed",
        },
      });
      const logs = proved.logs ?? {};
      if (drawn.required === "success") {
        expect(logs, "a build that passed needs no why").toEqual({});
        return;
      }
      expect(Object.keys(logs).filter((name) => name !== ASKED[0])).toEqual([]);
      const why = logs[ASKED[0]] ?? "";
      expect(bytes(why), "within the bound").toBeLessThanOrEqual(drawn.bound);
      expect(why.includes("\uFFFD"), "no character is cut in two").toBe(false);

      const failed = [
        ...made.filter(({ job }) => job.conclusion === "failure"),
        { name: "ci-required", notes: [], log: ["ci-required said so"] },
      ];
      for (const { name } of made.filter(({ job }) => job.conclusion !== "failure"))
        expect(why.includes(name), `nothing of ${name}, which did not fail`).toBe(false);
      expect(why.includes("warned"), "no warning").toBe(false);
      const whole = failed
        .map(({ name, notes, log }) =>
          [
            `${name}, step step 1`,
            ...(notes.length > 0 && drawn.broken !== "notes"
              ? notes.map((note) => `${note.path}:${note.start_line} ${note.message}`)
              : drawn.broken === "logs"
                ? []
                : log),
          ].join("\n"),
        )
        .join("\n");
      if (bytes(whole) <= drawn.bound) expect(why, "all of it, when it fits").toBe(whole);
      else {
        const known = new Set(whole.split("\n"));
        const strange = why.split("\n").filter((line) => !known.has(line));
        // A cut line is the end of a log line, or the start of a note or a title.
        for (const line of strange)
          expect(
            [...known].some((full) => full.startsWith(line) || full.endsWith(line)),
            `"${line}" is part of what a failed job said`,
          ).toBe(true);
        if (drawn.bound >= 200) {
          for (const { name } of failed) expect(why, "each failed job is named").toContain(name);
          for (const { notes, log } of failed)
            if (
              log.length === 400 &&
              (notes.length === 0 || drawn.broken === "notes") &&
              drawn.broken !== "logs"
            )
              expect(why, "a cut log keeps its end").toContain((log.at(-1) ?? "").slice(-2));
        }
      }
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 100, full: 400 }) }, timeout: 60_000 },
);
