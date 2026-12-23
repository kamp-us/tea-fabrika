/**
 * One read of GitHub: one request at a time, within the budget, saved in pieces that are each whole or absent.
 *
 * **Details**
 *
 * The first piece is the open pull requests and every merge since the last read, less an hour, since GitHub's search can
 * lag. When that is more than a day, the days in between come before it, oldest first. They are kept beside the answer's
 * own merges until the first piece joins them, so a read that stops early loses nothing. Each later piece is one older
 * day, newest first, and is read only when the window reaches past what is saved. So the file always covers one stretch
 * with no hole. After more than a week with nothing read, it starts again from the newest day.
 */
import { DateTime, Effect, Option, Result } from "effect";

import {
  commitsPage,
  type From,
  type GitHubService,
  mergedPage,
  openPage,
  type Page,
  pointsLeft,
  Refused,
  requiredChecks,
} from "./GitHub.ts";
import type { JobGraph } from "./Jobs.ts";
import {
  type Checked,
  type Known,
  known,
  type Merged,
  type Saved,
  type Snapshot,
  type Try,
} from "./Snapshot.ts";
import { resolve, type Window } from "./Window.ts";

/** What one read may cost, and how much it keeps. Lengths of time are in milliseconds. */
export interface Limits {
  readonly mostPoints: number;
  readonly mostPointsAnHour: number;
  readonly keepFree: number;
  readonly shortestGap: number;
  readonly keep: number;
}

interface Reading<E, R> {
  readonly repository: string;
  readonly window: Window;
  readonly limits: Limits;
  readonly graph: Known<JobGraph>;
  /** Puts the file in place of the last one, whole. */
  readonly save: (saved: Saved) => Effect.Effect<void, E, R>;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** After a gap longer than this the newest day is worth more than the days in between, so it starts again. */
const LONGEST_GAP = 7 * DAY;

/** GitHub fails a larger page of merged pull requests with all their jobs. */
const PAGE = 25;
const SMALL_PAGE = 12;

const SHORT = "GitHub gave a shorter list than it counted.";

const millis = DateTime.toEpochMillis;
const stop = (why: string) => Effect.fail(new Refused({ why, tooLarge: false }));
const clock = (time: number) =>
  `${DateTime.formatIso(DateTime.makeUnsafe(time)).slice(11, 16)} UTC`;

/** Counts what a read spends, and lets a request leave only while every limit holds. */
const purse = (limits: Limits, tries: ReadonlyArray<Try>, now: number) => {
  const hour = tries.filter(({ at }) => now - millis(at) < HOUR);
  const before = hour.reduce((sum, { points }) => sum + points, 0);
  const state = { spent: 0, dearest: 1, left: Infinity };

  /** When enough of the last hour's points are over an hour old. */
  const again = () => {
    let sum = before + state.spent;
    for (const each of hour) {
      sum -= each.points;
      if (sum < limits.mostPointsAnHour) {
        return millis(each.at) + HOUR;
      }
    }
    return now + HOUR;
  };

  const check = Effect.suspend(() => {
    if (state.spent >= limits.mostPoints) {
      return stop(
        `This read spent its ${limits.mostPoints} points (measure.most-points). Read again for the rest.`,
      );
    }
    if (before + state.spent >= limits.mostPointsAnHour) {
      return stop(
        `The last hour's ${limits.mostPointsAnHour} points are spent (measure.most-points-an-hour). It may read again at ${clock(again())}.`,
      );
    }
    return state.left <= limits.keepFree
      ? stop(
          `The GitHub account has ${state.left} points left, and ${limits.keepFree} stay free for others (measure.keep-free).`,
        )
      : Effect.void;
  });

  /** One request within the limits. GitHub does not say what a refused one cost, so it counts as the dearest so far. */
  const pay = <A, R>(request: Effect.Effect<Page<A>, Refused, R>) =>
    check.pipe(
      Effect.andThen(
        request.pipe(
          Effect.tapError(() =>
            Effect.sync(() => {
              state.spent += state.dearest;
            }),
          ),
        ),
      ),
      Effect.tap(({ points, left }) =>
        Effect.sync(() => {
          state.spent += points;
          state.dearest = Math.max(state.dearest, points);
          state.left = left;
        }),
      ),
    );

  return { state, check, pay };
};

/** Reads what the window needs and is not saved yet. A failed read is no failure here: the last try says why. */
export const read = Effect.fn("measure.read")(function* <E, R>(
  saved: Option.Option<Saved>,
  { repository, window, limits, graph, save }: Reading<E, R>,
): Effect.fn.Return<Saved, E, R | GitHubService> {
  // GitHub's times are whole seconds.
  const now = Math.floor(millis(yield* DateTime.now) / 1000) * 1000;
  const at = DateTime.makeUnsafe(now);
  const prior = Option.filter(saved, (each) => each.repository === repository);
  const before = Option.match(prior, {
    onNone: (): ReadonlyArray<Try> => [],
    onSome: ({ tries }) => tries.filter((each) => now - millis(each.at) < DAY),
  });
  const last = Option.filter(prior, (each): each is Snapshot => each._tag === "Snapshot");
  const { state, check, pay } = purse(limits, before, now);

  const isRecent = Option.exists(last, (each) => now - millis(each.at) < limits.shortestGap);
  const end = isRecent && Option.isSome(last) ? last.value.at : at;
  const oldest = Math.max(millis(resolve(window, end).from), millis(end) - limits.keep);

  let size = PAGE;

  /**
   * Every page of a list, each item once. A list shorter than GitHub counted fails. The past stands still, so there the
   * largest count holds. The open list moves while it is read, so there the last page's count does.
   */
  const all = Effect.fnUntraced(function* <A extends { readonly number: number }>(
    list: "moves" | "stands still",
    page: (from: From) => Effect.Effect<Page<A>, Refused, GitHubService>,
  ) {
    const items = new Map<number, A>();
    let counted = 0;
    let after = Option.none<string>();
    while (true) {
      const got: Page<A> = yield* pay(page({ first: size, after })).pipe(
        Effect.catchIf(
          ({ tooLarge }) => tooLarge && size > SMALL_PAGE,
          () => {
            size = SMALL_PAGE;
            return pay(page({ first: size, after }));
          },
        ),
      );
      for (const item of got.items) {
        items.set(item.number, item);
      }
      counted = list === "moves" ? got.total : Math.max(counted, got.total);
      if (Option.isNone(got.next)) {
        return items.size < counted ? yield* stop(SHORT) : [...items.values()];
      }
      after = got.next;
    }
  });

  /**
   * The list gives a pull request's newest commits. One that was reviewed before the first of their builds needs the
   * older ones too, or its parts stay unknown. They are few, and one costs a point for 100 commits.
   */
  const withOlderCommits = Effect.fnUntraced(function* (
    merged: Merged,
    required: ReadonlyArray<string>,
  ) {
    const { checked, answers } = merged;
    const seenFrom = checked._tag === "Known" ? checked.value.seenFrom : Option.none();
    const needed =
      answers._tag === "Known" &&
      Option.exists(seenFrom, (seen) =>
        answers.value.some(({ at, says }) => says === "merge-ready" && millis(at) < millis(seen)),
      );
    if (!needed) {
      return merged;
    }
    let commits: ReadonlyArray<Known<Checked["ran"]>> = [];
    let counted = 0;
    let before = Option.none<string>();
    while (true) {
      const got = yield* pay(commitsPage(repository, merged, required, before));
      commits = [...got.items, ...commits];
      counted = Math.max(counted, got.total);
      if (Option.isNone(got.next)) {
        break;
      }
      before = got.next;
    }
    if (commits.length < counted) {
      return yield* stop(SHORT);
    }
    const cut = commits.find((each) => each._tag === "Unknown");
    const ran = commits.flatMap((each) => (each._tag === "Known" ? each.value : []));
    return { ...merged, checked: cut ?? known({ seenFrom: Option.none(), ran }) };
  });

  /** The merges of a stretch, a day at a time: GitHub's search gives no more than 1,000. */
  const merges = Effect.fnUntraced(function* (
    from: number,
    to: number,
    required: ReadonlyArray<string>,
  ) {
    const found: Array<Merged> = [];
    for (let high = to; high > from; high -= DAY) {
      const stretch = {
        from: DateTime.makeUnsafe(Math.max(from, high - DAY)),
        to: DateTime.makeUnsafe(high),
      };
      found.push(
        ...(yield* all("stands still", (page) =>
          mergedPage(repository, stretch, { required, graph }, page),
        )),
      );
    }
    return yield* Effect.forEach(found, (each) => withOlderCommits(each, required));
  });

  const joined = (old: ReadonlyArray<Merged>, fresh: ReadonlyArray<Merged>, from: number) =>
    [...new Map([...old, ...fresh].map((each) => [each.number, each])).values()]
      .filter(({ mergedAt }) => millis(mergedAt) >= from)
      .toSorted((a, b) => millis(a.mergedAt) - millis(b.mergedAt) || a.number - b.number);

  /** Where the merges that are saved end, with what was read ahead. */
  const reached = ({ at: readAt, ahead }: Snapshot) =>
    millis(Option.match(ahead, { onNone: () => readAt, onSome: ({ to }) => to }));

  /** The next day after what is saved, kept beside it. */
  const next = Effect.fnUntraced(function* (base: Snapshot, required: ReadonlyArray<string>) {
    const start = reached(base) - HOUR;
    const fresh = yield* merges(start, start + DAY, required);
    const before = Option.match(base.ahead, { onNone: () => [], onSome: ({ merged }) => merged });
    return {
      ...base,
      ahead: Option.some({
        to: DateTime.makeUnsafe(start + DAY),
        merged: joined(before, fresh, millis(base.at) - HOUR),
      }),
    } satisfies Snapshot;
  });

  /** What stands now, and every merge since the last read. */
  const newest = Effect.fnUntraced(function* (
    base: Option.Option<Snapshot>,
    required: ReadonlyArray<string>,
  ) {
    const list = all("moves", (page) => openPage(repository, page));
    let open = yield* list;
    if (open.some(({ conflict }) => conflict._tag === "Unknown")) {
      // GitHub works a conflict out only when it is asked, so the second answer is usually there.
      yield* Effect.sleep("5 seconds");
      open = yield* list;
    }
    const from = Option.match(base, {
      onNone: () => (oldest < now ? Math.max(oldest, now - DAY) : now - DAY),
      onSome: (each) => Math.max(millis(each.from), now - limits.keep),
    });
    const start = Option.match(base, {
      onNone: () => from,
      onSome: (each) => Math.max(from, reached(each) - HOUR),
    });
    const fresh = yield* merges(start, now, required);
    return {
      _tag: "Snapshot",
      version: 1,
      repository,
      tries: before,
      at,
      from: DateTime.makeUnsafe(from),
      required,
      merged: joined(
        Option.match(base, {
          onNone: () => [],
          onSome: ({ merged, ahead }) => [
            ...merged,
            ...Option.match(ahead, { onNone: () => [], onSome: (each) => each.merged }),
          ],
        }),
        fresh,
        from,
      ),
      // One that opened while this read ran is in the next.
      open: open.filter(({ openedAt }) => millis(openedAt) < now),
      ahead: Option.none(),
    } satisfies Snapshot;
  });

  /** The day before what is saved. */
  const older = Effect.fnUntraced(function* (base: Snapshot) {
    const to = millis(base.from);
    const from = Math.max(oldest, to - DAY);
    const fresh = yield* merges(from, to, base.required);
    return {
      ...base,
      from: DateTime.makeUnsafe(from),
      merged: joined(fresh, base.merged, from),
    } satisfies Snapshot;
  });

  let current: Snapshot | undefined = isRecent ? Option.getOrUndefined(last) : undefined;
  if (current !== undefined && millis(current.from) <= oldest) {
    return current;
  }

  const tried = (failed: string | null): ReadonlyArray<Try> => [
    ...before,
    { at, points: state.spent, failed },
  ];

  const ready = yield* pointsLeft.pipe(
    Effect.map((left) => {
      state.left = left;
    }),
    Effect.andThen(check),
    Effect.result,
  );
  let failure = Result.isFailure(ready) ? ready.failure : undefined;

  // What the first piece builds on. Days between it and now are read ahead first.
  let base = Option.filter(last, (each) => now - reached(each) <= LONGEST_GAP);
  let required: ReadonlyArray<string> | undefined;

  while (failure === undefined && (current === undefined || millis(current.from) > oldest)) {
    const step: Effect.Effect<Snapshot, Refused, GitHubService> =
      current === undefined
        ? Effect.gen(function* () {
            required ??= yield* requiredChecks(repository);
            return Option.isSome(base) && now - reached(base.value) > DAY - HOUR
              ? yield* next(base.value, required)
              : yield* newest(base, required);
          })
        : older(current);
    const piece = yield* Effect.result(step);
    if (Result.isFailure(piece)) {
      failure = piece.failure;
    } else {
      const whole: Snapshot = { ...piece.success, tries: tried(null) };
      yield* save(whole);
      if (Option.isSome(whole.ahead)) {
        base = Option.some(whole);
      } else {
        current = whole;
      }
    }
  }

  if (failure === undefined && current !== undefined) {
    return current;
  }

  const kept = current ?? Option.getOrUndefined(Option.orElse(base, () => last));
  const tries = tried(failure?.why ?? null);
  const stopped: Saved =
    kept === undefined
      ? { _tag: "NothingRead", version: 1, repository, tries }
      : { ...kept, tries };
  yield* save(stopped);
  return stopped;
});
