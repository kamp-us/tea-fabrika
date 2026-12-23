import type { RepositoryPath } from "@kalfa/codehost";
import { Permission } from "@kalfa/permissions";
import { Option, Result } from "effect";

import { model, permissions } from "./Access.ts";
import { checksOf, type Row } from "./BranchSettings.ts";

/** The right to publish a reviewer's verdict as a check. A host asks for its proof at the post. */
export class MayCheck extends Permission<MayCheck>()("@kalfa/os/MayCheck", {
  model,
  on: "checks",
  permission: "check",
}) {}

/** The only program that may publish a verdict. */
const program = "/packs/fabrika/review";

/** The proof that this installed program may publish its verdict on the repository's commits, by the reviewed rows alone. */
export const mayCheck = (
  relationships: readonly Row[],
  name: string,
  repository: RepositoryPath.RepositoryPath,
) => {
  if (name !== program) return Option.none();
  return Result.getSuccess(
    MayCheck.checkIn(permissions.empty, "program:fabrika/review", checksOf(repository), {
      contextual: relationships,
    }),
  );
};
