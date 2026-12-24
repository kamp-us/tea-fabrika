/**
 * The builder's own test files, unchanged, against the plain-buffer kernel of this folder.
 * Programs, libraries and tests all import `kernel/index.ts`, and that one module is swapped here.
 */
import { vi } from "vitest";

vi.mock("../../../contenders/tx/kernel/index.ts", () => import("./index.ts"));

await import("../../../contenders/tx/test/notes.test.ts");
await import("../../../contenders/tx/test/crash.test.ts");
await import("../../../contenders/tx/test/concurrency.test.ts");
await import("../../../contenders/tx/test/wiring.test.ts");
await import("../../../contenders/tx/test/evolution.test.ts");
await import("../../../contenders/tx/test/identity.test.ts");
await import("../../../contenders/tx/test/undo.test.ts");
