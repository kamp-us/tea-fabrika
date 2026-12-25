/**
 * The Notes storage change on the rival with the kernel's migration passed through, and a second migration on top,
 * on both APIs. The same checks as `../../study/notes/maintainer/rival/change.test.ts`.
 */
import { describe, expect, it } from "vitest";

import { open as c2Before } from "../../study/notes/c2/open.ts";
import { playAcross } from "../../study/notes/client/run.ts";
import { open as c2One } from "../../study/notes/maintainer/probe/open.ts";
import { open as rivalByHand } from "../../study/notes/maintainer/rival/open.ts";
import { open as rivalBefore } from "../../study/notes/rival/open.ts";
import { changeChecks, startChecks } from "../../study/notes/tester/checks.ts";
import { open as c2Two } from "./c2-two/open.ts";
import { open as rivalOne } from "./one/open.ts";
import { open as rivalTwo } from "./two/open.ts";

const SWAPS = [0, 1, 3, 5, 8, 13, 21, 28];
const across = (name: string, before: typeof c2Before, after: typeof c2Before) =>
  describe(`the unchanged client across ${name}`, () => {
    for (const n of SWAPS)
      it(`swap after step ${n}`, async () => {
        expect((await playAcross(before, after, n)).first).toBe(null);
      });
  });

across("the control: c2, one migration", c2Before, c2One);
across("the rival, one migration", rivalBefore, rivalOne);
changeChecks("rival one migration", rivalBefore, rivalOne);
startChecks("rival one migration", rivalOne);

across("the rival, version 0 to 2", rivalBefore, rivalTwo);
across("the rival, version 1 to 2", rivalOne, rivalTwo);
changeChecks("rival two migrations", rivalBefore, rivalTwo);
changeChecks("rival two, from one", rivalOne, rivalTwo);
startChecks("rival two migrations", rivalTwo);

across("c2, version 0 to 2", c2Before, c2Two);
across("c2, version 1 to 2", c2One, c2Two);
changeChecks("c2 two migrations", c2Before, c2Two);
changeChecks("c2 two, from one", c2One, c2Two);
startChecks("c2 two migrations", c2Two);

// The stranger's hand-kept layout wrote `byId` at version 0. The migration expects `notes` at version 0.
// The wanted behavior: such a record opens. It is refused instead, with a plain reason, and nothing is lost.
describe("the rival, from the hand-kept layout to one migration", () => {
  it("swap after step 0: no record yet, so it opens", async () => {
    expect((await playAcross(rivalByHand, rivalOne, 0)).first).toBe(null);
  });
  for (const n of SWAPS.slice(1))
    it.fails(`swap after step ${n}`, async () => {
      expect((await playAcross(rivalByHand, rivalOne, n)).first).toBe(null);
    });
});
