import { expect, it } from "@effect/vitest";
import { Build, BuildHost } from "@kalfa/ci";
import { CommitId } from "@kalfa/git/CommitId";
import { runsFor } from "@kalfa/quality/vitest";
import { DateTime, Schema } from "effect";

import { verdict } from "./CI.ts";

it.prop(
  "L3 only complete evidence for the saved rule and exact commit can settle a check",
  {
    commit: CommitId,
    suffix: Schema.Int,
    code: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 255 })),
  },
  ({ commit, suffix, code }) => {
    const other = CommitId.make((commit[0] === "1" ? "2" : "1") + commit.slice(1));
    const build = Build.buildFor(Build.RequestId.make("build" + suffix));
    const names = [
      Build.JobName.make("test" + suffix),
      Build.JobName.make("lint"),
      Build.JobName.make("optional"),
    ] as const;
    const rule = names.map((name, index) => ({ name, counts: index !== 2 }));
    const request = { build, commit, jobs: names };
    for (const failures of [[], [2], [0], [1], [0, 1], [0, 1, 2]]) {
      const jobs = Build.Report.make(
        Object.fromEntries(
          names.map((name, i) => [name, failures.includes(i) ? "failed" : "passed"]),
        ),
      );
      const outcomes = Object.fromEntries(
        names.map((name, i) => [name, { _tag: "Exited", code: failures.includes(i) ? code : 0 }]),
      );
      const required = failures.filter((i) => i !== 2);
      const ending = new (required.length ? Build.Failed : Build.Passed)({
        commit,
        build,
        jobs,
        class: Build.PriorityClass.make("normal"),
      });
      const state = new BuildHost.HostEnded({ build, jobs, at: DateTime.makeUnsafe(1) });
      const good = { request, actual: commit, outcomes, state };
      const read = (data: unknown, bytes = 1000) => verdict(ending, rule, data, bytes);
      expect(read(good)).toEqual(
        required.length
          ? { _tag: "failed", why: required.map((i) => names[i] + " exit " + code).join(", ") }
          : { _tag: "passed", commit },
      );
      if (failures.length === 0) {
        const optional = names[2];
        // A different optional exit changes neither verdict. Both reports
        // are complete and internally valid, but describe different runs.
        expect(
          read({
            ...good,
            outcomes: { ...outcomes, [optional]: { _tag: "Exited", code } },
            state: new BuildHost.HostEnded({
              build,
              at: state.at,
              jobs: { ...jobs, [optional]: "failed" },
            }),
          }),
        ).toBeUndefined();
      }
      if (required.length === 2) {
        const size = Buffer.byteLength(JSON.stringify(read(good)));
        for (const bytes of [size - 1, size, size + 1]) {
          const short = read(good, bytes);
          expect(short).toMatchObject({ _tag: "failed", why: expect.stringContaining(names[0]) });
          expect(Buffer.byteLength(JSON.stringify(short))).toBeLessThanOrEqual(bytes);
          if (bytes >= size) expect(short).toEqual(read(good));
        }
      }
      for (const change of [
        { actual: other },
        { actual: undefined },
        { request: { ...request, commit: other }, actual: other },
        { request: { ...request, jobs: names.toReversed() } },
        { request: { ...request, build: "wrong" } },
        { outcomes: {} },
        { outcomes: { ...outcomes, extra: outcomes[names[0]] } },
        { state: new BuildHost.HostRunning({ build, at: state.at }) },
        { state: new BuildHost.HostEnded({ build, at: state.at, jobs: {} }) },
      ])
        expect(read({ ...good, ...change })).toBeUndefined();
      if (failures.length === 1 && failures[0] === 2)
        expect(
          verdict(
            ending,
            rule.map((job) => ({ ...job, counts: true })),
            good,
            1000,
          ),
        ).toBeUndefined();
    }
  },
  { arbitrary: { runs: runsFor({ fast: 5, full: 30 }) } },
);
