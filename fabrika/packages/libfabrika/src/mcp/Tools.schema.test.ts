// P25 slice 1, fabrika/: the listed JSON Schema agrees with the decoder.
import { expect, it } from "@effect/vitest";

import { Forms, makeForm, options, PARTS, toolFor, validator } from "./Tools.test-support.ts";
import * as Tools from "./Tools.ts";

for (const part of PARTS) {
  it.prop(
    "P4: the listed schema agrees with the decoder within JSON Schema's checks" +
      ` (part ${part} of ${PARTS.length})`,
    { sample: Forms.Outside },
    ({ sample: { description, key, value } }) => {
      const form = makeForm(description);
      const listed = validator(toolFor(form, key).inputSchema)({ value });
      const accepted = Tools.Call.isAnyOf(["write"])(
        Tools.read([form.program], `drawn_${key}`, { value }),
      );
      expect(!accepted || listed).toBe(true);

      if (form.exact) {
        expect(listed).toBe(accepted);
      }
    },
    options(100, part),
  );
}
