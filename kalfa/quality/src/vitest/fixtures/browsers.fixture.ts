// FH4's fixture: prints the browser Playwright would launch in a file run through base. It checks nothing itself.
import { chromium } from "playwright";
import { it } from "vitest";

it("prints the browser Playwright finds", () => {
  console.log(`browser: ${chromium.executablePath()}`);
});
