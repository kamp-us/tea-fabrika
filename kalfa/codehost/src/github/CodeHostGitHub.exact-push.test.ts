import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { grantScene, grantWorld, StandInProof } from "../AccessGrant.test-support.ts";
import * as AccessGrant from "../AccessGrant.ts";
import { SEED } from "../CodeHost.test-support.ts";
import {
  grantWith,
  seen,
  STEPS,
  TOKEN_ROUTE,
  type TokenJson,
  without,
} from "./Grants.test-support.ts";

const options = { exactComment: false, exactPush: true };
const RUNS = { arbitrary: { runs: 100, seed: SEED } };

it.effect.prop(
  "exact push: only the two raw one-repository token answers permit a grant",
  { drawn: grantScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = grantWorld(drawn);
      const ask = AccessGrant.ask(world.repository, ["push"], { proof: StandInProof });
      const change = (fields: object) => (written: TokenJson) => ({ ...written, ...fields });
      const permissions = (fields: object) => change({ permissions: fields });
      const other = { id: 1, name: "other", full_name: world.sibling };
      for (const wider of [false, true]) {
        for (const token of [permissions({ contents: "write" }), (written: TokenJson) => written]) {
          const { answer, now } = yield* grantWith(world, ask, wider, { options, token });
          expect(seen(answer)).toBe("a grant of [push]");
          expect(now.sent.map((request) => request.route)).toEqual(STEPS);
          expect(now.sent.find((request) => request.route === TOKEN_ROUTE)?.body).toEqual({
            repositories: [world.repository.split("/").slice(1).join("/")],
            permissions: { contents: "write" },
          });
          expect(now.revoked).toEqual([]);
        }

        const rejected = [
          [
            "a permission that adds no action",
            permissions({ contents: "write", issues: "read" }),
            "HostUnreadable",
          ],
          ["less than contents: write", permissions({ contents: "read" }), "HostUnreadable"],
          ["a higher level", permissions({ contents: "admin" }), "HostUnreadable"],
          ["a wider action", permissions({ contents: "write", issues: "write" }), "HostUnreadable"],
          [
            "an unnamed permission",
            permissions({ contents: "write", workflows: "write" }),
            "HostUnreadable",
          ],
          [
            "an elevated metadata level",
            permissions({ contents: "write", metadata: "write" }),
            "HostUnreadable",
          ],
          ["all scope", change({ repository_selection: "all" }), "HostUnreadable"],
          [
            "no scope",
            (written: TokenJson) => without(written, ["repository_selection"]),
            "HostUnreadable",
          ],
          [
            "no repositories",
            (written: TokenJson) => without(written, ["repositories"]),
            "HostUnreadable",
          ],
          ["another repository", change({ repositories: [other] }), "GrantRefused repositories"],
          [
            "an extra repository",
            (written: TokenJson) => ({
              ...written,
              repositories: [...(written.repositories ?? []), other],
            }),
            "GrantRefused repositories",
          ],
          ["a single file restriction", change({ single_file: "proof.txt" }), "HostUnreadable"],
        ] as const;

        for (const [label, token, failure] of rejected) {
          const { answer, now } = yield* grantWith(world, ask, wider, { options, token });
          expect(seen(answer), label).toBe(failure);
          expect(now.handed, label).toHaveLength(1);
          expect(now.revoked, label).toEqual(now.handed);
        }

        const { answer, now } = yield* grantWith(world, ask, wider, { options, tokenStatus: 200 });
        expect(seen(answer), "a success other than 201").toBe("HostUnreadable");
        expect(now.handed).toHaveLength(1);
        expect(now.revoked).toEqual(now.handed);
      }
    }),
  RUNS,
);

it.effect.prop(
  "exact push: a different action or a mixed ask is refused without contacting GitHub",
  { drawn: grantScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = grantWorld(drawn);
      const other = drawn.one === "push" ? "read" : drawn.one;
      const alternatives = [[other], ["push", other]] as const;
      for (const actions of alternatives) {
        const ask = AccessGrant.ask(world.repository, actions, { proof: StandInProof });
        const { answer, now } = yield* grantWith(world, ask, true, { options });
        expect(seen(answer), actions.join(", ")).toBe("HostRefused grant");
        expect(now.sent).toEqual([]);
      }
    }),
  RUNS,
);
