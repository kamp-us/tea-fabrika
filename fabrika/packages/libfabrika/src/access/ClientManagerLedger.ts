/**
 * The `ClientManager` kept on the ledger stream `gateway/access`.
 *
 * **Details**
 *
 * Every call reads and folds the committed entries after the last confirmed rev. Unknown tags are
 * skipped. An entry with a known tag that does not decode fails with `bad_row`.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Iterable from "effect/Iterable";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { Ledger, LedgerError } from "../ledger/Ledger.ts";
import { fromHere, lineFor } from "../ledger/Log.ts";
import type { From } from "../processes/Mailbox.ts";
import type { Rev } from "../Rev.ts";
import { short } from "../telemetry/Trace.ts";
import type { Access, Reason } from "./Access.ts";
import { eventId, MemberEvent, members, signedBy, subject } from "./Access.ts";
import { allows, EMPTY } from "./AccessFold.ts";
import { ClientManager, Written, type Founder } from "./ClientManager.ts";
import { decodeMemberEntry } from "./internal/decodeMemberEntry.ts";

const MEMBERS = "gateway/access";

const tag = (word: string): string => `fab.access.${word}`;

const view = ({ keys }: Access, events: number, ignored: number) => ({
  [tag("events")]: events,
  [tag("keys")]: keys.size,
  [tag("live")]: Arr.filter([...keys.values()], (key) => key.live).length,
  [tag("ignored")]: ignored,
});

/**
 * Layer that provides `ClientManager` on top of the `Ledger`, founding the stream on first use.
 *
 * **Details**
 *
 * Building it writes nothing. The first call on an empty `gateway/access` writes `founded` under
 * the fixed id `founded`, inside that call's error channel, so the referee keeps it once. Two
 * first calls at once write the same line, and the one that hears `id_reused` reads what the other
 * wrote. `write` checks the event against the membership read first and answers `refused` without
 * writing when the rule says no. An event whose id is already in the log goes to the ledger as it
 * is, so a resend gets its first placing. After a write it reads again: an event the fold skips
 * answers `ignored`, else `applied`. Calls carry the spans `access.read` and `access.write`.
 *
 * **Gotchas**
 *
 * If the founding is refused for any reason but `id_reused`, the call fails with a `LedgerError`
 * of reason `refused`, since a stream with no `founded` would start with no members.
 *
 * @category layers
 */
export const layer = (
  founder: Founder & {
    /** The person the founder works for: `founded`'s `for`, and its event's id. */
    readonly person: string;
    /** The founder's checked key, which signs `founded`: `by`, never the person. */
    readonly by: string;
    /** The build of the code that writes `founded`. */
    readonly build: string;
  },
): Layer.Layer<ClientManager, never, Ledger> =>
  Layer.effect(
    ClientManager,
    Effect.gen(function* () {
      const ledger = yield* Ledger;

      const founding = MemberEvent.cases.founded.make({
        id: founder.person,
        name: founder.name,
        keys: founder.keys,
        window: founder.window,
      });

      const catchUp = yield* Semaphore.make(1);
      const ids = new Set<string>();
      const skipped = new Map<Rev, Reason>();
      let folded = EMPTY;
      let head: Rev = 0;
      let events = 0;

      const read = Effect.fnUntraced(
        function* ({ id, rev }: { readonly id?: string; readonly rev?: Rev }) {
          const entries = yield* Stream.runCollect(ledger.read(MEMBERS, head));
          const rows = yield* Effect.fromResult(
            Result.all(
              Iterable.map(entries, (entry) =>
                Result.map(decodeMemberEntry(entry), (event) => ({ entry, event })),
              ),
            ),
          );

          // No state changes until the complete suffix has arrived and decoded.
          for (const { entry, event } of rows) {
            if (event !== null) {
              const next = allows(folded, event);

              if (Result.isSuccess(next)) {
                folded = next.success;
              } else {
                skipped.set(entry.rev, next.failure);
              }
            }

            ids.add(entry.id);
            head = entry.rev;
          }

          events += rows.length;

          return {
            folded,
            head,
            events,
            ignored: skipped.size,
            knownId: id !== undefined && ids.has(id),
            ignoredReason: rev === undefined ? undefined : skipped.get(rev),
          };
        },
        (effect) => catchUp.withPermit(effect),
      );

      /** The stream folded, after `founded` is in it. */
      const load = Effect.fnUntraced(function* (lookup: { readonly id?: string }) {
        const first = yield* read(lookup);

        if (first.events > 0) {
          return first;
        }

        const { by, person, build } = founder;
        // Both callers, access.read and access.write, already own a span.
        const from = yield* fromHere({ by, for: person, seen: 0, parent: null, build }).pipe(
          Effect.orDie,
        );
        // Two first calls at once write the same line under one id: the referee keeps one,
        // and the other hears `id_reused` and reads what the first wrote. Any other refusal
        // fails: a stream with no `founded` would start with no members.
        const placed = yield* ledger.append(MEMBERS, "founded", lineFor(from, founding));

        if (placed._tag === "refused" && placed.reason !== "id_reused") {
          return yield* LedgerError.make({
            reason: "refused",
            message: `founded refused: ${placed.reason}`,
          });
        }

        return yield* read(lookup);
      });

      const answer = Effect.fnUntraced(function* (written: Written) {
        yield* Effect.annotateCurrentSpan({
          [tag("answer")]: written._tag,
          ...Written.match(written, {
            applied: ({ rev }) => ({ [tag("rev")]: rev }),
            ignored: ({ rev, reason }) => ({ [tag("rev")]: rev, [tag("reason")]: reason }),
            refused: ({ reason }) => ({ [tag("reason")]: reason }),
          }),
        });

        return written;
      });

      const write = Effect.fn("access.write")(
        function* (event: MemberEvent, from: From) {
          yield* Effect.annotateCurrentSpan(
            short({
              [tag("tag")]: event._tag,
              [tag("id")]: eventId(event),
              ...nonNull(tag("signer"), signedBy(event)),
              ...nonNull(tag("key"), subject(event)),
            }),
          );
          const id = eventId(event);
          const before = yield* load({ id });

          // An event already in the log goes to the referee as it is: a resend gets its first
          // placing, and the answer is what the fold did with it then.
          if (!before.knownId) {
            const verdict = allows(before.folded, event);

            if (Result.isFailure(verdict)) {
              return yield* answer(Written.cases.refused.make({ reason: verdict.failure }));
            }
          }

          const placed = yield* ledger.append(
            MEMBERS,
            id,
            lineFor({ ...from, seen: before.head }, event),
          );

          if (placed._tag === "refused") {
            return yield* answer(Written.cases.refused.make({ reason: placed.reason }));
          }

          const { ignoredReason: reason } = yield* read({ rev: placed.rev });

          return yield* answer(
            reason === undefined
              ? Written.cases.applied.make({ rev: placed.rev })
              : Written.cases.ignored.make({ rev: placed.rev, reason }),
          );
        },
        Effect.tapError((error) => Effect.annotateCurrentSpan(tag("reason"), error.reason)),
      );

      const readMembers = Effect.fn("access.read")(
        function* () {
          const { folded, events, ignored } = yield* load({});
          const current = members(folded);
          yield* Effect.annotateCurrentSpan(view(current, events, ignored));

          return current;
        },
        Effect.tapError((error) => Effect.annotateCurrentSpan(tag("reason"), error.reason)),
      );

      return {
        members: readMembers(),
        write,
      };
    }),
  );

const nonNull = (key: string, text: string | null): Record<string, string> =>
  text === null ? {} : { [key]: text };
