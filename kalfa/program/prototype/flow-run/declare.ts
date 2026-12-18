// PROTOTYPE, throwaway, never merged. Plain declarations for the compiler.
export interface Field {
  readonly kind: string;
  readonly parent?: Field;
  readonly schema?: unknown;
}
export type Fields = Readonly<Record<string, Field>>;
export type Values = Readonly<Record<string, string | number>>;
interface Hop {
  readonly to: string;
  readonly input: string;
  readonly take: Readonly<Record<string, string>>;
}
export interface Question {
  readonly id: string;
  readonly site: string;
  readonly target: { readonly to: string; readonly input: string };
  readonly fields: Fields;
  readonly routes: ReadonlyArray<{
    readonly name: string;
    readonly fields: Fields;
    readonly hops: ReadonlyArray<Hop>;
  }>;
}
export interface Declaration {
  readonly needs?: readonly string[];
  readonly name: string;
  readonly folder?: string;
  readonly args: Fields;
  readonly inputs: Readonly<Record<string, Fields>>;
  readonly events: Readonly<Record<string, Fields>>;
  readonly outputs?: Fields;
  readonly optional?: ReadonlyArray<string>;
  readonly invalid?: boolean;
  readonly questions?: ReadonlyArray<Question>;
}
export const F = {
  commit: { kind: "commit" },
  text: { kind: "text" },
  count: { kind: "count" },
  ticket: { kind: "ticket" },
  agent: { kind: "agent" },
} as const;
export const declare = <const D extends Omit<Declaration, "name">>(
  name: string,
  parts: D,
): D & { readonly name: string } => ({ name, ...parts });

export function lookup<T>(
  record: Readonly<Record<string, T>> | undefined,
  key: string,
): T | undefined {
  return record && Object.hasOwn(record, key) ? record[key] : undefined;
}
