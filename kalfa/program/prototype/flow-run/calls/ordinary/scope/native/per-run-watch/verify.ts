// A build check for this declaration/handler pair. Imports are erased.
// A general pack builder could generate one such assertion for each pair.
import type { Layer, Types } from "effect";

import type * as Declaration from "./ChangeRequest.ts";
import type { ChangeRequestLive } from "./ChangeRequestLive.ts";

type IdOf<T> = T extends {
  readonly operation: unknown;
  readonly role: string;
  readonly Identifier: infer Id;
}
  ? Id
  : never;

export type Declared<Module> = IdOf<Module[keyof Module]>;
export type Assert<T extends true> = T;
export type Matches<Module, Live extends Layer.Any> = Types.Equals<
  Declared<Module>,
  Layer.Services<Live>
>;

export type PublishedServicesMatch = Assert<Matches<typeof Declaration, typeof ChangeRequestLive>>;
