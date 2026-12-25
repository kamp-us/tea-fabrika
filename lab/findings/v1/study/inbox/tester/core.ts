/**
 * The control implementation of the build inbox, in plain TypeScript. One file holds the starting behavior, the
 * changed behavior and the planted faults, so that each wrong version differs from the good one by one branch.
 * The saved record is `inbox.json` in the folder.
 */
import * as fs from "node:fs";
import * as path from "node:path";

import type { App, Open, Reply } from "../../port.ts";

export type Fault =
  | "replay-runs-again"
  | "reopen-loses-announcements"
  | "two-takers"
  | "result-after-close"
  | "failed-ask-announces"
  | "again-announced-twice"
  | "no-stale"
  | "again-drops-holder";

type Outcome = "passed" | "failed";
interface Build {
  who: string;
  attempts: Array<Outcome | null>;
  by: string | null;
  until: number | null;
  closed: boolean;
}
interface Announcement {
  tag: string;
  data: unknown;
}
interface State {
  builds: Record<string, Build>;
  events: Announcement[];
  replies: Record<string, Reply>;
}
interface SavedBuild extends Omit<Build, "attempts"> {
  attempts?: Array<Outcome | null>;
  outcome?: Outcome | null;
}

const ok = (value: unknown): Reply => ({ ok: value });
const failed = (tag: string, data?: unknown): Reply =>
  data === undefined ? { failed: { tag } } : { failed: { tag, data } };
const newest = (b: Build): Outcome | null => b.attempts[b.attempts.length - 1] ?? null;
const stateOf = (b: Build): string =>
  b.closed ? "closed" : newest(b) === null ? "waiting" : b.by === null ? "ready" : "taken";
const snoozed = (b: Build, now: number): boolean => b.until !== null && b.until > now;

export const make = (options: { readonly changed?: boolean; readonly fault?: Fault }): Open => {
  const { changed = false, fault } = options;

  const load = (file: string): State => {
    if (!fs.existsSync(file)) return { builds: {}, events: [], replies: {} };
    const saved = JSON.parse(fs.readFileSync(file, "utf8")) as {
      builds: Record<string, SavedBuild>;
      events: Announcement[];
      replies: Record<string, Reply>;
    };
    const builds: Record<string, Build> = {};
    for (const [name, b] of Object.entries(saved.builds)) {
      builds[name] = {
        who: b.who,
        attempts: b.attempts ?? [b.outcome ?? null],
        by: b.by,
        until: b.until,
        closed: b.closed,
      };
    }
    return { builds, events: saved.events, replies: saved.replies };
  };

  const save = (file: string, s: State): void => {
    const builds: Record<string, SavedBuild> = {};
    for (const [name, b] of Object.entries(s.builds)) {
      builds[name] = changed
        ? b
        : { who: b.who, outcome: newest(b), by: b.by, until: b.until, closed: b.closed };
    }
    const events = fault === "reopen-loses-announcements" ? [] : s.events;
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ builds, events, replies: s.replies }));
    fs.renameSync(tmp, file);
  };

  const step = (s: State, input: string, p: Record<string, unknown>): Reply => {
    const name = String(p.build);
    const who = String(p.who);
    const b = Object.hasOwn(s.builds, name) ? s.builds[name] : undefined;
    const say = (tag: string, data: unknown): void => void s.events.push({ tag, data });
    if (input === "ask") {
      if (b !== undefined) {
        if (fault === "failed-ask-announces") say("asked", { build: name, who });
        return failed("Known", { state: stateOf(b) });
      }
      s.builds[name] = { who, attempts: [null], by: null, until: null, closed: false };
      say("asked", { build: name, who });
      return ok({ build: name });
    }
    if (b === undefined) return failed("Unknown", { build: name });
    const last = b.attempts.length;
    if (input === "result") {
      const outcome = p.outcome as Outcome;
      if (b.closed && fault !== "result-after-close") return failed("Closed");
      const attempt = changed && typeof p.attempt === "number" ? p.attempt : 1;
      if (changed && attempt !== last && fault !== "no-stale") {
        return b.attempts[attempt - 1] === outcome
          ? ok({ build: name, outcome })
          : failed("Stale", { attempt: last });
      }
      const has = newest(b);
      if (has === outcome) return ok({ build: name, outcome });
      if (has !== null) return failed("Settled", { outcome: has });
      b.attempts[last - 1] = outcome;
      if (last === 1) say("finished", { build: name, outcome });
      else say("finished-again", { build: name, outcome, attempt: last });
      return ok({ build: name, outcome });
    }
    if (input === "take") {
      if (b.closed) return failed("Closed");
      if (newest(b) === null) return failed("Waiting");
      if (b.by !== null && b.by !== who && fault !== "two-takers")
        return failed("Taken", { by: b.by });
      if (b.by !== who) {
        b.by = who;
        say("taken", { build: name, who });
      }
      return ok({ build: name, who });
    }
    if (input === "snooze") {
      const until = p.until;
      if (b.closed) return failed("Closed");
      if (newest(b) === null) return failed("Waiting");
      if (b.by !== null && b.by !== who) return failed("NotYours", { by: b.by });
      if (typeof until !== "number" || !Number.isInteger(until) || until < 0)
        return failed("BadTime", { until });
      if (b.until !== until) {
        b.until = until;
        say("snoozed", { build: name, until });
      }
      return ok({ build: name, until });
    }
    if (input === "close") {
      if (b.closed) return ok({ build: name });
      if (b.by !== null && b.by !== who) return failed("NotYours", { by: b.by });
      b.closed = true;
      b.until = null;
      say("closed", { build: name, by: who });
      return ok({ build: name });
    }
    if (input === "again" && changed) {
      if (b.closed) return failed("Closed");
      if (newest(b) === null) return failed("Waiting");
      if (newest(b) === "passed") return failed("Passed");
      b.attempts.push(null);
      b.until = null;
      if (fault === "again-drops-holder") b.by = null;
      say("asked-again", { build: name, who, attempt: last + 1 });
      if (fault === "again-announced-twice")
        say("asked-again", { build: name, who, attempt: last + 1 });
      return ok({ build: name, attempt: last + 1 });
    }
    return failed("NoSuchInput", { input });
  };

  const ask = (s: State, name: string, a: Record<string, unknown>): Reply => {
    const names = Object.keys(s.builds).sort();
    const row = (n: string) => ({ build: n, outcome: newest(s.builds[n]!) });
    const now = Number(a.now);
    if (name === "build" || name === "attempts") {
      const n = String(a.build);
      if (!Object.hasOwn(s.builds, n)) return ok(null);
      const b = s.builds[n]!;
      if (name === "attempts") {
        if (!changed) return failed("NoSuchQuestion", { name });
        return ok(b.attempts.map((outcome, i) => ({ attempt: i + 1, outcome })));
      }
      return ok({
        build: n,
        who: b.who,
        state: stateOf(b),
        outcome: newest(b),
        by: b.by,
        until: b.until,
      });
    }
    if (name === "inbox") {
      return ok(
        names
          .filter((n) => stateOf(s.builds[n]!) === "ready" && !snoozed(s.builds[n]!, now))
          .map(row),
      );
    }
    if (name === "mine") {
      return ok(
        names
          .filter(
            (n) =>
              stateOf(s.builds[n]!) === "taken" &&
              s.builds[n]!.by === a.who &&
              !snoozed(s.builds[n]!, now),
          )
          .map(row),
      );
    }
    if (name === "waiting") return ok(names.filter((n) => stateOf(s.builds[n]!) === "waiting"));
    return failed("NoSuchQuestion", { name });
  };

  return async (dir) => {
    const file = path.join(dir, "inbox.json");
    let state = load(file);
    const app: App = {
      send: async (id, input, payload) => {
        if (fault !== "replay-runs-again" && Object.hasOwn(state.replies, id))
          return state.replies[id]!;
        const next = structuredClone(state);
        const reply = step(next, input, (payload ?? {}) as Record<string, unknown>);
        if ("failed" in reply && fault !== "failed-ask-announces")
          next.events = state.events.slice();
        next.replies[id] = reply;
        save(file, next);
        state = next;
        return reply;
      },
      read: async (name, argument) => ask(state, name, (argument ?? {}) as Record<string, unknown>),
      events: async () => structuredClone(state.events),
      reopen: async () => {
        state = load(file);
      },
      close: async () => {},
    };
    return app;
  };
};
