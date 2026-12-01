import { RemoteLedger, Revision } from "@kalfa/ledger";
import { DateTime, Effect, Option, Schema, Stream } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import * as Bearer from "./Bearer.ts";
import { RecordJson, STREAM, variableStream } from "./Record.ts";

const headers = { "cache-control": "no-store" };
const unavailable = HttpServerResponse.empty({ status: 503, headers });
const decode = Schema.decodeUnknownEffect(RecordJson);
const encode = Schema.encodeSync(Schema.Struct({ records: Schema.Array(RecordJson) }));

const read = RemoteLedger.use((ledger) =>
  Stream.fromIterable([STREAM, variableStream]).pipe(
    Stream.flatMap((stream) => ledger.read(stream, Revision.make(0))),
    Stream.mapEffect((entry) => Effect.map(decode(entry.body), (record) => ({ record, position: entry.position }))),
    Stream.runCollect,
    Effect.map((entries) =>
      entries
        .toSorted((a, b) => DateTime.Order(b.record.at, a.record.at) || b.position - a.position)
        .map(({ record }) => record),
    ),
  ),
);

/** Answer the board's read without exposing ledger fields or incomplete results. */
export const serve = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;

  if (request.method !== "GET") {
    return HttpServerResponse.empty({ status: 405, headers: { ...headers, allow: "GET" } });
  }

  const credential = yield* Bearer.from(request.headers.authorization);
  if (!Option.exists(credential, (matches) => matches(Bearer.boardBinding))) {
    return HttpServerResponse.empty({ status: 401, headers: { ...headers, "www-authenticate": "Bearer" } });
  }

  return yield* read.pipe(
    Effect.map((records) => HttpServerResponse.jsonUnsafe(encode({ records }), { headers })),
    Effect.catch(() => Effect.succeed(unavailable)),
  );
});
