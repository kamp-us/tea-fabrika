/**
 * How the memory host gives access grants, as plain data, and the pure controls over it. `MemoryHost.ts` re-exports each by name, so
 * `/memory` gives the same names it did; this file imports nothing from it, and each control takes any host that holds an `access`.
 */
import { DateTime, type Duration, HashMap, Option, type Redacted, Result } from "effect";

import type * as AccessGrant from "../AccessGrant.ts";
import { HostRefused, type HostUnavailable, type HostUnreadable } from "../Errors.ts";
import type * as HostAccount from "../HostAccount.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import { RepositoryId } from "./repositoryId.ts";

/**
 * How a grant is made to fail: the host is down, it says no, or it answers what cannot be read.
 *
 * @category models
 */
export type GrantTrouble = HostUnavailable | HostRefused | HostUnreadable;

/**
 * How the memory host gives access grants, as plain data.
 *
 * **Details**
 *
 * `installed` holds the repositories it gives grants for, as exact text, each with its number: the first installed is 1, the next 2, and so on, as a
 * host numbers repositories as they are made. `account` is the account every grant acts as. `opens` is the actions every
 * grant opens, or none for exactly the asked ones. `lasts` is the host's own time for a grant. `failing` is the failure every grant gives now, or none.
 * `handed` is every secret it has handed out, in order, a grant the core refused included, so a test can look for each one. `revoked` is every
 * secret it was asked to revoke, in order, a second revoke of one secret kept twice.
 *
 * @category models
 */
export interface Access {
  readonly installed: HashMap.HashMap<RepositoryPath, RepositoryId>;
  readonly account: HostAccount.HostAccount;
  readonly opens: Option.Option<ReadonlyArray<AccessGrant.Action>>;
  readonly lasts: Duration.Duration;
  readonly failing: Option.Option<GrantTrouble>;
  readonly handed: ReadonlyArray<Redacted.Redacted<string>>;
  readonly revoked: ReadonlyArray<Redacted.Redacted<string>>;
}

/** Any host that holds how it gives access grants. */
interface Granting {
  readonly access: Access;
}

const withAccess = <H extends Granting>(host: H, access: Partial<Access>): H => ({
  ...host,
  access: { ...host.access, ...access },
});

/**
 * Installs the host on a repository, so it gives access grants for it. The path is kept as exact text. A new path takes the next number; a path it
 * already holds keeps its own.
 *
 * @category constructors
 */
export const install = <H extends Granting>(host: H, repository: RepositoryPath): H =>
  HashMap.has(host.access.installed, repository)
    ? host
    : withAccess(host, {
        installed: HashMap.set(
          host.access.installed,
          repository,
          RepositoryId.make(HashMap.size(host.access.installed) + 1),
        ),
      });

/**
 * Sets how the host gives access grants from now on: as which account, what each one opens (none for exactly what was asked), and for how long.
 *
 * @category constructors
 */
export const grantAs = <H extends Granting>(
  host: H,
  how: Partial<Pick<Access, "account" | "opens" | "lasts">>,
): H => withAccess(host, how);

/**
 * Makes every access grant fail with this trouble from now on.
 *
 * @category constructors
 */
export const failGrants = <H extends Granting>(host: H, trouble: GrantTrouble): H =>
  withAccess(host, { failing: Option.some(trouble) });

/**
 * Makes access grants answer again.
 *
 * @category constructors
 */
export const answerGrants = <H extends Granting>(host: H): H =>
  withAccess(host, { failing: Option.none() });

/**
 * The memory host's rule for an access grant, pure. A trouble set fails first. A repository it is not installed on, by exact text, is `HostRefused`:
 * `letter_case` when it is installed in another letter case, as GitHub answers, and `missing` when it is not installed at all.
 * Else it opens the asked repository, with its number, and `opens`, or the asked actions when `opens` is none, until `at` plus its own time, with the secret and the
 * revoke it is handed. No key signs anything.
 *
 * @category constructors
 */
export const give = (
  host: Granting,
  asked: AccessGrant.Asked,
  at: DateTime.Utc,
  secret: Redacted.Redacted<string>,
  revoke: AccessGrant.Answer["revoke"],
): Result.Result<AccessGrant.Answer, GrantTrouble> => {
  const { access } = host;

  if (Option.isSome(access.failing)) {
    return Result.fail(access.failing.value);
  }

  const id = HashMap.get(access.installed, asked.repository);

  if (Option.isNone(id)) {
    const folded = asked.repository.toLowerCase();
    const another = [...HashMap.keys(access.installed)].some(
      (each) => each.toLowerCase() === folded,
    );

    return Result.fail(new HostRefused({ reason: another ? "letter_case" : "missing" }));
  }

  return Result.succeed({
    account: access.account,
    repositories: [{ path: asked.repository, id: id.value }],
    actions: Option.getOrElse(access.opens, () => asked.actions),
    expires: DateTime.addDuration(at, access.lasts),
    secret,
    revoke,
  });
};

/**
 * Keeps a secret the host handed out, after the ones before it.
 *
 * @category constructors
 */
export const handOut = <H extends Granting>(host: H, secret: Redacted.Redacted<string>): H =>
  withAccess(host, { handed: [...host.access.handed, secret] });

/**
 * Keeps a secret the host was asked to revoke, after the ones before it. A second revoke of one secret is kept twice, so a test sees it.
 *
 * @category constructors
 */
export const revoke = <H extends Granting>(host: H, secret: Redacted.Redacted<string>): H =>
  withAccess(host, { revoked: [...host.access.revoked, secret] });
