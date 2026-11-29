// Today's tooling, serving both versions. What a test file's name says of its kind (a test that needs a real resource runs only in main's full run; a test's kind follows what it uses, never its name): a
// test that reaches a real thing, a process, a file, a socket or a server, is named
// `*.integration.test.ts`, in next/ and in tooling alike, and runs only on main's full run.
// The one copy of that name's pattern for the lint (test-kind.ts). Each package's `test` script leaves such a
// file out by the same name, and its `test:integration` script runs it.

const INTEGRATION = /\.integration\.test\.tsx?$/;

/** Whether `path` names a test that reaches a real thing: `*.integration.test.ts` or `.tsx`. */
export const isIntegration = (path: string): boolean => INTEGRATION.test(path);
