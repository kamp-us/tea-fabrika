/**
 * Reads the header of a bundle, the file `git bundle create` writes: the one commit it needs, and the one ref it holds with its commit.
 *
 * **Details**
 *
 * A fetch from a bundle answers the ref it was asked for and says nothing of the others, or of what the bundle needs. A caller that takes a bundle from a program it does not trust reads the header first, and fetches only when it says what the caller expects.
 */
import { Result, Schema } from "effect";

import { latin1 } from "./internal/bytes.ts";
import type * as Ref from "./Ref.ts";

/**
 * What a bundle's header says.
 *
 * **Details**
 *
 * `needs` is the commit the bundle was made without, which the repository that fetches it must hold, and `commit` is where the asked ref is. Each is lowercase hex of the length `format` uses, 40 for `sha1` and 64 for `sha256`. They are plain text, since a `CommitId` holds a sha1 id only.
 *
 * @category models
 */
export interface Header {
  readonly format: "sha1" | "sha256";
  readonly needs: string;
  readonly commit: string;
}

/**
 * The bytes do not start with a header `header` takes.
 *
 * **Details**
 *
 * `reason` names the first part that is wrong: `format` for the first line or the object format, `needs` for the one commit the bundle needs, `ref` for the one ref and the empty line after it, and `unended` when each line so far is good and the bytes end before the empty line. It holds no text of the bundle, which may come from a program the caller does not trust.
 *
 * @category errors
 */
export class BadHeader extends Schema.TaggedError<BadHeader, { readonly brand: unique symbol }>()(
  "BadHeader",
  { reason: Schema.Literals(["format", "needs", "ref", "unended"]) },
) {}

const HEX = { sha1: "[0-9a-f]{40}", sha256: "[0-9a-f]{64}" } as const;

// `-<id>`, then nothing or a space and the subject git copied from the commit: any byte but NUL, which no message holds. git reads the id alone.
const NEEDS = {
  sha1: new RegExp(`^-(${HEX.sha1})(?: .*)?$`, "s"),
  sha256: new RegExp(`^-(${HEX.sha256})(?: .*)?$`, "s"),
};

const TIP = {
  sha1: new RegExp(`^(${HEX.sha1}) (.*)$`, "s"),
  sha256: new RegExp(`^(${HEX.sha256}) (.*)$`, "s"),
};

const encoder = new TextEncoder();

const bad = (reason: BadHeader["reason"]) => Result.fail(new BadHeader({ reason }));

/**
 * Reads the header of a bundle from the first bytes of its file: the one commit it needs, and where it holds `ref`.
 *
 * **When to use**
 *
 * Use before a `fetch` of a bundle that a program you do not trust made, to check that it needs only the commit you gave and holds only the ref you asked for. Give it a first part of the file with a size you choose, or the whole file.
 *
 * **Details**
 *
 * It takes `# v2 git bundle`, or `# v3 git bundle` and one `@object-format=sha1` or `@object-format=sha256` line, then one needed commit, one ref whose name is `ref` exactly, and the empty line. What follows is not read. The text after a needed commit's id is that commit's subject: it may hold any byte but NUL and need not be UTF-8. Every other header fails `BadHeader`, those git reads and this does not included: one with no needed commit or several, one with several refs, a filter, a capital letter in an id, or a space at the end of a line that git would drop. It checks the header alone: a fetch checks the pack.
 *
 * @category constructors
 */
export const header = (start: Uint8Array, ref: Ref.RefName): Result.Result<Header, BadHeader> =>
  Result.gen(function* () {
    let at = 0;

    // The next line without its line feed, each byte as one character, so a byte that is not UTF-8 stays one. git ends a line at a line feed (10) only.
    const line = (): Result.Result<string, BadHeader> => {
      const end = start.indexOf(10, at);

      if (end === -1) {
        return bad("unended");
      }

      const text = latin1(start.subarray(at, end));
      at = end + 1;

      return Result.succeed(text);
    };

    const first = yield* line();

    if (first !== "# v2 git bundle" && first !== "# v3 git bundle") {
      return yield* bad("format");
    }

    // A v2 bundle names no object format, since only sha1 ids fit in one.
    const named = first === "# v2 git bundle" ? "@object-format=sha1" : yield* line();

    if (named !== "@object-format=sha1" && named !== "@object-format=sha256") {
      return yield* bad("format");
    }

    const format = named === "@object-format=sha1" ? "sha1" : "sha256";
    const need = yield* line();
    const needs = NEEDS[format].exec(need)?.[1];

    if (needs === undefined || need.includes("\0")) {
      return yield* bad("needs");
    }

    const tip = yield* line();

    if (tip.startsWith("-")) {
      return yield* bad("needs");
    }

    const [, commit, name] = TIP[format].exec(tip) ?? [];

    if (commit === undefined || name !== latin1(encoder.encode(ref)) || (yield* line()) !== "") {
      return yield* bad("ref");
    }

    return { format, needs, commit };
  });
