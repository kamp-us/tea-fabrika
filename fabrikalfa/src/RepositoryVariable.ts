import { CodeHost, type RepositoryPath } from "@kalfa/codehost";
import { RemoteLedger, Revision } from "@kalfa/ledger";
import { DateTime, Effect, Option, Redacted, Result, Schema, Stream } from "effect";
import * as Digest from "effect/crypto/Digest";
import * as Hex from "effect/encoding/Hex";
import type * as ConfigVariable from "./ConfigVariable.ts";
import {
  type AskId,
  hash,
  keepVariable,
  type Record,
  RecordJson,
  variableStream,
  VariableWriteFinished,
  VariableWriteStarted,
} from "./Record.ts";
import type { AskerName } from "./Settings.ts";

const decode = Schema.decodeUnknownEffect(RecordJson);
const encoder = new TextEncoder();
const sha256 = (value: string) =>
  Digest.Digest.use((digest) =>
    Effect.map(digest.digest(Digest.sha256, encoder.encode(value)), (bytes) => hash(Hex.encode(bytes))),
  );

export type Response =
  | { readonly code: 200 | 502; readonly records: ReadonlyArray<Record> }
  | { readonly code: 409 | 503; readonly ask: AskId; readonly records: ReadonlyArray<Record> };

export const set = (
  request: typeof ConfigVariable.Set.Type,
  context: { readonly asker: AskerName; readonly ask: AskId; readonly repository: RepositoryPath.RepositoryPath },
  records: ReadonlyArray<Record>,
) => {
  const { name, value } = request;
  const { ask, asker, repository } = context;
  const fields = { ask, asker, name, repository: request.repository };
  const stopped = (code: 409 | 503, kept = records): Response => ({ code, ask, records: kept });

  return Effect.gen(function* () {
    const ledger = yield* RemoteLedger;
    const latest = yield* ledger.read(variableStream, Revision.make(0)).pipe(Stream.runLast);
    const revision = Option.isSome(latest) ? latest.value.revision : Revision.make(0);
    if (Option.isSome(latest)) {
      const previous = yield* decode(latest.value.body);
      if (
        previous._tag !== "VariableWriteFinished" ||
        previous.result === "unknown" ||
        latest.value.type !== previous._tag
      ) {
        return { code: 409, ask: previous.ask, records } satisfies Response;
      }
    }

    const host = yield* CodeHost.RepositoryVariables;
    const target = { repository, name };
    const old = yield* host.read(target).pipe(Effect.result);
    if (Result.isFailure(old)) {
      return { code: 502, records } satisfies Response;
    }
    const replacement = Redacted.value(value);
    const prior = Option.map(old.success, Redacted.value);
    const started = new VariableWriteStarted({
      ...fields,
      at: yield* DateTime.now,
      old: Option.isNone(prior) ? { _tag: "Missing" } : { _tag: "Present", hash: yield* sha256(prior.value) },
      next: yield* sha256(replacement),
    });
    const placed = yield* keepVariable(started, revision).pipe(Effect.result);
    if (Result.isFailure(placed)) {
      return stopped(placed.failure._tag === "RevisionConflict" ? 409 : 503);
    }

    const startedRecords = [...records, started];
    const finish = (result: VariableWriteFinished["result"]) =>
      Effect.gen(function* () {
        const finished = new VariableWriteFinished({ ...fields, at: yield* DateTime.now, result });
        const keep = keepVariable(finished, placed.success.revision);
        return yield* keep.pipe(
          Effect.catchTags({ Unreachable: () => keep, BadRow: () => keep, StorageFailed: () => keep }),
          Effect.as(finished),
        );
      });

    const write = Option.match(prior, {
      onNone: () => host.create(target, value),
      onSome: () => host.update(target, value),
    });

    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const result: VariableWriteFinished["result"] = Option.contains(prior, replacement)
          ? "unchanged"
          : yield* restore(write).pipe(
              Effect.onInterrupt(() => Effect.ignore(finish("unknown"))),
              Effect.match({
                onSuccess: () => "written" as const,
                onFailure: (error) =>
                  error._tag === "WriteMayHaveApplied" ? ("unknown" as const) : ("failed" as const),
              }),
            );
        return yield* finish(result).pipe(
          Effect.match({
            onSuccess: (finished): Response => ({
              code: result === "written" || result === "unchanged" ? 200 : 502,
              records: [...startedRecords, finished],
            }),
            onFailure: () => stopped(503, startedRecords),
          }),
        );
      }),
    );
  }).pipe(Effect.catch(() => Effect.succeed(stopped(503))));
};
