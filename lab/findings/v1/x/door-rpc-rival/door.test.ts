/** The judge of `../../study/door/door.test.ts`, the rival's rows, through upstream's server. */
import { describe, expect, it } from "vitest";

import { play as playInbox } from "../../study/inbox/client/run.ts";
import { inbox } from "../../study/inbox/rival/inbox.ts";
import { startChecks as inboxChecks } from "../../study/inbox/tester/checks.ts";
import { play as playOutline } from "../../study/outline/client/run.ts";
import { outline } from "../../study/outline/rival/program.ts";
import { startChecks as outlineChecks } from "../../study/outline/tester/checks.ts";
import type { Open } from "../../study/port.ts";
import { play as playReservations } from "../../study/reservations/client/run.ts";
import { reservations as changed } from "../../study/reservations/maintainer/rival/reservations.ts";
import { reservations as changed2 } from "../../study/reservations/maintainer2/rival/reservations.ts";
import { reservations } from "../../study/reservations/rival/reservations.ts";
import {
  changeChecks,
  startChecks as reservationsChecks,
} from "../../study/reservations/tester/checks.ts";
import { door } from "./door.ts";
import * as Questions from "./questions.ts";

const first = door(reservations, Questions.reservations);
const doors: ReadonlyArray<
  readonly [string, Open, (name: string, open: Open) => void, (open: Open) => Promise<any>]
> = [
  ["reservations, the rival", first, reservationsChecks, playReservations],
  ["inbox, the rival", door(inbox, Questions.inbox), inboxChecks, playInbox],
  ["outline, the rival", door(outline, Questions.outline), outlineChecks, playOutline],
];

for (const [name, open, checks] of doors) checks(`upstream door: ${name}`, open);

describe("the clients' scripts through the upstream door", () => {
  for (const [name, open, , play] of doors)
    it(name, async () => {
      const outcome = await play(open);
      // The inbox client calls it `firstDiff`, the two others `first`.
      expect("firstDiff" in outcome ? outcome.firstDiff : outcome.first).toBe(null);
      expect((outcome.rows ?? outcome.steps).length).toBeGreaterThan(20);
    });
});

changeChecks(
  "upstream door: the first maintainer, the rival",
  first,
  door(changed, Questions.changedReservations),
);
changeChecks(
  "upstream door: the second maintainer, the rival",
  first,
  door(changed2, Questions.changedReservations),
);
