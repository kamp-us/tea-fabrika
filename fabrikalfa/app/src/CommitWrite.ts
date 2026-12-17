import type { CodeHost } from "@kalfa/codehost";
import type { RemoteLedger } from "@kalfa/ledger";
import { DateTime, Effect } from "effect";

import * as HostCommit from "./HostCommit.ts";
import { CommitWritten, keep, type Record } from "./Record.ts";

export interface Response {
  readonly code: 200 | 409 | 502 | 503;
  readonly records: ReadonlyArray<Record>;
}

export const run = (
  wanted: typeof HostCommit.Wanted.Type,
  fields: Pick<CommitWritten, "asker" | "ask">,
  records: ReadonlyArray<Record>,
): Effect.Effect<Response, never, CodeHost.CommitWriter | RemoteLedger> => {
  const finish = Effect.fnUntraced(function* (result: CommitWritten["result"]) {
    const written = new CommitWritten({
      ...fields,
      at: yield* DateTime.now,
      for: { repository: wanted.repository, branch: wanted.on.branch, old: wanted.on.parent },
      result,
    });
    const append = keep(written, 0);
    return yield* append.pipe(
      Effect.catchTags({
        Unreachable: () => append,
        BadRow: () => append,
        StorageFailed: () => append,
      }),
      Effect.as(written),
    );
  });

  return Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const result = yield* restore(HostCommit.write(wanted)).pipe(
        Effect.onInterrupt(() => Effect.ignore(finish(HostCommit.uncertain))),
      );
      return yield* finish(result).pipe(
        Effect.match({
          onSuccess: (written): Response => ({
            code: result._tag === "Committed" ? 200 : result.why.reason === "ref_moved" ? 409 : 502,
            records: [...records, written],
          }),
          onFailure: (): Response => ({ code: 503, records }),
        }),
      );
    }),
  );
};
