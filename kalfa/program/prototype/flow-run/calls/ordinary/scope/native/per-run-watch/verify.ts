// A declaration is publishable only when its roles match the handler's services.
// The build can check the pair with type-only imports.
import type { Layer, Types } from "effect";

type IdOf<T> = T extends {
  readonly operation: unknown;
  readonly role: string;
  readonly Identifier: infer Id;
}
  ? Id
  : never;

type Declared<Module> = IdOf<Module[keyof Module]>;
export type Checked<Module, Live extends Layer.Any> =
  Types.Equals<Declared<Module>, Layer.Services<Live>> extends true ? Module : never;
