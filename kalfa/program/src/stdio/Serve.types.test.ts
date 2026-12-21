import { expectTypeOf, it } from "@effect/vitest";
import type { RemoteLedger } from "@kalfa/ledger";
import { Effect, type Redacted, type Scope, type Path, type FileSystem } from "effect";

import { Process } from "../index.ts";
import type { Server } from "../mcp/index.ts";
import { review } from "../mcp/Server.test-support.ts";
import * as Stdio from "./index.ts";

it("S1 type: the opener binds the stamped writer and takes the portable server", () => {
  const check = (
    ledger: RemoteLedger["Service"],
    issuer: typeof Process.Id.Type,
    server: Server,
  ) => {
    const declaration = review("review");
    const to = {
      name: Process.Name.make("review"),
      id: issuer,
      computer: Process.Place.make("local"),
      room: "r",
    };
    const stamp = (actor: string) =>
      Effect.succeed((entry: import("@kalfa/ledger").NewEntry) => ({
        ...entry,
        metadata: { actor },
      }));
    const send = Stdio.inbox(declaration, { ledger, to, issuer, stamp });
    expectTypeOf(send)
      .parameter(1)
      .toEqualTypeOf<{ readonly _tag: "note"; readonly data: { readonly line: number } }>();
    // @ts-expect-error the writer requires an authenticated stamp
    Stdio.inbox(declaration, { ledger, to, issuer });
    // @ts-expect-error the host must choose an exact target
    Stdio.inbox(declaration, { ledger, issuer, stamp });
    const result = Stdio.open(server, { version: "1" });
    expectTypeOf<Effect.Services<typeof result>>().toEqualTypeOf<
      Scope.Scope | Path.Path | FileSystem.FileSystem
    >();
    expectTypeOf<Effect.Success<typeof result>>().toEqualTypeOf<Redacted.Redacted<Stdio.Launch>>();
    // @ts-expect-error the command cannot supply a sender
    void Stdio.open(server, { version: "1", sender: "x" });
  };
  expectTypeOf(check).toBeFunction();
});
