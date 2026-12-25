# q6-control

Prediction: a plain `from` field copied into the envelope by hand keeps the sender through one forward, with no
special mechanism. It will pass, but nothing stops the forwarder from leaving the field out or writing its own name.
