import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import type { RunFolder } from "@kalfa/quality/vitest";
import { Schema } from "effect";

// Today's tooling: a fresh fabrika home for each test file, made in the run folder main Vitest removes when it ends.
// The person's HOME and the XDG folders are the shared base's (@kalfa/quality/vitest), which runs first.

/** The socket path today's app may use, in bytes: `MAX_SOCKET_PATH` in `apps/fabrika/src/host/socket.ts`. */
const SOCKET_LIMIT = 103;

/**
 * The fabrika home would put its socket, `<home>/host/sock`, at or past the limit: the temp folder is too long.
 */
export class FabrikaHomeTooLong extends Schema.TaggedError<FabrikaHomeTooLong>()("FabrikaHomeTooLong", {
  folder: Schema.String,
  bytes: Schema.Number,
}) {
  override get message(): string {
    return (
      `the fabrika home's socket in ${this.folder} would be ${this.bytes} bytes, the limit is ${SOCKET_LIMIT - 1}: ` +
      "set a shorter TMPDIR"
    );
  }
}

/**
 * Points `env.FABRIKA_HOME` at a new empty folder straight in the run folder, with mkdtemp's suffix counted in the
 * socket limit. It takes only a run folder, so a home nobody removes does not type-check. When the socket would not
 * fit, it throws `FabrikaHomeTooLong` and makes nothing.
 */
export const fabrikaHome = (env: NodeJS.ProcessEnv, folder: RunFolder): void => {
  const bytes = Buffer.byteLength(join(folder, "fh-XXXXXX", "host", "sock"));

  if (bytes >= SOCKET_LIMIT) {
    throw new FabrikaHomeTooLong({ folder, bytes });
  }

  env.FABRIKA_HOME = mkdtempSync(join(folder, "fh-"));
};
