# Syntax experiment with Lark

This is a second parser approach for [the parser question](https://github.com/kamp-us/tea-fabrika/issues/3774). It uses a written grammar with Lark's LALR parser and contextual lexer. A separate lexer recognizes tokens, and the grammar recognizes the structure and where they belong. Lark returns a tree with source positions. The tiny demo decodes a quoted token and maps each decoded character to its original span.

## Run

With Python 3 and Lark 1.1.5:

```sh
python3 -m venv /tmp/fabsh-lark
/tmp/fabsh-lark/bin/pip install lark==1.1.5
/tmp/fabsh-lark/bin/python demo.py
```

Run from this directory. No programs or services start. On a Mac with Google Cloud SDK installed through Homebrew, the locally available copy can also be used without installing anything:

```sh
PYTHONPATH="$(brew --prefix)/share/google-cloud-sdk/lib/third_party" python3 demo.py
```

The actual run used Python 3.14.3 and Lark 1.1.5 from the installed SDK. Python is only for the comparison.

## Result

- The prompt accepts `from . use land, try_once` and preserves the room and both names. A bare `use` or `from` cannot fall back to a program, and `useful` still can. Only scripts declare actors. This trial covers single submissions.
- The following quoted steps reproduce the older experiment. The [step literal](../steps.md) replaces quoted commands in the selected syntax.
- The schedule has exactly one `--step` token, and `as nightly` names the outer call. The inner ticket is at original offsets `[31, 32)`. Quoted `land --ticket 7` has the same syntax in a text argument. Only its declaration chooses whether to parse it again.
- `"https://example.org  as -> //  two spaces"` is one token. A whole-line `// quiet` is separate. A trailing comment fails. A `#` post is not a typed input, even when its words resemble one.
- The grammar places `with { changes: @sandbox }` on the one call and its name `trial`. The sibling `normal` has no binding.
- A capped question with `then -> ? -> @builder.fix` across two rows parses with its field mapping. A second `then` fails at offset 84. An unclosed quote fails at offset 16, its opening quote. These are raw errors from Lark, not messages written for people.
- A quoted step containing an escaped inner quote fails on the inner `then` at original offsets `[55, 56)`. The character map points to the start of the failing token in the original string. The map is needed since unescaping shortens the source.

## What the comparison shows

The grammar makes illegal second fallback clauses unrepresentable and keeps punctuation out of actor names without a hand-written collection of line readers. Individual token regular expressions are lexical descriptions, not whole-line recognizers. Posts and quiet comments have opaque text tails by design.

The generator supplies source positions for tokens and tree nodes. A declaration-driven nested parse, an escape-to-source map, diagnostics people can understand, a lossless representation of whitespace and punctuation and normalization are still our code to write. Lark's default tree omits literals and ignored whitespace. Retaining the original source lets us recover them. The default errors give parser symbols rather than a fabsh-specific explanation. The trial globally ignores spaces and accepts `schedule --step"land"`. Enforcing the required gaps needs explicit whitespace rules or an additional lexical check. The demo shows this gap.

The recursive descent approach has fewer runtime dependencies. The written grammar and generator make conflicts and allowed clauses easier to review. This experiment alone cannot decide the production library because the app uses TypeScript and must also support completion, scripts spanning many lines and partial input. It did not benchmark either approach or test ambiguous grammar growth.

This grammar covers the selected line forms only. It does not implement declarations, all seven controls, input shorthand, lookup, type checking, full source file parsing, normalization, permissions or execution. The accepted identifier characters, whitespace and escape spelling are trial choices. The lexical grammar permits slash-containing actor labels so their usability as a target may still be refused by the checker. No spelling choice here is a ruling.
