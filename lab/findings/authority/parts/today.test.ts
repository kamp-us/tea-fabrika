/** Today's product, and the ledger candidate once its notes are big enough for a snapshot. */
import { check } from "./check.ts";

check("today", "today", {
  "ledger_entries[inbox/]": ["parted", "parted"],
  "ledger_entries[journal/]": ["same", "parted"],
  "ledger_entries[processes/]": ["same", "parted"],
});
check(
  "ledger, notes big enough for a snapshot",
  "ledger",
  {
    "ledger_entries[inbox/]": ["parted", "parted"],
    "ledger_entries[snapshots/]": ["parted", "parted"],
    "ledger_entries[steps/]": ["same", "same"],
  },
  { two: 70_000, three: 600_000 },
);
