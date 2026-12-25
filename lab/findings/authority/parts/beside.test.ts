/** The models that keep a log and one more thing beside it: a snapshot, or an inbox. */
// At `1d85a16` (record) and `3919df3` (component) the records were `parted` here: `results/parts/before-the-fix/`.
import { check } from "./check.ts";

check("record, a snapshot every 3 lines", "record, a snapshot every 3 lines", {
  kalfa_record: ["decides", "decides"],
  kalfa_snapshot: ["same", "same"],
});
check(
  "component, notes big enough for a snapshot",
  "component",
  { snapshots: ["same", "same"], steps: ["decides", "decides"] },
  { two: 20_000, three: 120_000 },
);
check("ledger", "ledger", {
  "ledger_entries[inbox/]": ["parted", "parted"],
  "ledger_entries[steps/]": ["same", "same"],
});
