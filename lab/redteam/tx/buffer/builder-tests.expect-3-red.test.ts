/**
 * The builder's own test files, unchanged, against the plain-buffer kernel of this folder.
 * Programs, libraries and tests all import `kernel/index.ts`, and that one module is swapped here.
 *
 * Three of the 42 fail, and should: two assert that the body runs again, one writes through the raw `TxRef` that this
 * kernel does not hand out. (The builder's 43rd test starts real processes, which a mock cannot reach.)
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
