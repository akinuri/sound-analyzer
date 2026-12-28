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

## Room noise

If a fan or hum gets in the way, press **Measure room noise** and stay quiet for about 3 seconds.
Steady noise is then ignored. Measure again after moving the microphone.

## Screenshot

A synthetic 110 Hz test tone. Its strongest peak is at 220 Hz, but the fundamental is still 110 Hz.

![Sound Analyzer showing a 110 Hz tone](screenshot.png)
