# q2-control

Prediction: a plain record with a version tag and a default filled in on read, never written back, opens fine in
the first version. I expect the test to pass with no special mechanism, because a read that writes nothing changes nothing.

## What ran

From `lab/`, after `npm install` and the four setup scripts:

```sh
npx vitest run findings/v1/late/q2-control
```

Saw: 1 file, 2 tests, both passed, 167 ms.

- `control.test.ts` holds a plain JSON file per folder. The first version knows `holds`. The new version adds a
  waiting `line` and fills its default (`[]`) in the reader, never on disk.
- Test 1: the first version claims a slot, the new version reads the empty line and the holder, the file is the same
  bytes as before, and the first version opens again and plays on. The prediction held.
- Test 2 marks the edge: once the new version writes the line, the first version refuses with `NotOpened`.

So the wanted behavior needs no special mechanism, only the rule "a read writes nothing, the default lives in the
reader". The input is the same shape as `study/back/back.test.ts` (room `oak`, hour 9), but made by hand here.

This cannot show whether candidate 2 or the rival keep that rule, since it imports neither, and it cannot show a
default that is kept in a saved state layout or version tag, where a mere open may write.
