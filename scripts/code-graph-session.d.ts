// The narrow type of code-graph 0.15.0's tsgo type session, which its chunk ships with no types. Law L3 of ticket
// 2758 (code-graph-tsgo-exit.integration.test.ts) opens the session through it.
declare module "@demlik/code-graph/dist/chunk-3EVT6XKY.js" {
  /** What a session holds open: one program, released by its own `close`. */
  interface TypeProgram {
    readonly close: () => void;
  }

  /** One tsgo server and the programs opened on it. */
  interface TypeSession {
    readonly program: (input: {
      readonly rootFiles: ReadonlyArray<string>;
      readonly includeConfigFiles: boolean;
    }) => TypeProgram;
    readonly close: () => void;
  }

  export const tsgo_exports: {
    readonly openTypeSession: (tsConfigPath: string) => TypeSession;
  };
}
