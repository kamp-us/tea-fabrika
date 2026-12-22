/**
 * `passkey` and `passkey check`, on the person's side. The running `kalfa up` and a command of its own both use this.
 * It asks the project what is true each time, so no lost reply or crash can leave a wrong "finished" behind.
 */
import type { Device, ProjectId } from "@kalfa/identity";
import type { Ledger } from "@kalfa/ledger";
import { Effect } from "effect";

import type { Operation, Reply } from "./ApprovalWire.ts";
import type { ConnectionFailed } from "./ProjectFile.ts";

export interface Prompting {
  readonly ask: (op: Operation) => Effect.Effect<Reply, ConnectionFailed>;
  readonly say: (line: string) => Effect.Effect<void>;
  /** Opens the person's browser, and says whether it could. */
  readonly open: (link: string) => Effect.Effect<boolean>;
  readonly project: ProjectId;
  /** This computer's own key of kind human, the only one that may sign the grant. */
  readonly device: Device["Service"];
  /** This computer's own Ledger. It keeps a signed grant until the project answers. */
  readonly ledger: Ledger["Service"];
  /** Whether this computer's browser trusts the page, where that can be told. */
  readonly trusted?: Effect.Effect<boolean>;
}
export interface PasskeyPrompt {
  /** Says what setup still needs, or that it is finished. Silent where there is no page. */
  readonly setup: Effect.Effect<void>;
  readonly add: Effect.Effect<void>;
  /** True while the prompt waits for the page's code. */
  readonly asking: () => boolean;
  readonly code: (typed: string) => Effect.Effect<void>;
  /** Waits while a page to add a passkey is open. If it ends without one, it says how. */
  readonly watch: Effect.Effect<void>;
  readonly check: Effect.Effect<void>;
  /** What to say to a person who stops before setup is finished. */
  readonly leave: Effect.Effect<void>;
}
export const passkeyPrompt = (_unbuilt: Prompting): PasskeyPrompt => {
  const no = Effect.die(new Error("the passkey prompt is not built"));
  return {
    setup: no,
    add: no,
    asking: () => false,
    code: () => no,
    watch: no,
    check: no,
    leave: no,
  };
};
