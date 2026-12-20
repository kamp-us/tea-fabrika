---
summary: A runnable Elm trial of private modules in a package and private functions in a module, including a Tracker implementation change.
---

# Two kinds of hiding in Elm

Input to [3793](https://github.com/kamp-us/tea-fabrika/issues/3793). Ran with Elm 0.19.1 and Node 26.13.0 on December 20, 2026.

## What happened

- Elm's own `Array` imports `Elm.JsArray`. The package's `exposed-modules` list includes `Array`, but omits
  `Elm.JsArray`. Our Tracker calls `Array.get` and compiles. Trying to import `Elm.JsArray` directly from the same
  application fails with `MODULE NOT FOUND`.
  [Array source](https://github.com/elm/core/blob/1.0.5/src/Array.elm#L48) and
  [package manifest](https://github.com/elm/core/blob/1.0.5/elm.json).
- Within our application, Tracker exposes `readTicket` and hides `ticketBrief`. The caller can read mock ticket
  history through `readTicket`. A caller trying to call `Tracker.ticketBrief` receives `NAMING ERROR`, specifically
  because Tracker does not expose that value. Elm's [modules guide](https://guide.elm-lang.org/webapps/modules)
  uses this same approach to hide a word count helper.
- Tracker switches from an array lookup to a list lookup, and renames its helper to `makeBrief`. The original
  caller compiles again without edits, after moving the first build aside. Both builds return the same results for
  six calls: empty history, negative index, revision 4, revision 5, missing revision, and revision 5 again.

## Rerun

Run in its own shell with Elm 0.19.1 and Node 26.13.0 on PATH. It copies the existing Elm package cache if available
and leaves a temporary directory with the build files. An empty cache needs network access to fetch the pinned dependencies.

```sh
set -eu
elm --version
node --version
trial=$(mktemp -d)
mkdir -p "$trial/elm-home" "$trial/src"
cache=${ELM_HOME:-"$HOME/.elm"}
if [ -d "$cache/0.19.1" ]; then
    cp -R "$cache/0.19.1" "$trial/elm-home/"
fi
export ELM_HOME="$trial/elm-home"
cd "$trial"
cat > elm.json <<'JSON'
{
    "type": "application",
    "source-directories": ["src"],
    "elm-version": "0.19.1",
    "dependencies": {
        "direct": {"elm/core": "1.0.5", "elm/json": "1.1.3"},
        "indirect": {}
    },
    "test-dependencies": {"direct": {}, "indirect": {}}
}
JSON
cat > src/Tracker.elm <<'ELM'
module Tracker exposing (readTicket)

import Array

readTicket : Int -> List { revision : Int, openCriteria : Int } -> Maybe { revision : Int, openCriteria : Int }
readTicket index history =
    Array.get index (Array.fromList history)
        |> Maybe.map ticketBrief

ticketBrief ticket =
    { revision = ticket.revision, openCriteria = ticket.openCriteria }
ELM
cat > src/Caller.elm <<'ELM'
port module Caller exposing (main)

import Json.Encode as Encode
import Platform
import Tracker exposing (readTicket)

port check : (() -> msg) -> Sub msg
port report : Encode.Value -> Cmd msg

main : Program () () ()
main =
    Platform.worker
        { init = \_ -> ( (), Cmd.none )
        , update = \_ _ -> ( (), report results )
        , subscriptions = \_ -> check identity
        }

results : Encode.Value
results =
    let
        history =
            [ { revision = 4, openCriteria = 0 }
            , { revision = 5, openCriteria = 1 }
            ]

        encodeBrief brief =
            Encode.object
                [ ( "revision", Encode.int brief.revision )
                , ( "openCriteria", Encode.int brief.openCriteria )
                ]

        cases =
            [ readTicket 0 []
            , readTicket -1 history
            , readTicket 0 history
            , readTicket 1 history
            , readTicket 2 history
            , readTicket 1 history
            ]
    in
    Encode.list (Maybe.map encodeBrief >> Maybe.withDefault Encode.null) cases
ELM
cat > verify.cjs <<'JS'
const assert = require("node:assert/strict");
const { Elm } = require("./caller.js");
const app = Elm.Caller.init({ flags: null });
const timeout = setTimeout(() => {
    throw Error("No reply from Elm");
}, 5000);
app.ports.report.subscribe((results) => {
    assert.deepEqual(results, [
        null, null,
        { revision: 4, openCriteria: 0 },
        { revision: 5, openCriteria: 1 },
        null,
        { revision: 5, openCriteria: 1 }
    ]);
    clearTimeout(timeout);
    console.log("Passed all six cases");
});
app.ports.check.send(null);
JS
elm make src/Caller.elm --output=caller.js
node verify.cjs
cat > src/HiddenModule.elm <<'ELM'
module HiddenModule exposing (value)

import Elm.JsArray

value = Elm.JsArray.empty
ELM
if elm make src/HiddenModule.elm --output=/dev/null --report=json > error.json 2>&1; then
    echo "Unexpected success importing Elm.JsArray"
    exit 1
fi
cat error.json
grep -q '"title":"MODULE NOT FOUND"' error.json
grep -q 'trying to import a `Elm.JsArray` module' error.json

cat > src/HiddenValue.elm <<'ELM'
module HiddenValue exposing (value)

import Tracker

value = Tracker.ticketBrief { revision = 5, openCriteria = 1 }
ELM
if elm make src/HiddenValue.elm --output=/dev/null --report=json > error.json 2>&1; then
    echo "Unexpected success calling Tracker.ticketBrief"
    exit 1
fi
cat error.json
grep -q '"title":"NAMING ERROR"' error.json
grep -q 'does not expose a `ticketBrief` variable' error.json

cat > src/Tracker.elm <<'ELM'
module Tracker exposing (readTicket)

readTicket : Int -> List { revision : Int, openCriteria : Int } -> Maybe { revision : Int, openCriteria : Int }
readTicket index history =
    if index < 0 then
        Nothing
    else
        List.drop index history |> List.head |> Maybe.map makeBrief

makeBrief ticket =
    { revision = ticket.revision, openCriteria = ticket.openCriteria }
ELM
mv elm-stuff elm-stuff-v1
elm make src/Caller.elm --output=caller.js
node verify.cjs
```

## Limits

The package import boundary is a real dependency, `elm/core`. The Tracker value boundary is our application's
own module, with no separate Tracker package. This checks both compiler errors and runs the unchanged caller
against both fresh builds. The reader uses mock facts and has no Ledger or access check. Elm demonstrates two existing
ways to choose which names are available to a caller. The trial leaves fabsh's pack layout and syntax open.
