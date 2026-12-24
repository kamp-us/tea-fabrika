/** The models that keep a log and one more thing beside it: a snapshot, or an inbox. */
import { check } from "./check.ts";

check("record, a snapshot every 3 lines", "record, a snapshot every 3 lines", { kalfa_record: ["parted", "parted"], kalfa_snapshot: ["same", "same"] });
check("component, notes big enough for a snapshot", "component", { snapshots: ["same", "same"], steps: ["parted", "parted"] }, { two: 20_000, three: 120_000 });
check("ledger", "ledger", { "ledger_entries[inbox/]": ["parted", "parted"], "ledger_entries[steps/]": ["same", "same"] });
