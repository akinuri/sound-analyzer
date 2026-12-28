# Sound Analyzer

Play a note on a keyboard near your microphone and see its physical properties live: fundamental
frequency, level, waveform, spectrum and a history of played notes. One note at a time.
Audio never leaves the browser.

## Run

No build. It needs a local server, because browsers don't load JS modules from `file://`:

```
npx http-server -c-1
```

Open http://localhost:8080 and press **Start microphone**.

## Screenshot

A synthetic 55 Hz test tone. Its strongest peak is at 110 Hz, but the fundamental is still 55 Hz.

![Sound Analyzer showing a 55 Hz tone](screenshot.png)
