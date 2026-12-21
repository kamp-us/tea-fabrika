// The GET answers one live Layer remembers, to send their tag back as `If-None-Match` and to give one again when GitHub answers
// `304 Not Modified`. Not exported from the package: the live Layer makes one table when it is built, and it dies with the Layer.
// Each step here is one synchronous step, never held across a request.
import { MutableHashMap, Option, type Redacted, Schema } from "effect";

import type { Reply } from "../GitHub.ts";
import type { RememberedAnswers } from "../Settings.ts";

/**
 * What one stored answer serves: the target as sent (the path, then `?` and the query as it goes out), the `Accept` sent, and
 * the bearer kalfa itself puts in `Authorization`, `undefined` for none. The address, `User-Agent` and API version are fixed
 * for one Layer, so they need no place. The bearer stays `Redacted`, and two made from the same text are the same key.
 */
export type Selection = readonly [
  target: string,
  accept: string,
  bearer: Redacted.Redacted<string> | undefined,
];

/**
 * What a send took from the table: the tag it carries, the identity of the stored answer it came from, and that answer. The table
 * holds the same value, so what a send carries and what is stored can never drift apart.
 */
export interface Validator {
  readonly etag: string;
  readonly entry: symbol;
  readonly reply: Reply;
}

// RFC 9110 §8.8.3: one quoted opaque tag, maybe weak. A comma inside the quotes is allowed; `*`, a list and bare text are not.
const isEntityTag = Schema.is(
  Schema.String.check(Schema.isPattern(/^(?:W\/)?"[\x21\x23-\x7E\x80-\xFF]*"$/u)),
);

// RFC 9110 §8.8.3.2, the weak comparison `If-None-Match` uses: only the opaque part counts.
const opaque = (etag: string): string => (etag.startsWith("W/") ? etag.slice(2) : etag);

// The headers that describe the stored body, so a 304's own never replace them.
const BODY_HEADERS = new Set([
  "content-length",
  "content-encoding",
  "transfer-encoding",
  "content-range",
]);

// The stored headers, with a 304's own laid over them, except the ones that describe the stored body.
const merged = (stored: Reply["headers"], fresh: Reply["headers"]): Reply["headers"] => {
  const headers = { ...stored };

  for (const [name, value] of Object.entries(fresh)) {
    if (!BODY_HEADERS.has(name)) {
      headers[name] = value;
    }
  }

  return headers;
};

// `Cache-Control` directives; a directive's quoted value may hold commas of its own.
const directives = (headers: Reply["headers"]): ReadonlyArray<string> =>
  (headers["cache-control"] ?? "").match(/(?:[^",]+|"(?:[^"\\]|\\.)*")+/gu) ?? [];

// A 2xx other than a part, with one valid tag, that GitHub lets a private client keep for every request kalfa sends. Every
// header that can vary and that kalfa sets is in the selection or fixed for the Layer, and a header kalfa never sends is absent
// each time, so only `Vary: *` refuses (RFC 9111 §4.1).
const storable = (reply: Reply): reply is Reply & { readonly headers: { readonly etag: string } } =>
  reply.status !== 206 &&
  reply.headers.etag !== undefined &&
  isEntityTag(reply.headers.etag) &&
  !directives(reply.headers).some((directive) => /^\s*no-store\s*(?:=|$)/iu.test(directive)) &&
  !(reply.headers.vary ?? "").split(",").some((name) => name.trim() === "*");

/**
 * One Layer's table: at most `capacity` stored answers, in the order they were stored. A stored answer is removed and set
 * again, so it moves to the back, and past `capacity` the first one leaves. A 304 or a lookup moves nothing.
 */
export const make = (capacity: typeof RememberedAnswers.Type) => {
  const answers = MutableHashMap.empty<Selection, Validator>();

  const at = (selection: Selection) =>
    Option.getOrUndefined(MutableHashMap.get(answers, selection));

  /** What a send of `selection` takes: the tag to send and the answer it stands for, or none. */
  const validator = (selection: Selection): Validator | undefined => at(selection);

  /**
   * What a direct answer to a send of `selection` that carried `sent` becomes. A 304 pairs when a tag was sent and the 304's own
   * tag, if any, is the same under the weak comparison: then it is the answer the send took, freshened and marked `remembered`,
   * even if a newer read replaced it or it left the table while the request was out. Only a 304 for the entry still stored
   * writes back; a late one changes nothing (RFC 9111 §4.3.4). A fresh 2xx replaces what was stored. Anything else is given as
   * it came, and changes nothing.
   */
  const read = (selection: Selection, sent: Validator | undefined, reply: Reply): Reply => {
    if (reply.status === 304) {
      const etag = reply.headers.etag;

      if (sent === undefined || (etag !== undefined && opaque(etag) !== opaque(sent.etag))) {
        return reply;
      }

      const stored = at(selection);
      // The same entry, maybe freshened by another 304 since this send left: its headers are the newer ones.
      const current = stored?.entry === sent.entry ? stored : undefined;
      const base = current ?? sent;
      const freshened: Validator = {
        etag: etag ?? sent.etag,
        entry: sent.entry,
        reply: { ...base.reply, headers: merged(base.reply.headers, reply.headers) },
      };

      // The same key: it keeps its identity and its place in the order.
      if (current !== undefined) {
        MutableHashMap.set(answers, selection, freshened);
      }

      return { ...freshened.reply, remembered: true };
    }

    if (reply.status < 200 || reply.status >= 300) {
      return reply;
    }

    // A fresh answer ends the old one, even when the new one cannot be kept.
    MutableHashMap.remove(answers, selection);

    if (storable(reply)) {
      MutableHashMap.set(answers, selection, {
        etag: reply.headers.etag,
        entry: Symbol("remembered answer"),
        reply,
      });

      for (const [oldest] of answers) {
        if (MutableHashMap.size(answers) <= capacity) {
          break;
        }

        MutableHashMap.remove(answers, oldest);
      }
    }

    return reply;
  };

  return { validator, read };
};
