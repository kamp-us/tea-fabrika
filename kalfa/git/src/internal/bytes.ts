// Bytes put one after the other: the memory adapter hashes a patch's fields as one string of bytes, and the process adapter
// joins the chunks git printed. And text cut to a number of bytes at a character.

/**
 * The parts one after the other, as one array of bytes.
 *
 * @internal
 */
export const joined = (parts: ReadonlyArray<Uint8Array>): Uint8Array => {
  const whole = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;

  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }

  return whole;
};

const encoder = new TextEncoder();

// A decoder that keeps a byte order mark: the default one drops a mark at the start of what it reads, so the text would lose a character, and a value that starts with one would not be found.
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

/**
 * How many bytes of a character a cut at a byte of it can leave past the cut: the longest character, the four bytes of an emoji, less its first. A read that keeps this many
 * more bytes than the text it means to keep lets `fit` cut back to a whole character without ever decoding half of one.
 *
 * @internal
 */
export const PAST_THE_CUT = encoder.encode("\u{1F600}").length - 1;

/**
 * What a stream of bytes says, as text, with a byte order mark at its start kept as a character.
 *
 * @internal
 */
export const readText = (bytes: Uint8Array): string => decoder.decode(bytes);

/**
 * The text, cut back to the most whole characters that fit in `most` bytes of UTF-8: a character the cut would split is left out, so the answer is never more than `most` bytes.
 *
 * @internal
 */
export const fit = (text: string, most: number): string => {
  const bytes = encoder.encode(text);

  // A byte that is neither the first of a character nor a whole one, `10xxxxxx`, would start the part the cut leaves out.
  let end = most;

  while (((bytes[end] ?? 0) & 0xc0) === 0x80) {
    end -= 1;
  }

  return decoder.decode(bytes.subarray(0, end));
};

/**
 * Each byte as the character of the same number, U+0000 to U+00FF: what `String.fromCharCode(...bytes)` gives, without
 * spreading the bytes into a call. For the ASCII parts of git's output (a head, a key, an id), where a byte past 0x7F
 * must stay a character of its own so the pattern after it fails.
 *
 * @internal
 */
export const latin1 = (bytes: Uint8Array): string => {
  let text = "";

  for (let i = 0; i < bytes.length; i++) {
    text += String.fromCharCode(bytes[i] ?? 0);
  }

  return text;
};
