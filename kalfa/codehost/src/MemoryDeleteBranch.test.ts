import { expect, it } from "@effect/vitest";
import { Context, Effect, Layer, Option, Result } from "effect";

import { scene } from "./CodeHost.test-support.ts";
import * as CodeHost from "./CodeHost.ts";
import { deleteBranchSuite, depth, target } from "./DeleteBranchTest.test-support.ts";
import { HostRefused } from "./Errors.ts";
import * as Memory from "./MemoryHost.ts";

deleteBranchSuite(
  Effect.fnUntraced(function* (t, seed, trouble) {
    let host = Memory.empty;
    for (const repository of [t.repository, t.other])
      for (const id of [t.expected, t.moved])
        host = Result.getOrThrow(
          Memory.hold(host, repository, id, { parents: [], message: "", files: new Map() }),
        );
    for (const [repository, branch, id] of seed)
      host = Result.getOrThrow(Memory.point(host, repository, branch, Option.some(id)));
    if (trouble !== "none")
      host = Memory.trouble(
        host,
        "deleteBranch",
        trouble === "refused"
          ? new HostRefused({ reason: "denied" })
          : new Memory.Unclear({ applies: trouble === "applied" }),
      );
    const context = yield* Layer.build(Memory.layer(host, t.settings));
    return {
      writer: Context.get(context, CodeHost.DeleteBranchWriter),
      refs: Memory.get.pipe(
        Effect.provideContext(context),
        Effect.map(({ repositories }) =>
          [...repositories].flatMap(([repository, store]) =>
            [...store.branches].map(([branch, id]) => [repository, branch, id] as const),
          ),
        ),
      ),
    };
  }),
);

it.effect.prop(
  "D1 deletion is a frozen value with only the exact target on its span",
  { scene },
  ({ scene }) =>
    Effect.sync(() => {
      const { write, repository, branch, expected } = target(scene);
      for (const value of [
        write,
        write.attributes,
        Object.getPrototypeOf(write),
        write.constructor,
      ])
        expect(Object.isFrozen(value)).toBe(true);
      expect(write.name).toBe("deleteBranch");
      expect(write.attributes).toEqual({
        "kalfa.codehost.repository": repository,
        "vcs.ref.head.name": branch,
        "vcs.ref.head.revision": expected,
      });
      expect(write.answered()).toEqual({});
    }),
  depth,
);
