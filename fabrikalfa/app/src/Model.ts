/**
 * fabrikalfa's permission model: who may ask for which action on a repository, and who may fetch a secret.
 *
 * **Details**
 *
 * One relation per action, so "may open but not close" is a row. An asker holds relations on repositories; the app holds the one relation
 * on its secrets, whose fetch check lives in `Grant.ts`, unexported, so only the grant can fetch the App's key. Relations have no `change`: nothing writes a row while the app runs, the settings file holds them all.
 */
import { Model, Permission, Relation } from "@kalfa/permissions";

const askers = Relation.many(["asker"]);

/**
 * The model: askers, the app, repositories with one relation and one permission per action, and secrets the app may fetch.
 *
 * @category models
 */
export const model = Model.make("fabrikalfa")
  .type("asker", {})
  .type("app", {})
  .type("repository", {
    relations: {
      reader: askers,
      pusher: askers,
      opener: askers,
      closer: askers,
      checker: askers,
      commenter: askers,
      ruler: askers,
      setter: askers,
      variable_writer: askers,
    },
    permissions: {
      read: (r) => r.union("reader"),
      push: (r) => r.union("pusher"),
      open: (r) => r.union("opener"),
      close: (r) => r.union("closer"),
      postCheck: (r) => r.union("checker"),
      comment: (r) => r.union("commenter"),
      putRefRule: (r) => r.union("ruler"),
      putHostSettings: (r) => r.union("setter"),
      putRepositoryVariable: (r) => r.union("variable_writer"),
    },
  })
  .type("secret", {
    relations: { fetcher: Relation.many(["app"]) },
    permissions: { fetch: (r) => r.union("fetcher") },
  });

/** @category permissions */
export class MayRead extends Permission<MayRead>()("fabrikalfa/MayRead", {
  model,
  on: "repository",
  permission: "read",
}) {}

/** @category permissions */
export class MayPush extends Permission<MayPush>()("fabrikalfa/MayPush", {
  model,
  on: "repository",
  permission: "push",
}) {}

/** @category permissions */
export class MayOpen extends Permission<MayOpen>()("fabrikalfa/MayOpen", {
  model,
  on: "repository",
  permission: "open",
}) {}

/** @category permissions */
export class MayClose extends Permission<MayClose>()("fabrikalfa/MayClose", {
  model,
  on: "repository",
  permission: "close",
}) {}

/** @category permissions */
export class MayPostCheck extends Permission<MayPostCheck>()("fabrikalfa/MayPostCheck", {
  model,
  on: "repository",
  permission: "postCheck",
}) {}

/** @category permissions */
export class MayComment extends Permission<MayComment>()("fabrikalfa/MayComment", {
  model,
  on: "repository",
  permission: "comment",
}) {}

/** @category permissions */
export class MayPutRefRule extends Permission<MayPutRefRule>()("fabrikalfa/MayPutRefRule", {
  model,
  on: "repository",
  permission: "putRefRule",
}) {}

/** @category permissions */
export class MayPutHostSettings extends Permission<MayPutHostSettings>()(
  "fabrikalfa/MayPutHostSettings",
  {
    model,
    on: "repository",
    permission: "putHostSettings",
  },
) {}

export class MayPutRepositoryVariable extends Permission<MayPutRepositoryVariable>()(
  "fabrikalfa/MayPutRepositoryVariable",
  {
    model,
    on: "repository",
    permission: "putRepositoryVariable",
  },
) {}
