// The file adapter's private edge. Metadata and open handles are separate, so a lookup never authorizes a read by itself.
import { Context, type Effect, type Redacted } from "effect";

import type { StoreFailed } from "../../Errors.ts";
import type * as Signature from "../../Signature.ts";

export interface Info {
  readonly kind: "directory" | "file" | "link" | "special";
  readonly dev: bigint;
  readonly ino: bigint;
  readonly nlink: bigint;
  readonly mtimeNs: bigint | undefined;
  readonly ctimeNs: bigint | undefined;
  readonly uid: bigint | undefined;
  readonly mode: bigint;
  readonly acl: "private" | "trusted" | "grant" | "inherited" | "unknown";
}

type IO<A> = Effect.Effect<A, StoreFailed>;
type Text = Redacted.Redacted<string>;
interface Handle {
  /** Identity from this descriptor alone, even if collecting the full metadata (e.g. ACLs) fails. */
  readonly identity: IO<Pick<Info, "dev" | "ino">>;
  readonly stat: IO<Info>;
  readonly read: IO<Text>;
  readonly write: (text: Text) => IO<void>;
  readonly sync: IO<void>;
  readonly close: IO<void>;
}

export interface Disk {
  readonly uid: bigint | undefined;
  readonly system: NodeJS.Platform;
  readonly stat: (path: string) => IO<Info | undefined>;
  readonly mkdir: (path: string) => IO<void>;
  readonly open: (path: string, create: boolean) => IO<Handle | undefined>;
  readonly publish: (source: string, target: string, replace: boolean) => IO<boolean>;
  readonly unlink: (path: string) => IO<void>;
  /** Back off while a competing publisher finishes. A false result stops at a stranded name. */
  readonly wait: (attempt: number) => Effect.Effect<boolean>;
  readonly temporary: (target: string) => string;
}

export type MakeKey = (
  algorithm: Signature.Algorithm,
) => IO<{ readonly spki: Uint8Array; readonly pem: Text }>;

export class Files extends Context.Service<
  Files,
  {
    readonly disk: Disk;
    readonly directory: string;
    readonly parents: ReadonlyArray<string>;
    readonly make?: MakeKey;
  }
>()("@kalfa/secrets/file/Files") {}
