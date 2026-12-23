import { expectTypeOf, it } from "@effect/vitest";
import type { CodeHost } from "@kalfa/codehost";
import type * as Local from "@kalfa/codehost/local";
import type { Repository } from "@kalfa/git/Repository";
import type { Ledger } from "@kalfa/ledger";
import type { Effect } from "effect";

import type { Deliveries, Look, QueueHosts } from "./index.ts";
import type { ProjectHost, PublishingHost, QueueingHost, RootedHost } from "./node.ts";

type Values<A> = A[keyof A];
type Given = Parameters<typeof QueueHosts.local>[2];

// Plants: add `Reviews` to `QueueHosts`; then the repository; then put `queue` on `ProjectHost`.
it("P3a type: `QueueHosts` holds reads, the writer that queues and the one that takes out, and never a review, a rule to set, a merge or the repository", () => {
  expectTypeOf<keyof QueueHosts["Service"]>().toEqualTypeOf<
    | "host"
    | "repeats"
    | "holding"
    | "patchSets"
    | "rule"
    | "place"
    | "withdrawn"
    | "begun"
    | "landing"
    | "sameChange"
    | "writer"
    | "withdrawer"
  >();
  expectTypeOf<keyof QueueHosts["Service"]["host"]>().toEqualTypeOf<"get">();
  type Written = Effect.Success<ReturnType<QueueHosts["Service"]["writer"]>>;
  expectTypeOf<Written>().toEqualTypeOf<CodeHost.QueueWriter["Service"]>();
  type TakenOut = Effect.Success<ReturnType<QueueHosts["Service"]["withdrawer"]>>;
  expectTypeOf<TakenOut>().toEqualTypeOf<CodeHost.WithdrawWriter["Service"]>();
  type Held = Values<QueueHosts["Service"]>;
  expectTypeOf<Extract<Held, Repository["Service"]>>().toBeNever();
  expectTypeOf<Extract<Held, Local.Reviews["Service"]>>().toBeNever();
});

it("P3a type: the local form is given only the reads of the queue and of the rules", () => {
  expectTypeOf<keyof Given>().toEqualTypeOf<
    "host" | "patchSets" | "queue" | "rules" | "writer" | "withdrawer"
  >();
  expectTypeOf<keyof Given["queue"]>().toEqualTypeOf<"read" | "merged" | "withdrawn" | "begun">();
  expectTypeOf<keyof Given["rules"]>().toEqualTypeOf<"read">();
});

it("P3a type: only the host of an installer that queues has `queue`, and it needs `QueueHosts` and nothing else of a host", () => {
  expectTypeOf<ProjectHost>().not.toHaveProperty("queue");
  expectTypeOf<RootedHost>().not.toHaveProperty("queue");
  expectTypeOf<PublishingHost>().not.toHaveProperty("queue");
  type Needs<F extends (...args: never[]) => unknown> =
    ReturnType<F> extends Effect.Effect<unknown, unknown, infer R> ? R : never;
  type Recipient = Needs<QueueingHost["bind"]>;
  expectTypeOf<Exclude<Needs<QueueingHost["queue"]>, Recipient>>().toEqualTypeOf<QueueHosts>();
  type Look = ReturnType<ReturnType<typeof Deliveries.bind>["look"]>;
  expectTypeOf<Effect.Services<Look>>().toEqualTypeOf<Ledger | QueueHosts>();
});

// Plants: let a round fail; hand it on without the Ledger it runs on.
it("P3a type: a round over the ended jobs needs `QueueHosts` and nothing else, and never fails", () => {
  expectTypeOf<QueueingHost["settleEnded"]>().toEqualTypeOf<
    Effect.Effect<void, never, QueueHosts>
  >();
  expectTypeOf<PublishingHost>().not.toHaveProperty("settleEnded");
});

// Plant: add `stopped` and `over` to `End`.
it("type: a look says what became of a delivery whose job goes on, and never the two ends that only the saved rows know", () => {
  expectTypeOf<Look["_tag"]>().toEqualTypeOf<
    "waiting" | "queued" | "landed" | "replaced" | "own" | "withdrawn" | "failed"
  >();
});
