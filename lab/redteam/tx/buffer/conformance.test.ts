/** The shared black-box suite against the plain-buffer kernel, with the same adapter. */
import { vi } from "vitest";
import { conformance } from "../../../conformance/suite.ts";

vi.mock("../../../contenders/tx/kernel/index.ts", () => import("./index.ts"));

const { make } = await import("../conformance/driver.ts");
conformance(make("buffer"));
