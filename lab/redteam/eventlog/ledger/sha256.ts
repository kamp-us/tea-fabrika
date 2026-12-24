// Stands in for the one npm package the Ledger needs and the lab does not install. Used for ids over 255 letters only.
import { createHash } from "node:crypto";
export const hash = (bytes: Uint8Array): Uint8Array => new Uint8Array(createHash("sha256").update(bytes).digest());
