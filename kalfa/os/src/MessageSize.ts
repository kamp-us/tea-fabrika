/** A message has a size limit, counted in the bytes of its saved JSON and checked before anything is saved. */
import type { Schema } from "effect";

/** What one message may hold when no setting says otherwise. */
export const messageBytes = 200_000;

/** The most a setting may ask for: a program that keeps whole messages has room for it, three copies to a Ledger entry. */
export const mostBytes = 500_000;

export const bytesOf = (value: Schema.Json) => Buffer.byteLength(JSON.stringify(value));

const kilobytes = (bytes: number) => bytes / 1000 + " KB";

/** What the sender reads when a message is over the limit, and nothing when it fits. */
export function oversize(value: Schema.Json, limit = messageBytes) {
  const size = bytesOf(value);
  if (size <= limit) return undefined;
  return `This message is too large: ${kilobytes(Math.ceil(size / 1000) * 1000)}. The limit is ${kilobytes(limit)}. Nothing was sent.`;
}
