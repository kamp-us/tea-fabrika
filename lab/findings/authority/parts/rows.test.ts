/** The models that keep the state in rows of its own, beside the mark that says an input was handled. */
import { check } from "./check.ts";

const parted = ["parted", "parted"] as const;

check("sql", "sql", {
  kalfa_inbox: parted,
  kalfa_outbox: parted,
  note: parted,
  sequence: parted,
  undo_log: parted,
});
check("cluster", "cluster", {
  cluster_messages: parted,
  cluster_replies: parted,
  "kalfa_state[undo's row]": parted,
  "kalfa_state[all other rows]": parted,
});
check("workflow", "workflow", {
  cluster_messages: parted,
  cluster_replies: parted,
  "kalfa_state[undo's row]": parted,
  "kalfa_state[all other rows]": parted,
});
