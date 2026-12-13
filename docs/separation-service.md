# Connecting a stem separation service

Pulse Beat splits songs into vocals, drums, bass and other without any setup. That built-in method has no
trained model, so some sound leaks between stems.

For cleaner stems, or for guitar, piano, strings and backing vocals, you can run a separation model as a
small web service and enter its address in **Convert → Stem separation → Connect a service**. No such
service is included with Pulse Beat. Any model works as long as the service answers these two requests.

## `GET /capabilities`

```json
{ "name": "My separator", "stems": ["vocals", "drums", "bass", "other", "guitar", "piano"] }
```

Known stem names: `vocals`, `drums`, `bass`, `other`, `guitar`, `piano`, `strings`, `backing_vocals`.
Pulse Beat offers only the stems listed here.

## `POST /separate?stems=vocals,drums`

The body is one stereo WAV file (`audio/wav`, 24-bit). Answer with `multipart/form-data` holding one audio
file per requested stem, with the stem name as the field name. Each file should be as long as the input.
Any format the browser can decode is accepted; WAV is safest. Use an HTTP error status when it fails.

## Allow the page to call it

The service must send these headers, also in answer to `OPTIONS` requests:

```
Access-Control-Allow-Origin: http://localhost:3000
Access-Control-Allow-Headers: Content-Type
```

## Privacy

With an address on your own computer, the audio stays there. With any other address, the selected clip is
uploaded to that server. Pulse Beat says so before you start, and sends nothing until you press the button.
