// P25 slice 1, fabrika/: any tool name and JSON arguments read to a Call.
import { expect, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { closed, declaration, options, PARTS, Port, text, valueFor } from "./Tools.test-support.ts";
import * as Tools from "./Tools.ts";

for (const part of PARTS) {
  it.prop(
    "T2: any name and JSON return a Call; hidden and unknown tools refuse, invalid values refuse, good values keep the port type" +
      ` (part ${part} of ${PARTS.length})`,
    {
      ports: Arbitrary.array(Arbitrary.schema(Port), { maxLength: 16 }),
      input: Schema.Json,
      name: Schema.String,
      text,
      n: Schema.Int,
    },
    ({ ports, input, name, text: s, n }) => {
      const { program, entries } = declaration("pack/sample", ports);
      const listed = Tools.list([program]);
      expect(Result.isSuccess(listed)).toBe(true);
      expect(Schema.is(Tools.Call)(Tools.read([program], name, input))).toBe(true);
      expect(Tools.read([program], `missing/${name}`, input)).toEqual({
        _tag: "refused",
        reason: "unknown_tool",
      });
      expect(Tools.read([program], "ps", {})).toEqual({ _tag: "ps" });

      for (const { key, schema, port } of entries) {
        const tool = `sample_${key}`;
        const call = Tools.read([program], tool, input);

        if (!port.read && port.hidden) {
          expect(call).toEqual({ _tag: "refused", reason: "unknown_tool" });
          expect(Tools.read([program], tool, { value: valueFor(port.shape, s, n) })).toEqual({
            _tag: "refused",
            reason: "unknown_tool",
          });
          continue;
        }

        const decoded = Schema.decodeUnknownResult(
          Schema.toCodecJson(Schema.Struct({ value: schema })),
          closed,
        )(input);
        expect(call).toEqual(
          Result.isFailure(decoded)
            ? { _tag: "refused", reason: "bad_input" }
            : port.read
              ? { _tag: "query", program: program.name, name: key, query: decoded.success.value }
              : {
                  _tag: "write",
                  program: program.name,
                  m: { ...decoded.success.value, _tag: key },
                },
        );
        const invalid = port.read && port.shape === "text" ? false : null;
        expect(Tools.read([program], tool, { value: invalid })).toEqual({
          _tag: "refused",
          reason: "bad_input",
        });
        const value = port.read && port.shape === "text" ? null : valueFor(port.shape, s, n);
        expect(Tools.read([program], tool, { value })).toEqual(
          port.read
            ? { _tag: "query", program: program.name, name: key, query: value }
            : { _tag: "write", program: program.name, m: { ...value, _tag: key } },
        );

        const alternate =
          port.shape === "text"
            ? port.read
              ? null
              : { name: s }
            : port.shape === "union"
              ? { value: s }
              : value;

        expect(Tools.read([program], tool, { value: alternate })).toEqual(
          port.read
            ? { _tag: "query", program: program.name, name: key, query: alternate }
            : { _tag: "write", program: program.name, m: { ...alternate, _tag: key } },
        );
        expect(Tools.read([program], tool, { value, unexpected: input })).toEqual({
          _tag: "refused",
          reason: "bad_input",
        });

        if (!(port.read && port.shape === "text")) {
          expect(
            Tools.read([program], tool, {
              value: { ...valueFor(port.shape, s, n), unexpected: input },
            }),
          ).toEqual({
            _tag: "refused",
            reason: "bad_input",
          });
        }
      }
    },
    options(100, part),
  );
}

it.prop(
  "T2: ps accepts an empty object and refuses every other JSON argument",
  { input: Schema.Json },
  ({ input }) => {
    const emptyObject = Schema.Record(Schema.String, Schema.Json).check(Schema.isMaxProperties(0));
    expect(Tools.read([], "ps", {})).toEqual({ _tag: "ps" });
    expect(Tools.read([], "ps", input)).toEqual(
      Schema.is(emptyObject)(input) ? { _tag: "ps" } : { _tag: "refused", reason: "bad_input" },
    );

    for (const args of [null, [input], { unexpected: input }]) {
      expect(Tools.read([], "ps", args)).toEqual({ _tag: "refused", reason: "bad_input" });
    }
  },
  options(300),
);
