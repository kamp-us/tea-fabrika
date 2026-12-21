import { X509Certificate } from "node:crypto";

import * as Hidden from "@kalfa/diagnostics/Hidden";
import { ProjectId } from "@kalfa/identity";
import { Effect, Redacted, Schema } from "effect";

export class ConnectionFailed extends Schema.TaggedError<ConnectionFailed>()("ConnectionFailed", {
  reason: Schema.Literals(["file", "trust", "access", "temporary", "storage", "unknown"]),
  cause: Schema.optional(Hidden.Cause),
}) {}
export const failed = (reason: ConnectionFailed["reason"]) => (cause?: unknown) =>
  new ConnectionFailed({ reason, cause: Redacted.make(cause) });
export const storage = failed("storage");
export const access = failed("access");
export const trust = failed("trust");
export const strict = { onExcessProperty: "error" } as const;

// Check the supplied spelling. URL would silently erase some paths and credentials.
export const Address = Schema.String.check(
  Schema.isPattern(/^wss:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.local:[1-9]\d{0,4}\/?$/iu),
  Schema.makeFilter((s) => {
    const port = s.split(":")[2]?.replace("/", "");
    return Number(port) <= 65535;
  }),
);
const name = Schema.NonEmptyString.check(
  Schema.isMaxLength(128),
  Schema.makeFilter((s) => s === s.trim() && !/[\p{C}\p{Zl}\p{Zp}]/u.test(s)),
);
export const ProjectFile = Schema.Struct({
  version: Schema.Literal(1),
  name,
  project: ProjectId,
  address: Address,
  ca: Schema.NonEmptyString,
});
export type ProjectFile = typeof ProjectFile.Type;
export const certificate = (pem: string) =>
  Effect.try({
    try: () => {
      const cert = new X509Certificate(pem);
      const now = Date.now();
      if (
        !cert.ca ||
        !cert.checkIssued(cert) ||
        !cert.verify(cert.publicKey) ||
        now < cert.validFromDate.getTime() ||
        now >= cert.validToDate.getTime() ||
        pem.replaceAll("\r\n", "\n").trimEnd() !== cert.toString().trimEnd()
      )
        throw new Error("invalid authority");
      return cert;
    },
    catch: failed("file"),
  });
export const parseFile = Effect.fnUntraced(function* (text: string) {
  const file = yield* Schema.decodeUnknownEffect(
    Schema.fromJsonString(ProjectFile),
    strict,
  )(text).pipe(Effect.mapError(failed("file")));
  yield* certificate(file.ca);
  return file;
});
