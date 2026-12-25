# q9 control

Prediction: a plain undo log kept as data (old values in a JSON file) still undoes after the program is replaced by a new version.
No special mechanism is needed, as long as the new version reads the same log shape.
