/**
 * A person's passkeys, on the project's side: who may add one, the two steps that add it, and an approval that only
 * checks that it works. The prompt's side is `PasskeyPrompt.ts`.
 */
import type { HumanId, Project } from "@kalfa/identity";
import { Effect, type Scope } from "effect";

import type { Options, Pages } from "./Approval.ts";
import { May } from "./ApprovalWire.ts";
import type { ProjectHost } from "./Gateway.ts";

/** The one rule for who may add a first passkey. Identity's own check still decides last. */
export const mayAdd = (_project: Project, _human: HumanId): May => May.cases.yes.make({});

export interface PageOptions extends Omit<Options, "project"> {
  readonly mayAdd?: typeof mayAdd;
}
/** The same host, answering what a laptop asks about passkeys, and the pages it opens. */
export const withPage = (
  _host: ProjectHost,
  _options: PageOptions,
): Effect.Effect<{ readonly host: ProjectHost; readonly pages: Pages }, never, Scope.Scope> =>
  Effect.die(new Error("passkeys are not built"));
