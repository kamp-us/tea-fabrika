import { expectTypeOf, it } from "@effect/vitest";
import type {
  AdmissionRefused,
  Failure,
  IdReused,
  Ledger,
  RemoteLedger,
  TooBig,
} from "@kalfa/ledger";
import type { Effect, Scope, Stream } from "effect";

import type {
  Agents,
  CannotReopen,
  Ended,
  HarnessFailed,
  NoSession,
  NotOffered,
  ServersDiffer,
  Session,
  SignedOut,
  TurnIdReused,
  UnknownHarness,
  Update,
} from "./index.ts";
import type {
  AgentsRefused,
  AgentsUnavailable,
  makeHistory,
  readProject,
  UnknownTurn,
} from "./ledger.ts";

it("type: H9 only the local adapter requires a transaction and no call leaks Ledger errors", () => {
  type Local = ReturnType<typeof makeHistory>;
  type History = Effect.Success<Local>;
  type Write = AgentsRefused | AgentsUnavailable;
  type Turn = Write | NoSession | HarnessFailed | UnknownTurn | TurnIdReused;
  type Setup = SignedOut | NotOffered | HarnessFailed | AgentsUnavailable | NoSession;
  expectTypeOf<Parameters<typeof makeHistory>[0]>().toEqualTypeOf<Ledger["Service"]>();
  expectTypeOf<Effect.Services<Local>>().toEqualTypeOf<Agents | Scope.Scope>();
  expectTypeOf<Parameters<typeof readProject>[0]>().toEqualTypeOf<RemoteLedger["Service"]>();
  expectTypeOf<Effect.Services<ReturnType<typeof readProject>>>().toBeNever();
  expectTypeOf<Effect.Error<ReturnType<typeof readProject>>>().toEqualTypeOf<AgentsUnavailable>();
  expectTypeOf<ReturnType<History["open"]>>().toEqualTypeOf<
    Effect.Effect<Session, Setup | AgentsRefused | UnknownHarness>
  >();
  expectTypeOf<ReturnType<History["reopen"]>>().toEqualTypeOf<
    Effect.Effect<Session, Setup | AgentsRefused | UnknownTurn | CannotReopen | ServersDiffer>
  >();
  expectTypeOf<ReturnType<History["session"]>>().toEqualTypeOf<
    Effect.Effect<Session, NoSession | AgentsUnavailable>
  >();
  expectTypeOf<ReturnType<History["turn"]>>().toEqualTypeOf<Stream.Stream<Update | Ended, Turn>>();
  expectTypeOf<ReturnType<History["prompt"]>>().toEqualTypeOf<Effect.Effect<Ended, Turn>>();
  expectTypeOf<AgentsRefused["reason"]>().toEqualTypeOf<AdmissionRefused | TooBig | IdReused>();
  expectTypeOf<AgentsUnavailable["reason"]>().toEqualTypeOf<Failure>();
});
