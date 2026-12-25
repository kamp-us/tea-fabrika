# q9 counter: Undo across an upgrade

Prediction: an Undo held from before an upgrade breaks when the new version changes the shape or the key of the
state the Undo points at. I expect the old Undo to fail or to write an old-shaped value into the new state.
