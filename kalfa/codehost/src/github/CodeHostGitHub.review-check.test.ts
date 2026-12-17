import { expect, it } from "@effect/vitest";

import { lawsRun, REVIEW_CHECK_LAWS, reviewChecks } from "../CodeHostTest.test-support.ts";
import { runs, subject } from "./ReviewChecks.test-support.ts";

const suite = "github review and check reads";
reviewChecks(suite, subject, { runs, timeout: 5000 });

it("scenario: the GitHub review and check suite ran every shared law", () => {
  expect(lawsRun(suite)).toEqual(REVIEW_CHECK_LAWS);
});
