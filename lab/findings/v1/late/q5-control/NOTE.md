# q5-control

Prediction: a plain buffer that holds a preview's requests and drops them on reject will leave the real recorder at 0.
It needs no special mechanism, only that the preview never gets the real sender.
