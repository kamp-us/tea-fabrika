import type { CodeHost } from "@kalfa/codehost";
import type { RemoteLedger } from "@kalfa/ledger";
import { Effect, type Layer } from "effect";

import * as BotWrite from "./BotWrite.ts";
import * as HostCommit from "./HostCommit.ts";
import { CommitWritten, type Record } from "./Record.ts";
import * as Target from "./Target.ts";

/**
 * The answer of a host commit: its code and every record the ask kept, in order. 409 is a moved branch, or, with `refused`, a start the
 * gate refused.
 *
 * @category models
 */
export type Response =
  | { readonly code: 200 | 409 | 502 | 503; readonly records: ReadonlyArray<Record> }
  | {
      readonly code: 409;
      readonly records: ReadonlyArray<Record>;
      readonly refused: BotWrite.Refusal;
    };

/**
 * Makes one host commit through `BotWrite.run`: its start kept on the branch's target stream, then the commit over `host`, then its result.
 *
 * @category writes
 */
export const run = <R>(
  wanted: typeof HostCommit.Wanted.Type,
  asking: BotWrite.Asking,
  records: ReadonlyArray<Record>,
  host: Layer.Layer<CodeHost.CommitWriter, never, R>,
): Effect.Effect<Response, never, R | RemoteLedger> =>
  BotWrite.run({
    asking,
    operation: "commit",
    target: Target.Target.cases.Branch.make({
      repository: asking.repository,
      branch: wanted.on.branch,
    }),
    host,
    call: HostCommit.write(wanted),
    lost: HostCommit.uncertain,
    settle: (at, result) =>
      new CommitWritten({
        asker: asking.asker,
        ask: asking.ask,
        at,
        for: { repository: wanted.repository, branch: wanted.on.branch, old: wanted.on.parent },
        result,
      }),
    records,
  }).pipe(
    Effect.map((ran): Response =>
      BotWrite.Ran.$match(ran, {
        Refused: ({ reason, records: kept }): Response => ({
          code: 409,
          records: kept,
          refused: reason,
        }),
        Unsaved: ({ records: kept }): Response => ({ code: 503, records: kept }),
        Unrecorded: ({ records: kept }): Response => ({ code: 503, records: kept }),
        Done: ({ result, records: kept }): Response => ({
          code: result._tag === "Committed" ? 200 : result.why.reason === "ref_moved" ? 409 : 502,
          records: kept,
        }),
      }),
    ),
  );
