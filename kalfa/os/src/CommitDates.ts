import type { CommitId } from "@kalfa/git/CommitId";
import type { EntryId, Position, Transaction } from "@kalfa/ledger";
import type { Process } from "@kalfa/program";
import { InboxLedger } from "@kalfa/program/ledger";
import { Match, Result, Schema } from "effect";

import { Outcome } from "./BranchWrites.ts";
import * as DeliveryLedger from "./DeliveryLedger.ts";
import * as PublicationLedger from "./PublicationLedger.ts";
import { rows, strict } from "./TreeLedger.ts";

type Commits = readonly (CommitId | null)[];
/** The commits a row names: those its request asked for or made, which are as old as the request, and those that were only found. */
interface Named {
  readonly asked: Commits;
  readonly found: Commits;
}
const asked = (...commits: Commits): Named => ({ asked: commits, found: [] });
const found = (...commits: Commits): Named => ({ asked: [], found: commits });
const none = asked();

/** Each match names every kind of row, so a new kind does not compile until somebody says which commits it names. */
const inPublication = Match.typeTags<PublicationLedger.Row, Named>()({
  claimed: () => none,
  asked: ({ parent, commits }) => asked(parent, ...commits.map(({ accepted }) => accepted)),
  opening: ({ head }) => asked(head),
  settled: ({ commit }) => asked(commit),
  opened: () => none,
  answered: ({ answer }) =>
    Match.valueTags(answer, {
      pushed: ({ commit }) => asked(commit),
      refused: ({ head }) => asked(head),
      moved: ({ expected, found: at, head }) => ({ asked: [expected, head], found: [at] }),
    }),
});
const inDelivery = Match.typeTags<DeliveryLedger.Row, Named>()({
  found: () => none,
  asked: ({ commit }) => asked(commit),
  answered: () => none,
  landed: ({ commit, merged }) => ({ asked: [commit], found: [merged] }),
  saw: () => none,
  leaving: ({ end }) => ("commit" in end ? found(end.commit) : none),
  left: () => none,
});
const inCleanup = Match.typeTags<typeof Outcome.Type, Named>()({
  Deleted: () => none,
  RefMoved: ({ at }) => found(at),
  Refused: () => none,
  Uncertain: () => none,
});

const readPublication = Schema.decodeUnknownResult(PublicationLedger.Row, strict);
const readDelivery = Schema.decodeUnknownResult(DeliveryLedger.Row, strict);
const readCleanup = Schema.decodeUnknownResult(Outcome, strict);

/**
 * How old each commit is: the place of the first saved row that names it, or of the request behind that row when the request asked for the
 * commit or made it. A commit that no row names has no date. A commit is the same in every project and repository, so all of them count.
 */
export const commitDates = (view: Pick<Transaction, "read" | "head">) =>
  Result.gen(function* () {
    const dates = new Map<CommitId, Position>();
    const date = (commits: Commits, at: Position) => {
      for (const commit of commits)
        if (commit !== null && at < (dates.get(commit) ?? Infinity)) dates.set(commit, at);
    };
    const inboxes = new Map<string, ReadonlyMap<string, Position>>();
    const sentAt = (row: { readonly name: typeof Process.Name.Type; readonly request: EntryId }) =>
      Result.gen(function* () {
        let inbox = inboxes.get(row.name);
        if (!inbox) {
          const mail = yield* rows(view, InboxLedger.streamOf(row.name));
          inboxes.set(row.name, (inbox = new Map(mail.map(({ id, position }) => [id, position]))));
        }
        return inbox.get(row.request);
      });
    const read = (
      stream: string,
      decode: (
        type: string,
        body: unknown,
      ) => Result.Result<readonly [Named, Parameters<typeof sentAt>[0] | undefined], unknown>,
    ) =>
      Result.gen(function* () {
        for (const { type, body, position } of yield* rows(view, stream)) {
          const [named, request] = yield* decode(type, body);
          date(named.found, position);
          date(named.asked, (request && (yield* sentAt(request))) ?? position);
        }
      });
    yield* read(PublicationLedger.stream, (type, body) =>
      type === "outcome"
        ? Result.map(readCleanup(body), (row) => [inCleanup(row), undefined])
        : Result.map(readPublication(body), (row) => [
            inPublication(row),
            "request" in row ? row : undefined,
          ]),
    );
    yield* read(DeliveryLedger.stream, (_type, body) =>
      Result.map(readDelivery(body), (row) => [inDelivery(row), row]),
    );
    return dates as ReadonlyMap<CommitId, Position>;
  });
