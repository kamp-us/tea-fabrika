/**
 * The hidden start checks and the clients' scripts of three applications, through ONE door for each API in place of
 * the six host files the authors wrote. The programs are the authors' first builds, untouched.
 */
import { describe, expect, it } from "vitest";

import { Inbox } from "../inbox/c2/contract.ts";
import { InboxLive } from "../inbox/c2/program.ts";
import { play as playInbox } from "../inbox/client/run.ts";
import { inbox } from "../inbox/rival/inbox.ts";
import { startChecks as inboxChecks } from "../inbox/tester/checks.ts";
import { Outline, OutlineLive } from "../outline/c2/outline.ts";
import { play as playOutline } from "../outline/client/run.ts";
import { outline } from "../outline/rival/program.ts";
import { startChecks as outlineChecks } from "../outline/tester/checks.ts";
import type { Open } from "../port.ts";
import { Reservations, ReservationsLive } from "../reservations/c2/program.ts";
import { play as playReservations } from "../reservations/client/run.ts";
import * as ChangedC2 from "../reservations/maintainer/c2/program.ts";
import { reservations as changedRival } from "../reservations/maintainer/rival/reservations.ts";
import * as Changed2C2 from "../reservations/maintainer2/c2/program.ts";
import { reservations as changed2Rival } from "../reservations/maintainer2/rival/reservations.ts";
import { reservations } from "../reservations/rival/reservations.ts";
import { changeChecks, startChecks as reservationsChecks } from "../reservations/tester/checks.ts";
import { door as c2 } from "./c2.ts";
import { door as rival } from "./rival.ts";

const doors: ReadonlyArray<
  readonly [string, Open, (name: string, open: Open) => void, (open: Open) => Promise<any>]
> = [
  [
    "reservations, candidate 2",
    c2(Reservations, ReservationsLive),
    reservationsChecks,
    playReservations,
  ],
  ["reservations, the rival", rival(reservations), reservationsChecks, playReservations],
  ["inbox, candidate 2", c2(Inbox, InboxLive), inboxChecks, playInbox],
  ["inbox, the rival", rival(inbox), inboxChecks, playInbox],
  ["outline, candidate 2", c2(Outline, OutlineLive), outlineChecks, playOutline],
  ["outline, the rival", rival(outline), outlineChecks, playOutline],
];

for (const [name, open, checks] of doors) checks(`one door: ${name}`, open);

describe("the clients' scripts through the one door", () => {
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
const first = { c2: c2(Reservations, ReservationsLive), rival: rival(reservations) };
changeChecks(
  "one door: the first maintainer, candidate 2",
  first.c2,
  c2(ChangedC2.Reservations, ChangedC2.ReservationsLive),
);
changeChecks("one door: the first maintainer, the rival", first.rival, rival(changedRival));
changeChecks(
  "one door: the second maintainer, candidate 2",
  first.c2,
  c2(Changed2C2.Reservations, Changed2C2.ReservationsLive),
);
changeChecks("one door: the second maintainer, the rival", first.rival, rival(changed2Rival));
