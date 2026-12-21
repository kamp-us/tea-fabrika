import { Predicate, Schedule } from "effect";

/** How long a program waits before it asks a provider again: longer each time, up to about five seconds. */
export const retryDelay = Schedule.min([
  Schedule.exponential("100 millis", 1.5),
  Schedule.spaced("5 seconds"),
]).pipe(Schedule.jittered);

/** The host found no provider for the call, so no call was made and the same one can be tried again. */
export const isUnavailable = Predicate.isTagged("BindingUnavailable");
