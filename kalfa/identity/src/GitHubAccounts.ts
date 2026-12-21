// A stub so the laws compile: the build replaces it.
import * as GitHub from "@kalfa/github";
import { Layer, Schema, Stream } from "effect";

import { Accounts } from "./Accounts.ts";
import { Site } from "./Ids.ts";

export const site: Site = Site.make("github");

export const GetUser = GitHub.route("GET /user", { success: Schema.Struct({}) });

export const layer = (_options: {
  readonly clientId: string;
}): Layer.Layer<Accounts, never, GitHub.GitHub> =>
  Layer.succeed(Accounts, Accounts.make({ site, authorize: Stream.empty }));
