import { type Cause, Effect, Queue } from "effect";

import { DeliveryId, deliver } from "../Step.ts";
import type { Down, Ended, Name, Pid, Ref } from "./schemas.ts";

/** Whoever watches: one start of a process name, by its mailbox. A watcher that restarts keeps it; a new start of the name is another one. */
interface Watcher {
  readonly mailbox: Queue.Enqueue<unknown, Cause.Done>;
}

/** One monitor: the pid it is bound to, the name that pid ran under, and its watcher. */
interface Monitor<W extends Watcher> {
  readonly pid: Pid;
  readonly process: Name;
  readonly watcher: W;
}

/** What a demonitor found: the caller's own monitor, now gone; none, fired or never made; or another watcher's, left as it is. */
type Removed = "removed" | "none" | "other";

/** Puts a down message in its watcher's mailbox, as a delivery whose id is `down:<ref>`: one ref fires once. An ended mailbox refuses it. */
const offer = (watcher: Watcher, down: Down): Effect.Effect<void> =>
  Effect.asVoid(
    Queue.offer(watcher.mailbox, deliver(down, { id: DeliveryId.make(`down:${down.ref}`) })),
  );

/**
 * The live monitors of one place, by ref, in the order they were made. The registry calls each method under its lock, so a check and the
 * change it leads to are one move. The watched process is never told.
 */
export class Monitors<W extends Watcher> {
  private readonly byRef = new Map<Ref, Monitor<W>>();

  /** Binds `ref` to the live `pid` of `process`, for `watcher`. */
  add(ref: Ref, process: Name, pid: Pid, watcher: W): void {
    this.byRef.set(ref, { pid, process, watcher });
  }

  /** Stops `ref` when `watcher` holds it. A ref that fired or was never made is none; another watcher's is left as it is. */
  remove(ref: Ref, watcher: W | undefined): Removed {
    const found = this.byRef.get(ref);

    if (found === undefined) {
      return "none";
    }

    if (found.watcher !== watcher) {
      return "other";
    }

    this.byRef.delete(ref);

    return "removed";
  }

  /** `pid` ended with `reason`: each monitor bound to it sends its watcher one down message, in the order they were made, and is gone. */
  fire(pid: Pid, reason: Ended): Effect.Effect<void> {
    const fired = [...this.byRef].filter(([, monitor]) => monitor.pid === pid);

    for (const [ref] of fired) {
      this.byRef.delete(ref);
    }

    return Effect.forEach(
      fired,
      ([ref, monitor]) =>
        offer(monitor.watcher, { _tag: "down", ref, process: monitor.process, pid, reason }),
      { discard: true },
    );
  }

  /** The watcher's start of its name ended: its monitors end with it, so a new process under the name gets none of them. */
  dropWatcher(watcher: W): void {
    for (const [ref, monitor] of this.byRef) {
      if (monitor.watcher === watcher) {
        this.byRef.delete(ref);
      }
    }
  }
}

/** The down message of a monitor on a name with no live process, put in the watcher's mailbox at once. */
export const noproc = (watcher: Watcher, ref: Ref, process: Name): Effect.Effect<void> =>
  offer(watcher, { _tag: "down", ref, process, reason: { _tag: "noproc" } });
