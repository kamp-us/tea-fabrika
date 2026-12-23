/**
 * One read of GitHub: one request at a time, within the budget, saved in pieces that are each whole or absent.
 *
 * **Details**
 *
 * The first piece is the open pull requests and every merge since the last read, less an hour, since GitHub's search can
 * lag. Each later piece is one older day, newest first, and is read only when the window reaches past what is saved. So
 * the file always covers one stretch with no hole. After more than a week with no read, it starts again from the newest
 * day: the gap could cost more than one read may spend.
 */
import { Effect, type Option } from "effect";

import type { GitHubService } from "./GitHub.ts";
import type { JobGraph } from "./Jobs.ts";
import type { Known, Saved } from "./Snapshot.ts";
import type { Window } from "./Window.ts";

/** What one read may cost, and how much it keeps. Lengths of time are in milliseconds. */
export interface Limits {
  readonly mostPoints: number;
  readonly mostPointsAnHour: number;
  readonly keepFree: number;
  readonly shortestGap: number;
  readonly keep: number;
}

export interface Reading<E, R> {
  readonly repository: string;
  readonly window: Window;
  readonly limits: Limits;
  readonly graph: Known<JobGraph>;
  /** Puts the file in place of the last one, whole. */
  readonly save: (saved: Saved) => Effect.Effect<void, E, R>;
}

/** Reads what the window needs and is not saved yet. A failed read is no failure here: the last try says why. */
export const read = <E, R>(
  _saved: Option.Option<Saved>,
  _reading: Reading<E, R>,
): Effect.Effect<Saved, E, R | GitHubService> => Effect.die(new Error("not built"));
