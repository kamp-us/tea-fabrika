/**
 * Every build of one repository folded from CI's facts, which build a free slot admits next, and the work a fact asks of the host.
 *
 * **Details**
 *
 * `Slots` is a pure value: `apply` gives a new one and never changes the one it was called on, so two folds of the same facts are `Equal`. Builds are kept
 * in the order they were asked for. A free slot admits the waiting build of the highest class, and the oldest of that class. A running build takes a slot
 * and an ended one does not.
 */
import { CommitId } from "@kalfa/git/CommitId";
import { Array as Arr, Data, Match, Option, Result, Schema } from "effect";
import {
  type Build,
  BuildId,
  buildFor,
  Failed,
  JobName,
  Passed,
  type PriorityClass,
  type Report,
  Running,
  Waiting,
} from "./Build.ts";
import { NoSuchBuild, UnknownClass } from "./Errors.ts";
import { Admitted, type Ended, type Fact, type Job, type Requested } from "./Fact.ts";
import type * as Settings from "./Settings.ts";

/**
 * Work for the host: start a build of a commit with these jobs.
 *
 * @category models
 */
export class Start extends Schema.TaggedClass<Start, { readonly brand: unique symbol }>()("Start", {
  build: BuildId,
  commit: CommitId,
  jobs: Schema.NonEmptyArray(JobName),
}) {}

/**
 * What CI must ask of the host after a fact is kept.
 *
 * @category models
 */
export type Work = Start;

/**
 * What `apply` gives: the new value and the work the fact asks for.
 *
 * @category models
 */
export interface Applied {
  readonly slots: Slots;
  readonly work: ReadonlyArray<Work>;
}

/** One build as a request asked for it. */
interface Asked {
  readonly build: BuildId;
  readonly commit: CommitId;
  readonly class: PriorityClass;
  readonly rank: number;
  readonly jobs: Arr.NonEmptyReadonlyArray<Job>;
}

/** One build and where it stands. Only an ended build has a report. */
type Tracked = Data.TaggedEnum<{
  Waiting: { readonly asked: Asked };
  Running: { readonly asked: Asked };
  Ended: { readonly asked: Asked; readonly report: Report };
}>;

const Tracked = Data.taggedEnum<Tracked>();

const isRunning = Tracked.$is("Running");

const isWaiting = Tracked.$is("Waiting");

/** Whether every job that counts passed: a job missing from the report did not, and a key every object inherits is never the text "passed". */
const passed = (asked: Asked, report: Report): boolean =>
  asked.jobs.every((job) => !job.counts || report[job.name] === "passed");

const answer = Match.type<Tracked>().pipe(
  Match.tag(
    "Waiting",
    ({ asked }): Build => new Waiting({ build: asked.build, commit: asked.commit, class: asked.class }),
  ),
  Match.tag(
    "Running",
    ({ asked }): Build => new Running({ build: asked.build, commit: asked.commit, class: asked.class }),
  ),
  Match.tag("Ended", ({ asked, report }): Build => {
    const fields = { build: asked.build, commit: asked.commit, class: asked.class, jobs: report };

    return passed(asked, report) ? new Passed(fields) : new Failed(fields);
  }),
  Match.exhaustive,
);

/**
 * The builds of one repository, folded from CI's facts.
 *
 * @category models
 */
export class Slots extends Data.Class<{
  readonly classes: Arr.NonEmptyReadonlyArray<PriorityClass>;
  readonly slots: Settings.SlotCount;
  readonly builds: ReadonlyArray<Tracked>;
}> {
  /** No build yet, under these settings. */
  static empty(values: Settings.Values): Slots {
    return new Slots({ classes: values.classes, slots: values.slots, builds: [] });
  }

  /**
   * The value after one fact, and the work it asks for.
   *
   * **Details**
   *
   * A request of a class the settings do not list is `UnknownClass`, and a request of a build on record changes nothing. An admit of a build that is not
   * waiting, or an ending of one that is not running, is `NoSuchBuild`. Only an admit asks for work: one `Start` of its build.
   */
  apply(fact: Fact): Result.Result<Applied, UnknownClass | NoSuchBuild> {
    return Match.value(fact).pipe(
      Match.tag("Requested", (requested) => this.request(requested)),
      Match.tag("Admitted", (admitted) => this.start(admitted)),
      Match.tag("Ended", (ending) => this.end(ending)),
      Match.exhaustive,
    );
  }

  /** The admit a free slot gives now: the waiting build of the highest class, the oldest of it. None while slots are full or nothing waits. */
  admit(): Option.Option<typeof Admitted.Type> {
    if (this.builds.filter(isRunning).length >= this.slots) {
      return Option.none();
    }

    const next = this.builds.reduce<Asked | undefined>(
      (best, each) => (isWaiting(each) && (best === undefined || each.asked.rank < best.rank) ? each.asked : best),
      undefined,
    );

    return Option.map(Option.fromUndefinedOr(next), (asked) => Admitted.make({ build: asked.build }));
  }

  /** Where a build stands, or none when it is not on record. */
  build(id: BuildId): Option.Option<Build> {
    return Option.map(Option.fromUndefinedOr(this.builds.find((each) => each.asked.build === id)), answer);
  }

  private request(requested: typeof Requested.Type): Result.Result<Applied, UnknownClass> {
    const rank = this.classes.indexOf(requested.class);

    if (rank === -1) {
      return Result.fail(new UnknownClass({ class: requested.class }));
    }

    const build = buildFor(requested.request);

    if (this.builds.some((each) => each.asked.build === build)) {
      return Result.succeed({ slots: this, work: [] });
    }

    const asked = { build, commit: requested.commit, class: requested.class, rank, jobs: requested.jobs };

    return Result.succeed({ slots: this.with([...this.builds, Tracked.Waiting({ asked })]), work: [] });
  }

  private start(admitted: typeof Admitted.Type): Result.Result<Applied, NoSuchBuild> {
    return Result.map(
      this.moved(admitted.build, isWaiting, (asked) => Tracked.Running({ asked })),
      ([slots, asked]) => ({
        slots,
        work: [new Start({ build: asked.build, commit: asked.commit, jobs: Arr.map(asked.jobs, (job) => job.name) })],
      }),
    );
  }

  private end(ending: typeof Ended.Type): Result.Result<Applied, NoSuchBuild> {
    return Result.map(
      this.moved(ending.build, isRunning, (asked) => Tracked.Ended({ asked, report: ending.jobs })),
      ([slots]) => ({ slots, work: [] }),
    );
  }

  /** The value with the build of this id moved on from where `from` holds, and the build as it was asked for; `NoSuchBuild` when no build of the id is there. */
  private moved(
    build: BuildId,
    from: (tracked: Tracked) => boolean,
    to: (asked: Asked) => Tracked,
  ): Result.Result<readonly [Slots, Asked], NoSuchBuild> {
    const index = this.builds.findIndex((each) => from(each) && each.asked.build === build);
    const found = this.builds[index];

    return found === undefined
      ? Result.fail(new NoSuchBuild({ build }))
      : Result.succeed([this.with(this.builds.with(index, to(found.asked))), found.asked]);
  }

  private with(builds: ReadonlyArray<Tracked>): Slots {
    return new Slots({ classes: this.classes, slots: this.slots, builds });
  }
}
