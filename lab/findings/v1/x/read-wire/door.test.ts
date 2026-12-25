/**
 * COPY of `../door-rpc/door.test.ts`: the same judge on the door that keeps a bug's text at home.
 *
 * The judge of `../../study/door/door.test.ts`, with the door of this folder in place of the hand-made one. The
 * rival's rows are taken out: it has no `RpcGroup`.
 */
import { describe, expect, it } from "vitest";

import { Inbox } from "../../study/inbox/c2/contract.ts";
import { InboxLive } from "../../study/inbox/c2/program.ts";
import { play as playInbox } from "../../study/inbox/client/run.ts";
import { startChecks as inboxChecks } from "../../study/inbox/tester/checks.ts";
import { Outline, OutlineLive } from "../../study/outline/c2/outline.ts";
import { play as playOutline } from "../../study/outline/client/run.ts";
import { startChecks as outlineChecks } from "../../study/outline/tester/checks.ts";
import type { Open } from "../../study/port.ts";
import { Reservations, ReservationsLive } from "../../study/reservations/c2/program.ts";
import { play as playReservations } from "../../study/reservations/client/run.ts";
import * as ChangedC2 from "../../study/reservations/maintainer/c2/program.ts";
import * as Changed2C2 from "../../study/reservations/maintainer2/c2/program.ts";
import {
  changeChecks,
  startChecks as reservationsChecks,
} from "../../study/reservations/tester/checks.ts";
import { door as c2 } from "./door.ts";

const doors: ReadonlyArray<
  readonly [string, Open, (name: string, open: Open) => void, (open: Open) => Promise<any>]
> = [
  [
    "reservations, candidate 2",
    c2(Reservations, ReservationsLive),
    reservationsChecks,
    playReservations,
  ],
  ["inbox, candidate 2", c2(Inbox, InboxLive), inboxChecks, playInbox],
  ["outline, candidate 2", c2(Outline, OutlineLive), outlineChecks, playOutline],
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

// The change: both maintainers' changed programs through the same door. Neither needs a host file of its own, and
// the list of failure names that one maintainer had to extend is gone.
const first = c2(Reservations, ReservationsLive);
changeChecks(
  "upstream door: the first maintainer, candidate 2",
  first,
  c2(ChangedC2.Reservations, ChangedC2.ReservationsLive),
);
changeChecks(
  "upstream door: the second maintainer, candidate 2",
  first,
  c2(Changed2C2.Reservations, Changed2C2.ReservationsLive),
);
