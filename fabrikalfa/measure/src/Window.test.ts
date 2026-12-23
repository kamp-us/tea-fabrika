// The window's words, and what "the last 24 hours" ends at.
import { describe, expect, it } from "@effect/vitest";
import { DateTime, Result } from "effect";

import * as Window from "./Window.ts";

const readAt = DateTime.makeUnsafe("2026-12-23T08:00:00Z");
const iso = (words: Window.Words) =>
  Result.map(Window.parse(words), (window) => {
    const { from, to } = Window.resolve(window, readAt);
    return [DateTime.formatIso(from), DateTime.formatIso(to)];
  });

describe("W1, the words of a window", () => {
  it.each<[string, Window.Words, string, string]>([
    ["no word", {}, "2026-12-22T08:00:00.000Z", "2026-12-23T08:00:00.000Z"],
    ["24h", { window: "24h" }, "2026-12-22T08:00:00.000Z", "2026-12-23T08:00:00.000Z"],
    ["7d", { window: "7d" }, "2026-12-16T08:00:00.000Z", "2026-12-23T08:00:00.000Z"],
    [
      "two times",
      { from: "2026-12-20T01:02:03Z", to: "2026-12-21" },
      "2026-12-20T01:02:03.000Z",
      "2026-12-21T00:00:00.000Z",
    ],
  ])("pinned: %s", (_name, words, from, to) => {
    expect(iso(words)).toEqual(Result.succeed([from, to]));
  });

  it.each<[string, Window.Words]>([
    ["an unknown span", { window: "3w" }],
    ["one time without the other", { from: "2026-12-20" }],
    ["the other without the one", { to: "2026-12-20" }],
    ["a span and times", { window: "24h", from: "2026-12-20", to: "2026-12-21" }],
    ["a date that is none", { from: "2026-13-45", to: "2026-12-21" }],
    ["a word that is no date", { from: "yesterday", to: "2026-12-21" }],
    ["an empty stretch", { from: "2026-12-21", to: "2026-12-21" }],
    ["a stretch that runs back", { from: "2026-12-22", to: "2026-12-21" }],
  ])("pinned: %s is refused with the good forms", (_name, words) => {
    const parsed = Window.parse(words);
    const message = Result.isFailure(parsed) ? parsed.failure.message : "accepted";
    for (const form of ["--window 24h", "--window 7d", "--from", "--to", "2026-12-22T08:00:00Z"]) {
      expect(message).toContain(form);
    }
  });
});
