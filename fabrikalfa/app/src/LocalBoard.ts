import { ApplyLocal, local } from "@kalfa/fabrika/tickets/providers/local";
import { brief } from "@kalfa/fabrika/tickets/read_ticket";
import { Receipt } from "@kalfa/fabrika/tickets/sync_log";
import type { Database } from "@kalfa/ledger/sqlite";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Equal, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { type Brief, strict, unavailable } from "./TicketHistory.ts";
import type { MayPublish, Origin, Outcome, ticketSync, Update } from "./TicketSync.ts";

const Content = Schema.fromJsonString(brief);
const Kept = Schema.fromJsonString(Receipt);
const Known = Schema.Struct({ content: Content, receipt: Kept });
const encodeContent = Schema.encodeSync(Content);
const encodeReceipt = Schema.encodeSync(Kept);
const decodeKnown = Schema.decodeUnknownSync(Known, strict);
const decodeNumber = Schema.decodeUnknownSync(Schema.Struct({ number: Schema.Int }));

/**
 * The project's local board, in a database of its own. It keeps each change together with its receipt in one commit, and never reads the
 * project's rows. So it can say on its own what it applied.
 */
export const localBoard = Effect.fn("LocalBoard.open")(function* ({ run, transaction }: Database) {
  const commit = <A>(body: () => A) =>
    Effect.try({ try: () => transaction(body), catch: unavailable });
  yield* commit(() => {
    run(
      `CREATE TABLE IF NOT EXISTS tickets(number INTEGER PRIMARY KEY, provider TEXT NOT NULL, id TEXT NOT NULL,
       ticket INTEGER NOT NULL, revision INTEGER NOT NULL, content TEXT NOT NULL, UNIQUE(provider, id)) STRICT`,
      [],
    );
    run(
      `CREATE TABLE IF NOT EXISTS receipts(provider TEXT NOT NULL, update_id TEXT NOT NULL, revision INTEGER NOT NULL,
       content TEXT NOT NULL, receipt TEXT NOT NULL, PRIMARY KEY(provider, update_id)) STRICT`,
      [],
    );
  });

  /** The outside ticket an update changed, or none when the board has no such ticket. */
  const put = (
    provider: string,
    update: Update,
    content: string,
  ): typeof Receipt.Type.link | undefined => {
    const { ticket, revision } = update;
    if (update._tag === "create") {
      // The create's own id names its board ticket, so the board can't hold two for one create.
      const { id } = update;
      const [row] = run(
        "INSERT INTO tickets(provider, id, ticket, revision, content) VALUES(?, ?, ?, ?, ?) RETURNING number",
        [provider, id, ticket, revision, content],
      );
      return { provider, id, address: "board/" + decodeNumber(row).number };
    }
    const { link } = update;
    const changed = run(
      "UPDATE tickets SET revision = ?, content = ? WHERE provider = ? AND id = ? AND ticket = ? RETURNING number",
      [revision, content, provider, link.id, ticket],
    );
    return changed.length ? link : undefined;
  };
  return {
    apply: (provider: string, update: Update, content: Brief, at: number) =>
      commit((): Outcome => {
        const [row] = run(
          "SELECT content, receipt FROM receipts WHERE provider = ? AND update_id = ?",
          [provider, update.id],
        );
        if (row) {
          const known = decodeKnown(row);
          return Equal.equals(known.content, content)
            ? { _tag: "applied", receipt: known.receipt }
            : { _tag: "missed", why: { _tag: "different" } };
        }
        const text = encodeContent(content);
        const link = put(provider, update, text);
        if (!link) return { _tag: "missed", why: { _tag: "refused", reason: "invalid" } };
        const { id, revision } = update;
        const receipt = { id: SecureRandom.uuidV4Unsafe(), update: id, revision, link, at };
        run(
          "INSERT INTO receipts(provider, update_id, revision, content, receipt) VALUES(?, ?, ?, ?, ?)",
          [provider, id, revision, text, encodeReceipt(receipt)],
        );
        return { _tag: "applied", receipt };
      }),
  };
});
type Board = Effect.Success<ReturnType<typeof localBoard>>;

const missed = (reason: "denied" | "invalid") =>
  ({ _tag: "missed", why: { _tag: "refused", reason } }) as const;
/** Bound by the host for one step of `local`. `mayPublish` has no default, so no provider can be made without the question. */
export const bindLocal = Effect.fn("LocalBoard.bind")(function* (
  { bindProvider }: Pick<ReturnType<typeof ticketSync>, "bindProvider">,
  board: Board,
  origin: Origin,
  mayPublish: MayPublish,
) {
  const publish = yield* bindProvider(origin, mayPublish);
  return ApplyLocal.of({
    contract: local,
    call: ({ id, update }) =>
      id !== origin.delivery
        ? Effect.succeed(missed("denied"))
        : publish(update, (content, at) => board.apply(origin.process, update, content, at)).pipe(
            Effect.catchTag(
              "TicketFailure",
              ({ reason }): Effect.Effect<typeof local.answer.Type> =>
                // The program asks again for up to a minute. A project that opens must not wait for that.
                reason === "unavailable"
                  ? Effect.as(ProcessLedger.parked, { _tag: "unavailable" })
                  : Effect.succeed(missed(reason)),
            ),
          ),
  });
});
