# q2-example

Prediction: the first version can open the record again, because a read of the new state default writes nothing to the store.
If the read does write the default back, the first version will fail to decode and the example shows the gap.
