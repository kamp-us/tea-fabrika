// V12b of ticket 3842: what the reviewer finds in its folder, with real Git and real folders. Only the agent and the project's answers are stand-ins.
import { expect, it } from "@effect/vitest";
import * as Agent from "@kalfa/agents/program";
import { Effect } from "effect";

import { really, world as computer } from "./EditsReal.test-support.ts";
import { type Disk, worldOn } from "./Reviewer.test-support.ts";
import { homes, LEAVE } from "./ReviewHomes.test-support.ts";
import { endOf } from "./ReviewRows.ts";

const scene = Effect.gen(function* () {
  const { real, root } = yield* computer;
  const folders = yield* homes(root + "/sessions", root + "/ours");
  const commits = [real.base, real.elsewhere] as const;
  const disk: Disk<typeof commits> = {
    git: real.git,
    commits,
    home: (origin) => ({
      ...folders.home(origin),
      read: () => Effect.die("read by hand"),
    }),
    begin: (origin, commit) =>
      Effect.orDie(
        Effect.andThen(folders.make(origin), folders.refill(commit, folders.home(origin))),
      ),
    reads: folders.reads,
    refill: (port) => (commit, home) => {
      const { read } = homeOf(home.folder);
      return folders.refill(commit, {
        folder: home.folder,
        read: (...args) => port("fill", home.folder, read(...args)),
      }) as Effect.Effect<never>;
    },
  };
  const homeOf = (folder: string) => {
    const [found] = w.ran().filter(({ origin }) => folders.home(origin).folder === folder);
    return folders.home(found!.origin);
  };
  const w = yield* worldOn(disk);
  return { w, folders };
});

const commits = { older: [1, 0], newer: [0, 1], "the same": [1, 1] } as const;
const befores = {
  "is open": "open",
  "was closed by a restart": "closed",
  "never ran": "never",
} as const;
const leftovers = {
  nothing: "true",
  "changes, a commit, files and settings of its own": LEAVE,
  "a half full folder": "git rm -r -q --cached . && rm -rf .git/HEAD a.txt d",
  "no folder at all": 'rm -rf "$PWD"',
} as const;
const cases = Object.entries(commits).flatMap(([which, [first, second]]) =>
  Object.entries(befores).flatMap(([name, before]) =>
    Object.entries(leftovers)
      .filter(([, script]) => before !== "never" || script === "true")
      .map(([left, script]) => ({ which, first, second, name, before, left, script })),
  ),
);
// Plants: skip the fill; give each commit a folder of its own.
it.live.each(cases)(
  "V12b a reviewer finds $which commit whole and alone in the one folder of its conversation, which $name, after $left",
  ({ first, second, before, script }) =>
    really(
      Effect.gen(function* () {
        const { w, folders } = yield* scene;
        const [one, two] = [w.commits[first]!, w.commits[second]!];
        yield* w.life((reviewer) =>
          Effect.gen(function* () {
            if (before === "never") {
              // It was asked for with a commit that it never got.
              yield* w.review(reviewer, "r1", one, { until: "asked" });
              const turn = (yield* w.rows).turnOf("r1")!;
              return yield* w.save(endOf(turn, { _tag: "none", why: "changed" }));
            }
            yield* w.review(reviewer, "r1", one);
            yield* folders.inside(w.ran()[0]!.origin, script);
            return before === "open" ? yield* w.review(reviewer, "r2", two) : undefined;
          }),
        );
        if (before !== "open") {
          w.restart("together");
          yield* w.life((reviewer) => w.review(reviewer, "r2", two));
        }
        const ran = w.ran();
        // `reads` says no commit, or dies, where anything else is there.
        expect(ran.map(({ read }) => read)).toEqual(before === "never" ? [two] : [one, two]);
        const [asked, last] = [...w.turns.values()];
        expect(Agent.key(last!.origin)).toBe(Agent.key(asked!.origin));
        expect(yield* folders.inside(last!.origin, "ls")).toBe(
          yield* folders.inside(last!.origin, "git ls-tree --name-only HEAD | grep -v '^\\.'"),
        );
        expect(w.faults).toEqual([]);
      }),
    ),
  60_000,
);
