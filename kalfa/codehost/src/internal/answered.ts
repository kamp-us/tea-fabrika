/**
 * What a host answered to an ask for an access grant, all of it but the secret. It sits apart from `AccessGrant.ts` so `Errors.ts` can keep it in a
 * refusal with no import cycle.
 */
import { Schema } from "effect";

import { HostAccount } from "../HostAccount.ts";
import { RepositoryPath } from "../RepositoryPath.ts";
import { Action } from "./action.ts";
import { RepositoryId } from "./repositoryId.ts";

/**
 * A host's answer to an ask, everything but its secret: the account the grant acts as, the repositories it opened, each path with the host's own
 * number (`"all"` for every one the host can reach), the actions it opened as the host wrote them, and the host's own expiry. Plain, a Schema, and safe to record.
 *
 * @category models
 */
export class Answered extends Schema.Class<Answered, { readonly brand: unique symbol }>(
  "@kalfa/codehost/AccessGrant/Answered",
)({
  account: HostAccount,
  repositories: Schema.Union([
    Schema.Literal("all"),
    Schema.Array(Schema.Struct({ path: RepositoryPath, id: RepositoryId })),
  ]),
  actions: Schema.Array(Action),
  expires: Schema.DateTimeUtc,
}) {}
