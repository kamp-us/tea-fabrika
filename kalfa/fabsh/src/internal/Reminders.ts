import type { Effect, Stream } from "effect";

const modes = ["mentions", "all", "quiet"] as const;
type Mode = (typeof modes)[number];
/** What still waits for this reader in the room. The host counts it, never the screen. */
export interface Reminder {
  readonly unread: number;
  readonly mentions: number;
  readonly mode: Mode;
  /** An unread post that the reader's setting flags. */
  readonly flagged: boolean;
  /** A new post that no prompt of this reader has alerted for yet. */
  readonly alert: boolean;
  /** A choice that the project has not confirmed yet. */
  readonly waiting: boolean;
  /** Where the last choice left something unread that this view has not shown. */
  readonly gap: "above" | "below" | undefined;
}
type Reminding =
  | { readonly mode: Mode }
  | { readonly revision: number; readonly through: string; readonly displayed: readonly string[] };
export interface Reminders {
  readonly changes: Stream.Stream<Reminder | undefined>;
  readonly act: (action: Reminding) => Effect.Effect<void>;
}
/** Why Mark read did nothing. */
export const skipped = {
  above: "Unread posts above. Scroll up to read them first.",
  below: "This post has more below. Read it first.",
};
export const after = (mode: Mode) => modes[(modes.indexOf(mode) + 1) % modes.length]!;
export const counts = ({ unread, mentions }: Reminder) =>
  unread + " unread · " + mentions + " mention" + (mentions === 1 ? "" : "s");
export const controls = (reminder: Reminder) => [
  counts(reminder) + "   A " + reminder.mode[0]!.toUpperCase() + reminder.mode.slice(1),
  reminder.waiting ? "Waiting for the project" : "M Mark read through here",
];
