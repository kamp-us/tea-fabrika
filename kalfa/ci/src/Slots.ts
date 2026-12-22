/**
 * Every build of one repository folded from CI's facts, which build a free slot seats next, and the work a fact asks of the host.
 *
 * **Details**
 *
 * `Slots` is a pure value: `apply` gives a new one and never changes the one it was called on, so two folds of the same facts are `Equal`. Builds are kept
 * in the order they were asked for (by the host's place when it gives one, else by the record), and endings in the order they were kept. A free slot seats the waiting build of the highest class, and the oldest of
 * that class. A running build takes a slot; an ended or canceled one does not.
 */
import { CommitId } from "@kalfa/git/CommitId";
import { Array as Arr, Data, Match, Option, Predicate, Result, Schema } from "effect";

import {
  type Build,
  BuildId,
  buildFor,
  Canceled,
  type Canceler,
  type Ending,
  EndingNumber,
  Failed,
  JobName,
  Numbered,
  Passed,
  type PriorityClass,
  type Report,
  Running,
  Waiting,
} from "./Build.ts";
import { NoSuchBuild, UnknownClass } from "./Errors.ts";
import {
  Seated,
  type Canceled as CanceledFact,
  type Ended,
  type Fact,
  type Job,
  type Requested,
} from "./Fact.ts";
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
  /** Its place among the builds the host heard of. None from a host that gives no places: the record's order is the only one then. */
  readonly place?: number;
  readonly jobs: Arr.NonEmptyReadonlyArray<Job>;
}

/** One build and where it stands. Only an ended build has a report, and only a canceled one a canceler. */
type Tracked = Data.TaggedEnum<{
  Waiting: { readonly asked: Asked };
  Running: { readonly asked: Asked };
  Ended: { readonly asked: Asked; readonly report: Report };
  Canceled: { readonly asked: Asked; readonly canceler: Canceler };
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
    ({ asked }): Build =>
      new Waiting({ build: asked.build, commit: asked.commit, class: asked.class }),
  ),
  Match.tag(
    "Running",
    ({ asked }): Build =>
      new Running({ build: asked.build, commit: asked.commit, class: asked.class }),
  ),
  Match.tag("Ended", ({ asked, report }): Build => {
    const fields = { build: asked.build, commit: asked.commit, class: asked.class, jobs: report };

    return passed(asked, report) ? new Passed(fields) : new Failed(fields);
  }),
  Match.tag(
    "Canceled",
    ({ asked, canceler }): Build =>
      new Canceled({ build: asked.build, commit: asked.commit, class: asked.class, canceler }),
  ),
  Match.exhaustive,
);

/**
 * Whether a build is over: passed, failed or canceled.
 *
 * @category guards
 */
export const isEnding = (build: Build): build is Ending =>
  !Predicate.isTagged(build, "Waiting") && !Predicate.isTagged(build, "Running");

/**
 * The builds of one repository, folded from CI's facts.
 *
 * @category models
 */
export class Slots extends Data.Class<{
  readonly classes: Arr.NonEmptyReadonlyArray<PriorityClass>;
  readonly slots: Settings.SlotCount;
  /** In the order they were asked for, so the last one of a commit is its newest. */
  readonly builds: ReadonlyArray<Tracked>;
  /** The build of each ending, in the order the endings were kept. */
  readonly endingOrder: ReadonlyArray<BuildId>;
}> {
  /** No build yet, under these settings. */
  static empty(values: Settings.Values): Slots {
    return new Slots({ classes: values.classes, slots: values.slots, builds: [], endingOrder: [] });
  }

  /**
   * The value after one fact, and the work it asks for.
   *
   * **Details**
   *
   * A request of a class the settings do not list is `UnknownClass`, and a request of a build on record changes nothing. A seat of a build that is not
   * waiting, or an ending or a cancel of one that is not running, is `NoSuchBuild`. Only a seat asks for work: one `Start` of its build.
   */
  apply(fact: Fact): Result.Result<Applied, UnknownClass | NoSuchBuild> {
    return Match.value(fact).pipe(
      Match.tag("Requested", (requested) => this.request(requested)),
      Match.tag("Seated", (seated) => this.start(seated)),
      Match.tag("Ended", (ending) => this.end(ending)),
      Match.tag("Canceled", (canceled) => this.cancel(canceled)),
      Match.exhaustive,
    );
  }

  /** Each ending kept after the one numbered `after`, or every ending for none, numbered on from it with no gap. */
  endings(after: Option.Option<EndingNumber>): ReadonlyArray<Numbered> {
    const from = Option.getOrElse(after, () => 0);

    return this.endingOrder.slice(from).flatMap((id, index) =>
      Option.match(Option.filter(this.build(id), isEnding), {
        onNone: () => [],
        onSome: (ending) => [new Numbered({ number: EndingNumber.make(from + index + 1), ending })],
      }),
    );
  }

  /** The seat a free slot gives now: the waiting build of the highest class, the oldest of it. None while slots are full or nothing waits. */
  seat(): Option.Option<typeof Seated.Type> {
    if (this.builds.filter(isRunning).length >= this.slots) {
      return Option.none();
    }

    const next = this.builds.reduce<Asked | undefined>(
      (best, each) =>
        isWaiting(each) && (best === undefined || each.asked.rank < best.rank) ? each.asked : best,
      undefined,
    );

    return Option.map(Option.fromUndefinedOr(next), (asked) => Seated.make({ build: asked.build }));
  }

  /** Where a build stands, or none when it is not on record. */
  build(id: BuildId): Option.Option<Build> {
    return Option.map(
      Option.fromUndefinedOr(this.builds.find((each) => each.asked.build === id)),
      answer,
    );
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

    const asked = {
      build,
      commit: requested.commit,
      class: requested.class,
      rank,
      ...(requested.place === undefined ? {} : { place: requested.place }),
      jobs: requested.jobs,
    };
    // Two asks can come on record in the other order than the host heard them.
    const { place = Infinity } = asked;
    const at = this.builds.findLastIndex((each) => (each.asked.place ?? 0) <= place) + 1;

    return Result.succeed({
      slots: this.with(this.builds.toSpliced(at, 0, Tracked.Waiting({ asked }))),
      work: [],
    });
  }

  private start(seated: typeof Seated.Type): Result.Result<Applied, NoSuchBuild> {
    return Result.map(
      this.moved(seated.build, isWaiting, (asked) => Tracked.Running({ asked })),
      ([slots, asked]) => ({
        slots,
        work: [
          new Start({
            build: asked.build,
            commit: asked.commit,
            jobs: Arr.map(asked.jobs, (job) => job.name),
          }),
        ],
      }),
    );
  }

  private end(ending: typeof Ended.Type): Result.Result<Applied, NoSuchBuild> {
    return Result.map(
      this.moved(ending.build, isRunning, (asked) => Tracked.Ended({ asked, report: ending.jobs })),
      ([slots]) => ({ slots: slots.withEnding(ending.build), work: [] }),
    );
  }

  private cancel(canceled: typeof CanceledFact.Type): Result.Result<Applied, NoSuchBuild> {
    return Result.map(
      this.moved(canceled.build, isRunning, (asked) =>
        Tracked.Canceled({ asked, canceler: canceled.canceler }),
      ),
      ([slots]) => ({ slots: slots.withEnding(canceled.build), work: [] }),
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
    return new Slots({
      classes: this.classes,
      slots: this.slots,
      builds,
      endingOrder: this.endingOrder,
    });
  }

  // oxlint-disable-next-line no-unused-private-class-members -- end and cancel call it on another Slots, which TypeScript allows; oxlint 1.98.0 misses that call (https://github.com/oxc-project/oxc/issues/31360)
  private withEnding(build: BuildId): Slots {
    return new Slots({
      classes: this.classes,
      slots: this.slots,
      builds: this.builds,
      endingOrder: [...this.endingOrder, build],
    });
  }
}
