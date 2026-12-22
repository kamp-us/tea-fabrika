// A law that takes a file's text as a value, as `import text from "./changerequest.fab.ts?raw"`.
declare module "*?raw" {
  const text: string;
  export default text;
}

/** Vite's own glob, for a law over every program file of the pack. */
interface ImportMeta {
  glob(
    patterns: readonly string[],
    options: { readonly query: "?raw"; readonly import: "default" },
  ): Record<string, () => Promise<string>>;
  glob(patterns: readonly string[]): Record<
    string,
    () => Promise<{
      readonly declaration: import("@kalfa/program").Program.Declaration;
      readonly implementation: unknown;
    }>
  >;
}
