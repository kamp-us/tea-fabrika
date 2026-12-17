import { CodeHost, type RepositoryPath } from "@kalfa/codehost";
import { RemoteLedger, Revision } from "@kalfa/ledger";
import { DateTime, Effect, Option, Redacted, Result, Schema, Stream } from "effect";
import * as Digest from "effect/crypto/Digest";
import * as Hex from "effect/encoding/Hex";

import type * as ConfigVariable from "./ConfigVariable.ts";
import {
  type AskId,
  drawId,
  hash,
  keepVariable,
  type Record,
  RecordJson,
  type ResolveVariable,
  variableStream,
  VariableWriteFinished,
  VariableWriteResolved,
  VariableWriteStarted,
} from "./Record.ts";
import type { AskerName } from "./Settings.ts";

const decode = Schema.decodeUnknownEffect(RecordJson);
const encoder = new TextEncoder();
const sha256 = (value: string) =>
  Digest.Digest.use((digest) =>
    Effect.map(digest.digest(Digest.sha256, encoder.encode(value)), (bytes) =>
      hash(Hex.encode(bytes)),
    ),
  );

const head = RemoteLedger.use((ledger) =>
  ledger.read(variableStream, Revision.make(0)).pipe(
    Stream.runLast,
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeedNone,
        onSome: (entry) =>
          decode(entry.body).pipe(
            Effect.map((record) =>
              Option.some({ revision: entry.revision, record, type: entry.type }),
            ),
          ),
      }),
    ),
  ),
);

const blocks = (record: Record): boolean =>
  record._tag === "VariableWriteStarted" ||
  (record._tag === "VariableWriteFinished" && record.result === "unknown");

export type Response =
  | { readonly code: 200 | 403 | 502; readonly records: ReadonlyArray<Record> }
  | { readonly code: 409 | 503; readonly ask: AskId; readonly records: ReadonlyArray<Record> };

export const set = (
  request: typeof ConfigVariable.Set.Type,
  context: {
    readonly asker: AskerName;
    readonly ask: AskId;
    readonly repository: RepositoryPath.RepositoryPath;
  },
  records: ReadonlyArray<Record>,
) => {
  const { name, value } = request;
  const { ask, asker, repository } = context;
  const fields = { ask, asker, name, repository: request.repository };
  const stopped = (code: 409 | 503, kept = records): Response => ({ code, ask, records: kept });

  return Effect.gen(function* () {
    const latest = yield* head;
    const revision = Option.isSome(latest) ? latest.value.revision : Revision.make(0);
    if (Option.isSome(latest)) {
      const { record, type } = latest.value;
      const clear =
        record._tag === "VariableWriteResolved" ||
        (record._tag === "VariableWriteFinished" && !blocks(record));
      if (type !== record._tag || !clear) {
        return { code: 409, ask: record.ask, records } satisfies Response;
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
      old: Option.isNone(prior)
        ? { _tag: "Missing" }
        : { _tag: "Present", hash: yield* sha256(prior.value) },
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
          Effect.catchTags({
            Unreachable: () => keep,
            BadRow: () => keep,
            StorageFailed: () => keep,
          }),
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

/** An owner can close the current block once the original host request is finished. */
export const resolve = (asker: AskerName, request: typeof ResolveVariable.Type) =>
  Effect.gen(function* () {
    if (asker !== "owner") {
      return { code: 403, records: [] } satisfies Response;
    }
    const { blocked, name, observed, repository } = request;
    const latest = yield* head;
    if (
      Option.isNone(latest) ||
      latest.value.type !== latest.value.record._tag ||
      !blocks(latest.value.record) ||
      latest.value.record.ask !== blocked
    ) {
      return { code: 409, ask: blocked, records: [] } satisfies Response;
    }

    const resolution = new VariableWriteResolved({
      asker,
      ask: yield* drawId,
      at: yield* DateTime.now,
      repository,
      name,
      blocked,
      observed,
    });
    return yield* keepVariable(resolution, latest.value.revision).pipe(
      Effect.as({ code: 200, records: [resolution] } satisfies Response),
      Effect.catchTag("RevisionConflict", () =>
        Effect.succeed({ code: 409, ask: blocked, records: [] } satisfies Response),
      ),
    );
  }).pipe(
    Effect.catch(() =>
      Effect.succeed({ code: 503, ask: request.blocked, records: [] } satisfies Response),
    ),
  );
