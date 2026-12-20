// A model of one listener and one candidate. Each call stands for a decision made
// against current project time and state in the same project transaction.
import { Duration } from "effect";

// Limited to this fixture. See the compact units in the per-run watch experiment.
export function duration(token?: string) {
  const match = /^([1-9]\d*)(sec|min)$/u.exec(token ?? "");
  if (!match) throw new Error("expected a positive duration in sec or min");
  const value = Number(match[1]);
  const ms = value * (match[2] === "min" ? 60_000 : 1000);
  if (!Number.isSafeInteger(ms)) throw new Error("duration out of range");
  return Duration.millis(ms);
}

type Attempt = {
  id: string;
  until: number;
  phase: "draining" | "submitted" | "pending";
};

// An accepted 30sec job already exists. A accepts 10sec. B accepts 60sec.
// Candidate and permission checks are assumed to have passed separately.
export function project() {
  let active: Attempt | undefined;
  const jobs = new Map<string, number>([["original", 30]]);
  const refusals = new Set<string>();
  const seen = new Set<string>();
  const outcomes = new Map<string, string>();
  const blocked = () => [...jobs.values()].some((seconds) => seconds < 60);

  function finish(why: string) {
    if (active) outcomes.set(active.id, why);
    active = undefined;
  }

  // The same check runs on admission, approval, release and wakeup. An expiry
  // after submission is a result for the saved request, never a second ending.
  function check(now: number) {
    if (active && active.phase !== "pending" && now >= active.until) {
      finish(active.phase === "submitted" ? "refused before switch" : "drain expired");
    }
  }

  return {
    jobs,
    outcomes,
    authorize(id: string, now: number, limit: Duration.Duration) {
      check(now);
      if (active || seen.has(id) || !blocked()) return;
      seen.add(id);
      active = { id, until: now + Duration.toMillis(limit), phase: "draining" };
      return active.until;
    },
    start(job: string, seconds: number, now: number) {
      check(now);
      if (jobs.has(job)) return "accepted";
      if (refusals.has(job)) return "refused";
      if (active?.phase === "pending") return "waiting";
      if (seconds < 10 || (active && seconds < 60)) {
        refusals.add(job);
        return "refused";
      }
      jobs.set(job, seconds);
      return "accepted";
    },
    submit(id: string, now: number) {
      check(now);
      if (active?.id !== id || active.phase !== "draining" || blocked()) return false;
      active.phase = "submitted";
      return true;
    },
    switchIfClear(id: string, now: number) {
      check(now);
      if (active?.id !== id || active.phase !== "submitted" || blocked()) return false;
      active.phase = "pending";
      return true;
    },
    stopPolicy(id: string, now: number) {
      check(now);
      if (active?.id === id && active.phase === "draining") finish("stopped");
    },
    wake(id: string, now: number) {
      if (active?.id === id) check(now);
    },
  };
}
