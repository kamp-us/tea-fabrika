/** The judge of `../../study/door/door.test.ts`, its candidate 2 half, on the door of this folder. */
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
import * as Changed from "../../study/reservations/maintainer/c2/program.ts";
import * as Changed2 from "../../study/reservations/maintainer2/c2/program.ts";
import {
  changeChecks,
  startChecks as reservationsChecks,
} from "../../study/reservations/tester/checks.ts";
import { door } from "./c2.ts";

const doors: ReadonlyArray<
  readonly [string, Open, (name: string, open: Open) => void, (open: Open) => Promise<any>]
> = [
  ["reservations", door(Reservations, ReservationsLive), reservationsChecks, playReservations],
  ["inbox", door(Inbox, InboxLive), inboxChecks, playInbox],
  ["outline", door(Outline, OutlineLive), outlineChecks, playOutline],
];

for (const [name, open, checks] of doors) checks(`the door on \`said\`: ${name}`, open);

describe("the clients' scripts through the door on `said`", () => {
  for (const [name, open, , play] of doors)
    it(name, async () => {
      const outcome = await play(open);
      expect("firstDiff" in outcome ? outcome.firstDiff : outcome.first).toBe(null);
      expect((outcome.rows ?? outcome.steps).length).toBeGreaterThan(20);
    });
});

const first = door(Reservations, ReservationsLive);
changeChecks("first maintainer", first, door(Changed.Reservations, Changed.ReservationsLive));
changeChecks("second maintainer", first, door(Changed2.Reservations, Changed2.ReservationsLive));
