// A build of a commit as CI's record and the build host's evidence hold it, written here in the shapes that both save.
import { Build, BuildHost, Errors, Fact, Settings } from "@kalfa/ci";
import type * as Local from "@kalfa/ci/local";
import { CommitId } from "@kalfa/git/CommitId";
import type { Ledger } from "@kalfa/ledger";
import { Array as Arr, DateTime, Effect, Option } from "effect";

export const buildRepository = Build.Repository.make("local/try");
const TESTS = Build.JobName.make("tests");
/** The jobs that count, and one that does not. */
export const TODAY = [
  { name: Build.JobName.make("lint"), counts: true },
  { name: TESTS, counts: true },
  { name: Build.JobName.make("docs"), counts: false },
] as const;
export const values = {
  classes: [Build.PriorityClass.make("normal")],
  slots: Settings.SlotCount.make(4),
  jobs: TODAY,
  conflicts: Settings.ConflictLimit.make(3),
} satisfies Settings.Values;

/** How a build stands. `missing` has ended on record and the host does not know it. `unreadable` is evidence that does not decode, or a host that does not answer. */
export type Standing =
  | "waiting"
  | "running"
  | "passed"
  | "failed"
  | "canceled"
  | "missing"
  | "unreadable"
  | "another commit";

export const buildsOf = (ledger: Ledger["Service"]) => {
  const held = new Map<string, typeof Local.Evidence.Type | "no answer">();
  let serial = 0;
  const save = (fact: Fact.Fact) => {
    const { id, entry } = Fact.toEntry(fact);
    return ledger.append("ci/" + buildRepository, id, entry);
  };
  /** One more build of a commit, newer than each before it. */
  const add = Effect.fnUntraced(function* (
    commit: CommitId,
    standing: Standing = "passed",
    names: readonly [string, ...string[]] = ["lint", "tests", "docs"],
  ) {
    const request = Build.RequestId.make("request" + ++serial);
    const build = Build.buildFor(request);
    const jobs = Arr.map(names, (name) => ({ name: Build.JobName.make(name), counts: true }));
    yield* save(
      Fact.Requested.make({
        request,
        commit,
        class: Build.PriorityClass.make("normal"),
        jobs,
      }),
    );
    if (standing === "waiting") return build;
    yield* save(Fact.Seated.make({ build }));
    const at = DateTime.makeUnsafe(1);
    const all = <A>(value: A) => Object.fromEntries(names.map((name) => [name, value]));
    const good = standing === "failed" ? "failed" : "passed";
    const report = Build.Report.make({ ...all("passed" as const), [TESTS]: good });
    if (standing === "canceled") yield* save(Fact.Canceled.make({ build, canceler: "person" }));
    else if (standing !== "running") yield* save(Fact.Ended.make({ build, jobs: report }));
    if (standing === "missing") return build;
    if (standing === "unreadable") {
      held.set(build, "no answer");
      return build;
    }
    held.set(build, {
      request: { build, commit, jobs: Arr.map(jobs, ({ name }) => name) },
      actual: standing === "another commit" ? CommitId.make("9".repeat(40)) : commit,
      outcomes: {
        ...all({ _tag: "Exited" as const, code: 0 }),
        [TESTS]: { _tag: "Exited", code: standing === "failed" ? 1 : 0 },
      },
      state:
        standing === "running"
          ? new BuildHost.HostRunning({ build, at })
          : standing === "canceled"
            ? new BuildHost.HostCanceled({ build, at })
            : new BuildHost.HostEnded({ build, at, jobs: report }),
    });
    return build;
  });
  /** The build host's own store. */
  const host: Pick<Local.Builds["Service"], "read"> = {
    read: ({ build }) => {
      const found = held.get(build);
      return found === "no answer"
        ? Effect.fail(new Errors.HostError())
        : Effect.succeed(Option.fromUndefinedOr(found));
    },
  };
  return { add, host };
};
