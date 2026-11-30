/**
 * What an issue is: a numbered item on a repository where people track work, that is not a change request, and this package's id of one.
 *
 * **Details**
 *
 * Some hosts number issues and change requests in one list, and some in two. These words never assume either: an `IssueNumber` is not a `ChangeNumber`, and an `IssueId` is not a `ChangeRequestId`, so a caller always says which kind it means.
 */
import { Schema } from "effect";
import { RepositoryPath } from "./RepositoryPath.ts";

/**
 * Schema for the number the host gave an issue in its repository: a whole number above 0. It is not a `ChangeNumber`.
 *
 * @category models
 */
export const IssueNumber = Schema.Int.check(Schema.isGreaterThan(0)).pipe(Schema.brand("@kalfa/codehost/IssueNumber"));

export type IssueNumber = typeof IssueNumber.Type;

/**
 * This package's own id of an issue: the repository path and the number. Two are equal when their fields are.
 *
 * @category models
 */
export class IssueId extends Schema.Class<IssueId, { readonly brand: unique symbol }>("@kalfa/codehost/IssueId")({
  repository: RepositoryPath,
  number: IssueNumber,
}) {}
