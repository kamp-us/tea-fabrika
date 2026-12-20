"""Lark syntax-only experiment. Source offsets are zero-based Unicode code points."""
from pathlib import Path
from lark import Lark, Token
from lark.exceptions import UnexpectedInput

parser = Lark(
    Path(__file__).with_name("fabsh.lark").read_text(),
    parser="lalr", lexer="contextual", propagate_positions=True,
)


def decode_quoted(token):
    # One decoded character may occupy two original characters. Preserve that map.
    # This experiment accepts backslash-quote and backslash-backslash only.
    source = str(token)
    characters = []
    origins = []
    index = 1
    while index < len(source) - 1:
        start = index
        if source[index] == "\\":
            index += 1
            if source[index] not in ('"', "\\"):
                raise ValueError(f"Unknown escape at offset {token.start_pos + start}")
        characters.append(source[index])
        index += 1
        origins.append((token.start_pos + start, token.start_pos + index))
    origins.append((token.end_pos - 1, token.end_pos - 1))  # decoded EOF
    return "".join(characters), origins


def parse(source):
    return parser.parse(source)


def report_error(source, exc, origins=None):
    position = exc.pos_in_stream
    if position < 0:
        position = len(source)
    if origins is not None:
        first, last = origins[position]
        return f"original offsets [{first}, {last}), {exc.__class__.__name__}"
    return f"offset {position}, {exc.__class__.__name__}"


def main():
    def accepts_after(source):
        draft=parser.parse_interactive(source)
        draft.exhaust_lexer()
        return draft.accepts()

    assert accepts_after("from . use land, ") == accepts_after("@t7:") == {"IDENT"}
    assert accepts_after("from . use la") == {"COMMA","$END","_NL"}
    print("Lark expects IDENT for either missing name, and accepts a complete line ending in la")
    for room in [".", "~/bin", "/public/v.2", "/public/v(2)"]:
        source = f"from {room} use land, try_once"
        origin, first, second = next(parse(source).find_data("bring_in")).children
        assert [str(origin), str(first), str(second)] == [room, "land", "try_once"]
        assert source[origin.start_pos:origin.end_pos] == room
    for word in ["useful", "fromage"]:
        assert next(parse(word).find_data("start_call"))
    for broken in ["use", "from", "use land", "use @changes", "from . use @changes", "from . use", "from.use land", "from . use land,", "from //bad use land"]:
        try:
            parse(broken)
        except UnexpectedInput:
            continue
        raise AssertionError(broken)
    print("explicit imports accepted, missing rooms and prompt actor requirements refused")
    schedule = 'schedule --step "land --ticket 7" as nightly'
    tree = parse(schedule)
    call = next(tree.find_data("start_call"))
    arguments = list(call.find_data("argument"))
    assert len(arguments) == 1
    assert str(arguments[0].children[0]) == "--step"
    quoted = next(tree.scan_values(lambda value: isinstance(value, Token) and value.type == "QUOTED"))
    assert str(next(tree.find_data("name_clause")).children[0]) == "nightly"
    print("quoted schedule:", schedule)
    print(tree.pretty().rstrip())
    decoded, origins = decode_quoted(quoted)
    child = parse(decoded)  # a declaration would request this step parse
    inner = next(child.find_data("argument"))
    value = inner.children[1].children[0]
    start, end = origins[value.start_pos][0], origins[value.end_pos - 1][1]
    assert schedule[start:end] == "7"
    print("nested ticket source:", (start, end), repr(schedule[start:end]))
    text = 'schedule --note "land --ticket 7" as nightly'
    same_spelling = next(parse(text).find_data("quoted")).children[0]
    assert decode_quoted(same_spelling)[0] == decoded
    print("same bytes in text field remain one quote token; grammar cannot decide their declared type")

    words = 'write --notes "https://example.org  as -> //  two spaces" as out'
    tree = parse(words)
    text_token = next(tree.find_data("quoted")).children[0]
    assert decode_quoted(text_token)[0] == 'https://example.org  as -> //  two spaces'
    assert parse("  // quiet").children[0].data == "comment_line"
    parse("note --text https://example.org")
    print("quoted punctuation and repeated spaces preserved, quiet comment separate")

    bindings = parse('watch_request --request 41 with { changes: @sandbox } as trial')
    sibling = parse('watch_request --request 42 as normal')
    assert len(list(bindings.find_data("binding"))) == 1
    assert not list(sibling.find_data("binding"))
    print("with binding belongs to named call, sibling has none")

    post = parse('# @t7 fix --answer q42 --notes "rename the flag"')
    assert next(post.find_data("post_line"))
    assert not list(post.find_data("typed_input"))
    print("# preserved as post", post.children[0].children[0])

    good = '@reviewer: changes -> @builder.fix { notes: why } max 2\n  then -> ? -> @builder.fix'
    tree = parse(good)
    assert len(list(tree.find_data("question"))) == 1
    assert len(list(tree.find_data("mapping"))) == 1
    print("capped question accepted:", good)
    for label, broken in [
        ("trailing comment", "ci as ci // explain"),
        ("unclosed quote", 'schedule --step "land --ticket 7'),
        ("second then", good + ' then -> stopped!'),
    ]:
        try:
            parse(broken)
        except UnexpectedInput as exc:
            print(label, report_error(broken, exc))
            if label == "trailing comment":
                assert exc.pos_in_stream == broken.index("//")
                continue
            assert exc.pos_in_stream == broken.index('"' if label == "unclosed quote" else " then -> stopped!") + (0 if label == "unclosed quote" else 1)
        else:
            raise AssertionError(label)

    outer = r'schedule --step "land --notes \"two words\" --ticket 7 then" as nightly'
    quoted = next(parse(outer).find_data("quoted")).children[0]
    decoded, origins = decode_quoted(quoted)
    try:
        parse(decoded)
    except UnexpectedInput as exc:
        print("inner syntax failure after escapes:", report_error(decoded, exc, origins))
        first, _ = origins[exc.pos_in_stream]
        assert first == outer.index("then")
    else:
        raise AssertionError("expected nested parse refusal")
    # An ignored-whitespace lexer cannot enforce every required word gap.
    adjacent = parse('schedule --step"land"')
    assert next(adjacent.find_data("argument"))
    print("known grammar gap: accepts adjacent flag and quote without a space")
    print("all assertions held")


if __name__ == "__main__":
    main()
