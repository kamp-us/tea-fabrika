import { Setting } from "@kalfa/config";
import { Schema } from "effect";

/** The dollars one job may spend on paid turns before its person is asked. Without a value no paid turn starts. */
const budget = Setting.make(
  "turns.budget",
  Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
).pipe(
  // Nobody chose an amount yet. Zero covers no turn, so each one waits and says so.
  Setting.withDefault(0),
  Setting.files(["repo"]),
  Setting.fileOnly,
  Setting.withDescription(
    "The dollars one job may spend on paid turns before its person is asked. A turn that reports no cost in dollars does not count. Without it no paid turn starts.",
  ),
);
export const TurnSettings = { budget };
