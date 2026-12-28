/*
 * Connects the microphone, the measurements and the page.
 */

import { MicrophoneInput, rms } from "./audio.js";
import { NoteHistory, signed } from "./history.js";
import { Keyboard } from "./keyboard.js";
import { MEASURE_DURATION_MS, RoomNoise } from "./noise.js";
import { detectPitch, highPass, nearestNote, PitchSmoother, pitchWindowSize } from "./pitch.js";
import { SpectrumPlot, WaveformPlot } from "./visualizer.js";

// Silence threshold until the room noise is measured. In dBFS: 0 is the loudest the input can represent.
const DEFAULT_SILENCE_DB = -65;

const EMPTY = "–";

const $ = (id) => document.getElementById(id);

const input = new MicrophoneInput();
const smoother = new PitchSmoother();
const waveform = new WaveformPlot($("waveform"));
const spectrum = new SpectrumPlot($("spectrum"));
const history = new NoteHistory($("history"), $("clear-history"));
const noise = new RoomNoise();
const keyboard = new Keyboard($("keyboard"));

let running = false;
let info = null;
/** Whether a room noise reference for this microphone is in use. */
let useNoise = false;
/** With a reference, pitch detection ignores everything below this. In Hz; 0 = ignore nothing. */
let cutoff = 0;
/** @type {Worker | null} */
let ticker = null;
let isSilent = true;
/** @type {number | null} */
let fundamental = null;

/** @param {string} text @param {"" | "active" | "error"} [kind] */
function setStatus(text, kind = "") {
    if ($("status").textContent !== text) {
        $("status").textContent = text;
    }
    $("status").className = kind;
}

/** Sets a reading, or fades it when there is nothing to show. */
function setReading(id, value, detail) {
    $(id).textContent = value ?? EMPTY;
    $(`${id}-detail`).textContent = detail ?? EMPTY;
    $(id).closest(".reading").classList.toggle("empty", value === null);
}

function showPitch() {
    if (fundamental === null) {
        setReading("frequency", null, null);
        setReading("note", null, null);
        setReading("deviation", null, null);
        keyboard.show(null);
        return;
    }
    const note = nearestNote(fundamental);
    keyboard.show(note.midi);
    setReading("frequency", `${fundamental.toFixed(2)} Hz`, `Period ${(1000 / fundamental).toFixed(3)} ms`);
    setReading("note", note.name, `${note.frequency.toFixed(2)} Hz`);
    setReading("deviation", `${signed(note.cents, 1)} cents`, `${signed(fundamental - note.frequency, 2)} Hz`);
}

/** Runs on the ticker, slower than the plots: faster is unreadable, and pitch detection is heavy. */
function measure() {
    if (!running) {
        return;
    }
    const samples = input.readSamples();
    const bins = input.readSpectrum();
    // Only the newest samples, so readings react quickly.
    const recent = samples.subarray(-pitchWindowSize(info.sampleRate));
    const level = rms(recent);
    const db = 20 * Math.log10(level);

    if (noise.isMeasuring && noise.record(bins, db, info)) {
        showNoise();
    }

    let cleaned = recent;
    let cleanedDb = db;
    if (useNoise) {
        const lowest = noise.lowestSound(bins, info.binHz);
        isSilent = lowest === null;
        // In silence the last cutoff stays, so levels before and after a strike are comparable.
        if (lowest !== null) {
            cutoff = lowest * 0.8;
        }
        if (cutoff > 0) {
            // Filter the whole buffer: the first part only gives the filter time to settle.
            cleaned = highPass(samples, info.sampleRate, cutoff).subarray(-recent.length);
            cleanedDb = 20 * Math.log10(rms(cleaned));
        }
    } else {
        isSilent = db < DEFAULT_SILENCE_DB;
    }

    if (isSilent || noise.isMeasuring) {
        smoother.reset();
        fundamental = null;
    } else {
        let pitch = detectPitch(cleaned, info.sampleRate);
        if (pitch !== null && useNoise) {
            pitch = noise.checkPitch(pitch, bins, info.binHz);
        }
        fundamental = smoother.push(pitch);
    }

    history.add(fundamental, db, cleanedDb);
    showPitch();
    setReading("level", level > 0 ? `${signed(db, 1)} dBFS` : "−∞ dBFS", `Amplitude ${level.toFixed(4)}`);
    if (noise.isMeasuring) {
        setStatus("Measuring room noise. Stay quiet…");
    } else if (isSilent) {
        setStatus("Listening. No sound detected.");
    } else if (fundamental === null) {
        setStatus("Sound detected, but no clear pitch.");
    } else {
        setStatus("Pitch detected.", "active");
    }
}

function draw() {
    if (!running) {
        return;
    }
    waveform.draw(input.readSamples(), info.sampleRate);
    spectrum.draw(input.readSpectrum(), {
        binHz: info.binHz,
        fundamental,
        showPeaks: !isSilent && !noise.isMeasuring,
        noise: useNoise ? noise.plotData : null,
    });
    requestAnimationFrame(draw);
}

function showInfo() {
    $("microphone").textContent = info?.microphone || EMPTY;
    $("sample-rate").textContent = info ? `${info.sampleRate} Hz` : EMPTY;
    $("fft").textContent = info
        ? `${info.binHz.toFixed(2)} Hz per bin (${info.fftSize} samples, ${Math.round(1000 / info.binHz)} ms)`
        : EMPTY;
    $("processing").textContent = info ? info.activeProcessing.join(", ") || "off" : EMPTY;
}

/** Brings everything about the noise reference up to date. */
function showNoise() {
    useNoise = info !== null && noise.matches(info);
    cutoff = 0;
    let text = "not measured";
    if (noise.exists) {
        text = info === null || useNoise ? `${signed(noise.db, 1)} dBFS` : "measured with another microphone";
    }
    $("noise").textContent = text;
    $("clear-noise").disabled = !noise.exists;
    $("measure-noise").disabled = !running || noise.isMeasuring;
    $("measure-noise").classList.toggle("measuring", noise.isMeasuring);
    $("noise-key").classList.toggle("empty", !useNoise);
}

/** @param {unknown} error */
function describeError(error) {
    switch (error?.name) {
        case "NotAllowedError":
        case "SecurityError":
            return "Microphone access is blocked. Allow it in the browser's site settings, then start again.";
        case "NotFoundError":
            return "No microphone found.";
        case "NotReadableError":
            return "The microphone can't be opened. Another program may be using it.";
        default:
            return `Couldn't start the microphone: ${error?.message ?? error}`;
    }
}

function showRecording() {
    $("record").disabled = !running;
    $("record").classList.toggle("recording", input.isRecording);
    $("record-label").textContent = input.isRecording ? "Save recording" : "Record";
}

function saveRecording() {
    const url = URL.createObjectURL(input.stopRecording());
    const link = document.createElement("a");
    const now = new Date();
    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
    link.href = url;
    link.download = `recording-${local.toISOString().slice(0, 19).replace(/[T:]/g, "-")}.wav`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function start() {
    $("toggle").disabled = true;
    setStatus("Waiting for the microphone…");
    try {
        await input.start(() => {
            stop();
            setStatus("The microphone was disconnected.", "error");
        });
        info = input.info;
        running = true;
        showInfo();
        showNoise();
        showRecording();
        $("toggle-label").textContent = "Stop microphone";
        $("toggle").classList.remove("primary");
        ticker = new Worker(new URL("./ticker.js", import.meta.url));
        ticker.addEventListener("message", measure);
        requestAnimationFrame(draw);
    } catch (error) {
        console.error(error);
        setStatus(describeError(error), "error");
    }
    $("toggle").disabled = false;
}

function stop() {
    if (input.isRecording) {
        saveRecording();
    }
    running = false;
    ticker?.terminate();
    ticker = null;
    input.stop();
    info = null;
    fundamental = null;
    smoother.reset();
    history.endNote();
    noise.cancelMeasuring();
    showInfo();
    showNoise();
    showRecording();
    showPitch();
    setReading("level", null, null);
    waveform.draw(null);
    spectrum.draw(null);
    $("toggle-label").textContent = "Start microphone";
    $("toggle").classList.add("primary");
    setStatus("Microphone is off.");
}

$("record").addEventListener("click", async () => {
    if (input.isRecording) {
        saveRecording();
    } else {
        $("record").disabled = true;
        try {
            await input.startRecording();
        } catch (error) {
            console.error(error);
        }
    }
    showRecording();
});

$("measure-noise").style.setProperty("--duration", `${MEASURE_DURATION_MS}ms`);
$("measure-noise").addEventListener("click", () => {
    noise.startMeasuring();
    showNoise();
});

$("clear-noise").addEventListener("click", () => {
    if (confirm("Clear the room noise measurement?")) {
        noise.clear();
        showNoise();
    }
});

showNoise();

if (MicrophoneInput.isSupported()) {
    $("toggle").addEventListener("click", () => (running ? stop() : start()));
} else {
    $("toggle").disabled = true;
    setStatus(
        window.isSecureContext
            ? "This browser doesn't support microphone analysis."
            : "Browsers only allow the microphone on https:// or localhost.",
        "error",
    );
}
