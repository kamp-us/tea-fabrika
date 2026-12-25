# q2-control

Prediction: a plain record with a version tag and a default filled in on read, never written back, opens fine in
the first version. I expect the test to pass with no special mechanism, because a read that writes nothing changes nothing.
