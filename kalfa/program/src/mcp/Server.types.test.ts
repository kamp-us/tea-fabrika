import { expectTypeOf, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { Program } from "../index.ts";
import * as ProgramMcp from "./index.ts";
import { base, described, note, outputs } from "./Server.test-support.ts";

it("M1 type: a trusted caller checks each action and receives the declared message", () => {
  const inputs = { note, clear: Schema.Boolean.annotate(described) };
  const declaration = Program.make("review", { ...base, inputs, outputs });
  const common = { sender: { id: 1 }, check: () => Effect.succeed(true), send: () => Effect.void };
  const caller = { ...common, read: () => Effect.succeed({ count: 0 }) };
  const made = ProgramMcp.server(declaration, {
    ...caller,
    send: (sender, message, trace) => {
      expectTypeOf(sender.id).toEqualTypeOf<number>();
      expectTypeOf(trace.callId).toEqualTypeOf<string | undefined>();
      if (message._tag === "note") expectTypeOf(message.data.line).toEqualTypeOf<number>();
      else expectTypeOf(message.data).toEqualTypeOf<boolean>();
      return Effect.void;
    },
  });
  expectTypeOf(made).toEqualTypeOf<
    Effect.Effect<ProgramMcp.Server, ProgramMcp.NotListable | Program.InvalidProgram>
  >();
  const write = Program.make("write", { ...base, inputs });
  void ProgramMcp.server(write, common);
  // @ts-expect-error outputs require a reader
  void ProgramMcp.server(declaration, common);
  // @ts-expect-error access cannot be inferred from listing
  void ProgramMcp.server(declaration, {
    sender: caller.sender,
    send: caller.send,
    read: caller.read,
  });
  // @ts-expect-error the transport must bind a sender
  void ProgramMcp.server(declaration, {
    check: caller.check,
    send: caller.send,
    read: caller.read,
  });
  // @ts-expect-error no second input list
  void ProgramMcp.server(declaration, { ...caller, open: ["note"] });
  // @ts-expect-error the output must have the declared type
  void ProgramMcp.server(declaration, { ...caller, read: () => Effect.succeed({ count: "0" }) });
});
