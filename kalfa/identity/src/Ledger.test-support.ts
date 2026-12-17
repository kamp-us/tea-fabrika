// What the laws of `@kalfa/identity/ledger` share: memory ledgers with Identity's admission in their list (and a test admission that undoes chosen entries
// after it), the walks every kind of change is drawn from, the door's answer to each value, raw appends past `Membership`, and stand-ins for a Ledger that
// fails or answers what no real one would. Only these laws use it.
import {
  BadEntry,
  BadRow,
  defaults,
  EntryId,
  type Failure,
  IdReused,
  type LedgerAdmission,
  type NewEntry,
  RemoteLedger,
  Revision as LedgerRevision,
  type Settings,
  StorageFailed,
  Unreachable,
} from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Context, Effect, Layer, Redacted, Result, Schema, Stream } from "effect";

import { join, leave, signedW, walkFor as agentsWalkFor } from "./Agents.test-support.ts";
import { createdSigned, N, type Scene, submittedFor } from "./History.test-support.ts";
import { AgentId, AgentName } from "./Ids.ts";
import { Held } from "./internal/held.ts";
import { inviteHistoryFor } from "./InviteWalk.test-support.ts";
import { Kept } from "./Kept.ts";
import { signedL, walkFor as linksWalkFor } from "./Links.test-support.ts";
import * as MembershipLedger from "./MembershipLedger.ts";
import { recoveryHistoryFor } from "./Recovery.test-support.ts";
import { rotateHistoryFor } from "./Rotate.test-support.ts";

type LinkDraw = Parameters<typeof linksWalkFor>[1];

/** A kept change as the body of its entry: the same fields `Kept.Json` writes, as a JSON value. */
export const bodyOf = Schema.encodeSync(Schema.toCodecJson(Kept));

/** The change's tag of a kept value: the type of its entry. */
export const tagOf = (kept: Kept): string => {
  const parsed: unknown = JSON.parse(kept.signed.body);

  return typeof parsed === "object" && parsed !== null && "_tag" in parsed
    ? String(parsed._tag)
    : "none";
};

// ---- ledgers

/** The test admission after Identity's: it refuses each membership entry `refuse` says, so an entry Identity let in is undone. */
class Undo extends Context.Service<Undo, LedgerAdmission.LedgerAdmission>()(
  "@kalfa/identity/test/Undo",
) {}

export interface Undoing {
  refuse: (entry: LedgerAdmission.Incoming) => boolean;
}

/** A memory ledger with Identity's admission, then `Undo`, in its list, under `settings`. */
export const ledgerWith = (control: Undoing, settings: Settings = defaults) =>
  MemoryLedger.layer(settings, [MembershipLedger.Admission, Undo]).pipe(
    Layer.provide(
      Layer.merge(
        MembershipLedger.admission,
        Layer.succeed(
          Undo,
          Undo.of({
            admit: (entry) => (control.refuse(entry) ? Result.fail("undone") : Result.void),
          }),
        ),
      ),
    ),
  );

/** A memory ledger with Identity's admission alone in its list. */
export const identityLedger = (settings: Settings = defaults) =>
  MemoryLedger.layer(settings, [MembershipLedger.Admission]).pipe(
    Layer.provide(MembershipLedger.admission),
  );

/** Appends a kept change to the membership stream past `Membership`, under its own id and type unless told otherwise. */
export const rawAppend = (
  remote: RemoteLedger["Service"],
  kept: Kept,
  bent: {
    readonly id?: string;
    readonly type?: string;
    readonly body?: Schema.Json;
    readonly metadata?: NewEntry["metadata"];
  } = {},
) =>
  remote.append(
    MembershipLedger.STREAM,
    bent.id === undefined ? MembershipLedger.entryId(kept.signed) : EntryId.make(bent.id),
    {
      type: bent.type ?? tagOf(kept),
      body: bent.body ?? bodyOf(kept),
      ...(bent.metadata === undefined ? {} : { metadata: bent.metadata }),
    },
  );

/** Every entry the membership stream holds, oldest first. */
export const streamOf = (remote: RemoteLedger["Service"]) =>
  Stream.runCollect(remote.read(MembershipLedger.STREAM, LedgerRevision.make(0))).pipe(
    Effect.orDie,
  );

// ---- the door

/** The project a list of kept values makes, through `Held.take`, the door's own step. A value it refuses is skipped. */
export const heldOf = (values: ReadonlyArray<Kept>): Held =>
  values.reduce((held, kept) => {
    const next = held.take(kept);

    return Result.isSuccess(next) ? next.success : held;
  }, Held.empty);

/** The door's answer to `kept` on `held`, `kept` or the project's reason, and the value after it. */
export const doorStep = (held: Held, kept: Kept): readonly [string, Held] => {
  const next = held.take(kept);

  return Result.isSuccess(next) ? ["kept", next.success] : [next.failure.reason, held];
};

// ---- the walks

/** One walk: a name, and its values in order, each with the time and stamp it is sent with. */
interface Walk {
  readonly name: string;
  readonly values: ReadonlyArray<Kept>;
}

const at = (keptAt: number) => (signed: Kept["signed"]) => new Kept({ signed, keptAt });

/**
 * (k1) to (k10): every walker of the package on one scene, each fixture's values first and then its walk: a history (created, granted, revoked), invites
 * (invited, accepted), recovery (added), rotate (rotated, with its stamp), agents (joined, left) and links (linked, and a relink). Then (c) and (l): agents
 * summoned right after the agent fixture under ids that equal another kind's built id, or that are 250 to 255 characters long, and one that leaves.
 */
export const walksFor = (scene: Scene, draw: LinkDraw, length = 30): ReadonlyArray<Walk> => {
  const history = submittedFor(scene);
  const invites = inviteHistoryFor(scene);
  const recovery = recoveryHistoryFor(scene);
  const rotate = rotateHistoryFor(scene);
  const agents = agentsWalkFor(scene, length);
  const links = linksWalkFor(scene, draw, length);
  const { a } = agents;
  const base = `lg${(scene.picks[0] ?? 0) % 1000}`;
  const named = (index: number) => AgentName.make(`lgname${index}`);
  const plain = AgentId.make(base);
  const dKey = a.ctx.world(N.D).key;
  const callers = [
    plain,
    AgentId.make(`left:${base}`),
    AgentId.make(`granted:${dKey}`),
    AgentId.make(`linked:${dKey}:github:${1 + ((scene.picks[1] ?? 0) % 1000)}`),
    AgentId.make("x".repeat(250 + ((scene.picks[2] ?? 0) % 6))),
  ];

  return [
    {
      name: "history",
      values: history.items.map((item) => new Kept({ signed: item.signed, keptAt: 0 })),
    },
    {
      name: "invites",
      values: [
        new Kept({ signed: createdSigned(invites.ctx), keptAt: invites.steps[0]?.at ?? 0 }),
        ...invites.steps.map((step) => new Kept({ signed: step.signed, keptAt: step.at })),
      ],
    },
    {
      name: "recovery",
      values: [...recovery.r.signed, ...recovery.steps.map((step) => step.signed)].map(
        at(recovery.r.at),
      ),
    },
    {
      name: "rotate",
      values: [...rotate.s.signed.map(at(rotate.s.at)), ...rotate.steps.map((step) => step.kept)],
    },
    {
      name: "agents",
      values: [
        ...a.signed,
        ...callers.map((id, index) => signedW(a.ctx, join(N.D, id, named(index)))),
        signedW(a.ctx, leave(N.D, plain)),
        ...agents.steps.map((step) => signedW(a.ctx, step.move)),
      ].map(at(a.at)),
    },
    {
      name: "links",
      values: [
        ...links.l.signed,
        ...links.steps.map((step) => signedL(links.l.ctx, step.move)),
      ].map(at(links.l.at)),
    },
  ];
};

/** The kinds every run of a walk law must keep: one of each change. */
export const KINDS = [
  "created",
  "granted",
  "revoked",
  "invited",
  "accepted",
  "added",
  "rotated",
  "joined",
  "left",
  "linked",
] as const;

// ---- stand-ins

/** (f): one failure of each class. */
export const failures = (text: string): ReadonlyArray<Failure> => [
  new Unreachable({ cause: Redacted.make(new Error(text)) }),
  new StorageFailed({ cause: Redacted.make(new Error(text)) }),
  new BadRow({ cause: Redacted.make(new Error(text)) }),
];

export const CALLS = ["read", "append", "wait"] as const;

/** A `RemoteLedger` over `inner` whose `call` fails with `failure`. */
export const failingRemote = (
  inner: RemoteLedger["Service"],
  call: (typeof CALLS)[number],
  failure: Failure,
): RemoteLedger["Service"] =>
  RemoteLedger.of({
    ...inner,
    read: call === "read" ? () => Stream.fail(failure) : inner.read,
    append: call === "append" ? () => Effect.fail(failure) : inner.append,
    wait: call === "wait" ? () => Effect.fail(failure) : inner.wait,
  });

/** (stub): a `RemoteLedger` over `inner` whose append answers `answer` and keeps nothing, counting its calls. */
export const stubRemote = (
  inner: RemoteLedger["Service"],
  answer: "BadEntry" | "IdReused",
  counted: { appends: number },
): RemoteLedger["Service"] =>
  RemoteLedger.of({
    ...inner,
    append: () =>
      Effect.suspend(() => {
        counted.appends += 1;

        return Effect.fail(answer === "BadEntry" ? new BadEntry({ part: "body" }) : new IdReused());
      }),
  });

/** The log over a stand-in made from the remote ledger of a memory ledger with Identity's admission. */
export const logOverStub = (wrap: (inner: RemoteLedger["Service"]) => RemoteLedger["Service"]) =>
  MembershipLedger.layer.pipe(
    Layer.provide(Layer.effect(RemoteLedger, Effect.map(Effect.service(RemoteLedger), wrap))),
    Layer.provideMerge(identityLedger()),
  );
