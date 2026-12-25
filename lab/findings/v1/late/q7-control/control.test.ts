/** Control for question 7: a plain lookup that answers a typed `NoNote`, with no kernel, no Rpc and no Effect. */
import { describe, expect, it } from "vitest";

type NoNote = { readonly tag: "NoNote"; readonly id: string };
type Answer = { readonly ok: readonly string[] } | { readonly failed: NoNote };

/** Made-up notes, kept by id as the c2 maintainer's `byId` state keeps them. */
const byId: Readonly<Record<string, { text: string; words: readonly string[] }>> = {
  "1": { text: "tea is ready", words: ["tea", "is", "ready"] },
};

const words = (id: string): Answer => {
  const kept = Object.hasOwn(byId, id) ? byId[id] : undefined;
  return kept === undefined ? { failed: { tag: "NoNote", id } } : { ok: kept.words };
};

describe("plain read for a note", () => {
  it("answers the words of a note that is there", () => {
    expect(words("1")).toEqual({ ok: ["tea", "is", "ready"] });
  });

  it("answers a typed NoNote, not null, for a note that is not there", () => {
    const answer = words("2");
    expect(answer).not.toBe(null);
    expect(answer).toEqual({ failed: { tag: "NoNote", id: "2" } });
  });

  it("does not take an inherited key for a note", () => {
    expect(words("toString")).toEqual({ failed: { tag: "NoNote", id: "toString" } });
  });

  it("makes the caller check the tag before it reads the words", () => {
    const answer = words("2");
    // @ts-expect-error `ok` is not on the `failed` side, so a caller cannot skip the check.
    void answer.ok;
    expect("failed" in answer && answer.failed.tag).toBe("NoNote");
  });
});
