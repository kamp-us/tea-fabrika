// Real homes for a reviewer's conversations: folders on this computer that our own fill puts a commit in, and an agent that leaves its own work
// there. Real programs run, so only an integration law imports this file.
import { createHash } from "node:crypto";

import * as Agent from "@kalfa/agents/program";
import { CommitId } from "@kalfa/git/CommitId";
import { Duration, Effect, Schema } from "effect";

import type { Closed } from "./Edits.test-support.ts";
import { shells } from "./EditsReal.test-support.ts";
import { type Home, refilling } from "./SessionFill.ts";

const LIMIT = { bytes: 1_000_000, time: Duration.minutes(1) };
/** Changes, a commit and settings of its own, as an agent may leave them. */
export const LEAVE = `
echo mine > left.txt
git add -A
git -c user.name=agent -c user.email=agent@example.invalid commit -q -m mine
git config core.hooksPath /nonexistent
echo more >> left.txt
mkdir -p sub
echo x > sub/x
rm -f good a.txt
`;

/** The homes in `root`, filled from our bare repository `store`. They stay for a later life. */
export const homes = Effect.fnUntraced(function* (root: string, store: string) {
  const { shell, read } = yield* shells;
  /** A session's home, by a name that a folder may have. */
  const at = (origin: Agent.Origin) =>
    `${root}/${createHash("sha256").update(Agent.key(origin)).digest("hex")}`;
  const home = (origin: Agent.Origin): Home<Closed> => ({
    folder: at(origin) + "/tree",
    scratch: at(origin) + "/scratch",
    read: read({ HOME: at(origin) }),
  });
  const inside = (origin: Agent.Origin, script: string) =>
    shell(script, { cwd: home(origin).folder, home: at(origin) });
  return {
    home,
    inside,
    refill: refilling({ store, read: read({}) }, LIMIT),
    /** Makes the folders of a session that starts. */
    make: (origin: Agent.Origin) =>
      shell(`mkdir -p "${home(origin).folder}" "${home(origin).scratch}"`, {
        cwd: root,
        home: root,
      }),
    /** The commit that an agent finds in its folder. It must be there whole, and nothing else beside it. */
    reads: Effect.fnUntraced(function* (origin: Agent.Origin) {
      const [commit = "", ...rest] = (yield* inside(
        origin,
        "git rev-parse HEAD; git status --porcelain --ignored; git config --get core.hooksPath || true",
      ))
        .trim()
        .split("\n");
      if (rest.some((line) => line && line !== "/dev/null"))
        return yield* Effect.die("left over: " + rest.join(", "));
      return Schema.decodeUnknownSync(CommitId)(commit);
    }),
  };
});
