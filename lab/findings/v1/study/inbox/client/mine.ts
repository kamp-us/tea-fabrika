/**
 * The client author's own tiny build inbox, in plain TypeScript with no library. It exists only so that the
 * script can be run. Its saved record is one JSON file in the folder. It is not one of the study's two builds.
 */
import * as fs from "node:fs";
import * as path from "node:path";

import type { App, Open, Reply } from "../../port.ts";

/** One planted fault, for the broken copies the test uses as controls. */
export type Fault = "forgets-replies" | "sorts-by-locale" | "snooze-ends-late";

interface Build {
  who: string;
  state: "waiting" | "ready" | "taken" | "closed";
  outcome: string | null;
  by: string | null;
  until: number | null;
}

interface Saved {
  builds: Record<string, Build>;
  events: Array<{ tag: string; data: unknown }>;
  replies: Record<string, Reply>;
}

const empty = (): Saved => ({ builds: {}, events: [], replies: {} });
const ok = (value: unknown): Reply => ({ ok: value });
const failed = (tag: string, data?: unknown): Reply =>
  data === undefined ? { failed: { tag } } : { failed: { tag, data } };
const text = (payload: unknown, key: string): string =>
  String((payload as Record<string, unknown>)[key]);

export const make =
  (fault?: Fault): Open =>
  async (dir) => {
    const file = path.join(dir, "inbox.json");
    const load = (): Saved => {
      if (!fs.existsSync(file)) return empty();
      const saved = JSON.parse(fs.readFileSync(file, "utf8")) as Saved;
      return fault === "forgets-replies" ? { ...saved, replies: {} } : saved;
    };
    let saved = load();
    const save = (): void => fs.writeFileSync(file, JSON.stringify(saved));
    const say = (tag: string, data: unknown): void => void saved.events.push({ tag, data });
    const sorted = (names: Array<string>): Array<string> =>
      fault === "sorts-by-locale" ? names.sort((a, b) => a.localeCompare(b)) : names.sort();
    const snoozed = (build: Build, now: number): boolean =>
      build.until !== null &&
      (fault === "snooze-ends-late" ? build.until >= now : build.until > now);
    const list = (
      state: Build["state"],
      now: number,
      by?: string,
    ): Array<{ build: string; outcome: string | null }> =>
      sorted(Object.keys(saved.builds))
        .map((name) => ({ name, build: saved.builds[name] as Build }))
        .filter(
          ({ build }) =>
            build.state === state && !snoozed(build, now) && (by === undefined || build.by === by),
        )
        .map(({ name, build }) => ({ build: name, outcome: build.outcome }));

    const act = (input: string, payload: unknown): Reply => {
      const name = text(payload, "build");
      const build = saved.builds[name];
      if (input === "ask") {
        if (build !== undefined) return failed("Known", { state: build.state });
        const who = text(payload, "who");
        saved.builds[name] = { who, state: "waiting", outcome: null, by: null, until: null };
        say("asked", { build: name, who });
        return ok({ build: name });
      }
      if (build === undefined) return failed("Unknown", { build: name });
      if (input === "result") {
        const outcome = text(payload, "outcome");
        if (build.state === "closed") return failed("Closed");
        if (build.outcome !== null && build.outcome !== outcome)
          return failed("Settled", { outcome: build.outcome });
        if (build.outcome === null) {
          build.outcome = outcome;
          build.state = "ready";
          say("finished", { build: name, outcome });
        }
        return ok({ build: name, outcome });
      }
      const who = text(payload, "who");
      if (input === "take") {
        if (build.state === "closed") return failed("Closed");
        if (build.state === "waiting") return failed("Waiting");
        if (build.by !== null && build.by !== who) return failed("Taken", { by: build.by });
        if (build.by === null) {
          build.by = who;
          build.state = "taken";
          say("taken", { build: name, who });
        }
        return ok({ build: name, who });
      }
      if (input === "snooze") {
        const until = (payload as { until: unknown }).until;
        if (build.state === "closed") return failed("Closed");
        if (build.state === "waiting") return failed("Waiting");
        if (build.by !== null && build.by !== who) return failed("NotYours", { by: build.by });
        if (typeof until !== "number" || !Number.isInteger(until) || until < 0)
          return failed("BadTime", { until });
        if (build.until !== until) {
          build.until = until;
          say("snoozed", { build: name, until });
        }
        return ok({ build: name, until });
      }
      if (input === "close") {
        if (build.state === "closed") return ok({ build: name });
        if (build.by !== null && build.by !== who) return failed("NotYours", { by: build.by });
        build.state = "closed";
        build.until = null;
        say("closed", { build: name, by: who });
        return ok({ build: name });
      }
      return failed("UnknownInput", { input });
    };

    const app: App = {
      send: async (id, input, payload) => {
        const before = saved.replies[id];
        if (before !== undefined) return before;
        const reply = act(input, payload);
        saved.replies[id] = reply;
        save();
        return reply;
      },
      read: async (name, argument) => {
        const given = (argument ?? {}) as { build?: string; who?: string; now?: number };
        if (name === "build") {
          const build = saved.builds[given.build ?? ""];
          return ok(build === undefined ? null : { build: given.build, ...build });
        }
        if (name === "inbox") return ok(list("ready", given.now ?? 0));
        if (name === "mine") return ok(list("taken", given.now ?? 0, given.who ?? ""));
        if (name === "waiting")
          return ok(
            sorted(Object.keys(saved.builds)).filter(
              (key) => saved.builds[key]?.state === "waiting",
            ),
          );
        return failed("UnknownQuestion", { name });
      },
      events: async () => saved.events.map((event) => ({ ...event })),
      reopen: async () => {
        saved = load();
      },
      close: async () => {},
    };
    return app;
  };

export const mine: Open = make();
