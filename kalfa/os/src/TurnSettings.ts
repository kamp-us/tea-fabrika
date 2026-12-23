import { Setting } from "@kalfa/config";
import { Schema } from "effect";

/** The dollars one job may spend on paid turns before its person is asked. */
const budget = Setting.make(
  "turns.budget",
  Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
).pipe(
  // Zero covers no turn, so each one waits and says so.
  Setting.withDefault(30),
  Setting.files(["repo"]),
  Setting.fileOnly,
  Setting.withDescription(
    "The dollars one job may spend on paid turns before its person is asked. A turn that reports no cost in dollars adds nothing to it, and after ten of those the person is asked too. At 0 no paid turn starts.",
  ),
);
export const TurnSettings = { budget };
