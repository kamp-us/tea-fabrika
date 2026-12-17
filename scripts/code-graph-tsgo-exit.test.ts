// Ticket 2758: the code-graph patch's `dist/tsgo-exit.js`, the rules that need no process. `explain` writes the one
// line the CLI prints when its tsgo server died, `isGone` tells a dead server's request error from any other, and
// `exitOf` and `TsgoServerExited.reason` read why it died from what Node has seen. A stand-in child (an event
// emitter with the two fields) carries the `exit` event, so these laws run on every pull request; the real death is
// in code-graph-tsgo-exit.integration.test.ts. Plants are in the commit body.
import { EventEmitter } from "node:events";
import { constants } from "node:os";

import {
  exitOf,
  explain,
  isGone,
  TsgoServerExited,
  type ExitReason,
} from "@demlik/code-graph/dist/tsgo-exit.js";
import fc from "fast-check";
import { afterEach, expect, it, vi } from "vitest";

const isSignal = (name: string): name is NodeJS.Signals => Object.hasOwn(constants.signals, name);

/** Every signal Node names on this machine. */
const SIGNALS = Object.keys(constants.signals).filter(isSignal);

/** (a) Why a server stopped: any signal Node names, any exit code, or no known cause. */
const Reasons: fc.Arbitrary<ExitReason> = fc.oneof(
  fc.constantFrom(...SIGNALS).map((signal) => ({ _tag: "signal", signal }) as const),
  fc.integer({ min: 0, max: 255 }).map((code) => ({ _tag: "code", code }) as const),
  fc.constant({ _tag: "unknown" } as const),
);

/** The reasons an `exit` event can carry: Node always gives it a code or a signal. */
const Exits: fc.Arbitrary<ExitReason> = Reasons.filter((reason) => reason._tag !== "unknown");

const KILLED: ExitReason = { _tag: "signal", signal: "SIGKILL" };

/** An `Error` with a system error code, the shape Node's `writeSync` throws. */
const systemError = (message: string, code: string): Error =>
  Object.assign(new Error(message), { code });

/** native-preview's EOF text, as its `eofError` builds it in dist/api/syncChannel.js. */
const eofText = (detail: string): string =>
  `Unexpected EOF while reading from child process (${detail})`;

/** (b) A write to a pipe with no reader. */
const Epipes = fc.string().map((message) => systemError(message, "EPIPE"));

/** (c) The channel's three EOF errors. */
const Eofs = fc
  .oneof(
    fc.constantFrom(...SIGNALS).map((signal) => `killed by signal ${signal}`),
    fc.integer({ min: 0, max: 255 }).map((code) => `exited with code ${code}`),
    fc.constant("unknown reason"),
  )
  .map((detail) => new Error(eofText(detail)));

/** (d) Near misses: each looks like one of the two at first sight and is neither. */
const NearMisses: fc.Arbitrary<unknown> = fc.oneof(
  fc
    .tuple(
      fc.string(),
      fc.constantFrom("ECONNRESET", "EAGAIN", "EBADF", "ESPIPE", "EPIPE ", "epipe"),
    )
    .map(([message, code]) => systemError(message, code)),
  fc.string().map((tail) => new Error(`EPIPE: broken pipe, write${tail}`)),
  fc.string({ minLength: 1 }).map((head) => new Error(`${head}${eofText("unknown reason")}`)),
  fc.constant(new Error("SyncRpcChannel is closed")),
  fc.constant(eofText("unknown reason")),
  fc.constant(undefined),
  fc.constant({ code: "EPIPE", message: "EPIPE: broken pipe, write" }),
);

/** The child fields Node sets once it has seen an exit for `reason`; both null while it has not. */
const fieldsOf = (reason: ExitReason) => ({
  exitCode: reason._tag === "code" ? reason.code : null,
  signalCode: reason._tag === "signal" ? reason.signal : null,
});

/** A stand-in child: the two fields and the `exit` event, as a `ChildProcess` has them. */
class StandIn extends EventEmitter {
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;

  /** Node's order: the fields are set, then `exit` is emitted with them. */
  exit(reason: ExitReason): void {
    const { exitCode, signalCode } = fieldsOf(reason);
    this.exitCode = exitCode;
    this.signalCode = signalCode;
    this.emit("exit", exitCode, signalCode);
  }
}

afterEach(() => {
  vi.useRealTimers();
});

// Plant L1: add the hint for every signal; or print the code for a signal reason; or add the hint to exit code 137.
it("L1 explain gives one line that names the signal or exit code, and says out of memory exactly for SIGKILL", () => {
  fc.assert(
    fc.property(Reasons, (reason) => {
      const line = explain(reason);
      const inner = /^tsgo server exited \((.*)\)$/.exec(line)?.[1];

      expect(line).not.toContain("\n");
      expect(inner).toBeDefined();
      expect(inner?.includes("likely out of memory")).toBe(
        reason._tag === "signal" && reason.signal === "SIGKILL",
      );

      switch (reason._tag) {
        case "signal":
          expect(inner?.startsWith(`signal ${reason.signal}`)).toBe(true);
          break;
        case "code":
          expect(inner).toBe(`exit code ${reason.code}`);
          break;
        case "unknown":
          expect(inner).toBe("cause unknown");
          break;
      }
    }),
    {
      examples: [
        [KILLED],
        [{ _tag: "signal", signal: "SIGTERM" }],
        [{ _tag: "code", code: 0 }],
        [{ _tag: "code", code: 137 }],
      ],
    },
  );
});

it.each([
  [KILLED, "tsgo server exited (signal SIGKILL, likely out of memory)"],
  [{ _tag: "signal", signal: "SIGSEGV" }, "tsgo server exited (signal SIGSEGV)"],
  [{ _tag: "code", code: 2 }, "tsgo server exited (exit code 2)"],
  [{ _tag: "unknown" }, "tsgo server exited (cause unknown)"],
] satisfies ReadonlyArray<readonly [ExitReason, string]>)(
  "format: explain(%o) is %s",
  (reason, line) => {
    expect(explain(reason)).toBe(line);
  },
);

// Plant L2: match /EOF/ anywhere in the message; or accept any code ending in PIPE; or check `code === "EPIPE"` only;
// or give `exitOf` a reason before Node set a field.
it("L2 isGone is true for an EPIPE or the channel's EOF and false for every near miss, and exitOf reads Node's fields", () => {
  fc.assert(
    fc.property(fc.oneof(Epipes, Eofs), (error) => {
      expect(isGone(error)).toBe(true);
    }),
  );
  fc.assert(
    fc.property(NearMisses, (error) => {
      expect(isGone(error)).toBe(false);
    }),
  );
  fc.assert(
    fc.property(Reasons, (reason) => {
      expect(exitOf(fieldsOf(reason))).toEqual(reason._tag === "unknown" ? null : reason);
    }),
    { examples: [[KILLED], [{ _tag: "unknown" }]] },
  );
});

// Plant L5: resolve `unknown` at once instead of waiting; or never read the fields Node already set; or keep the
// timer after the event (fake time then finds one left).
it("L5 reason() gives the exit Node has seen, else the next exit event, else cause unknown once its cap passes", async () => {
  await fc.assert(
    fc.asyncProperty(Exits, fc.constantFrom("seen", "later", "never"), async (reason, when) => {
      vi.useFakeTimers();
      const child = new StandIn();
      const cause = systemError("EPIPE: broken pipe, write", "EPIPE");

      if (when === "seen") {
        child.exit(reason);
      }

      const error = new TsgoServerExited(child, { cause });
      const read = error.reason();

      if (when === "later") {
        await vi.advanceTimersByTimeAsync(0);
        child.exit(reason);
      }

      if (when === "never") {
        let early = false;
        void read.then(() => {
          early = true;
        });
        await vi.advanceTimersByTimeAsync(0);
        expect(early).toBe(false);
      }

      // Once the reason is known, nothing of the wait is left to hold the loop open.
      const left = when === "never" ? 0 : vi.getTimerCount() + child.listenerCount("exit");
      await vi.runAllTimersAsync();

      expect(await read).toEqual(when === "never" ? { _tag: "unknown" } : reason);
      expect(left).toBe(0);
      expect(child.listenerCount("exit")).toBe(0);
      expect(error).toBeInstanceOf(Error);
      expect(error.name).toBe("TsgoServerExited");
      expect(error.cause).toBe(cause);
      vi.useRealTimers();
    }),
    {
      examples: [
        [KILLED, "later"],
        [KILLED, "seen"],
        [KILLED, "never"],
      ],
    },
  );
});
