import { Schema } from "effect";

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

/**
 * The runner's settings, each duration text, read when the class is built: `recheck`, the longest a runner sleeps with no wake before it looks
 * at every inbox again; `retry`, how soon a wake that failed on the Ledger tries again, and the guard alarm each wake sets first; `batch`, the
 * most inbox entries one process takes in one wake; `answer`, how long `Process.send` waits on a down name; `conflicts`, the journal's bound
 * of conflicts in a row.
 */
export const Settings = Schema.Struct({
  recheck: Schema.DurationFromString,
  retry: Schema.DurationFromString,
  batch: Count,
  answer: Schema.DurationFromString,
  conflicts: Count,
});

export type Settings = typeof Settings.Type;

/** The settings when the app names none: a recheck every five minutes, a retry after ten seconds, a hundred entries a wake. */
export const defaults: typeof Settings.Encoded = {
  recheck: "5 minutes",
  retry: "10 seconds",
  batch: 100,
  answer: "10 seconds",
  conflicts: 5,
};
