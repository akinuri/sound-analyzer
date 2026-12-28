/*
 * Connects the microphone, the measurements and the page.
 */

import { MicrophoneInput, rms } from "./audio.js";
import { detectPitch, nearestNote, PitchSmoother, pitchWindowSize } from "./pitch.js";
import { SpectrumPlot, WaveformPlot } from "./visualizer.js";

// Below this level it's room noise, not a note. In dBFS: 0 is the loudest the input can represent.
const SILENCE_DB = -65;

// Numbers update slower than the plots: faster is unreadable, and pitch detection is the heavy part.
const MEASURE_INTERVAL_MS = 50;

const EMPTY = "–";

const $ = (id) => document.getElementById(id);

const input = new MicrophoneInput();
const smoother = new PitchSmoother();
const waveform = new WaveformPlot($("waveform"));
const spectrum = new SpectrumPlot($("spectrum"));

let running = false;
let info = null;
let lastMeasured = 0;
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

/** @param {number} value @param {number} digits */
function signed(value, digits) {
    const text = Math.abs(value).toFixed(digits);
    if (Number(text) === 0) {
        return text;
    }
    return (value < 0 ? "−" : "+") + text;
}

function showPitch() {
    if (fundamental === null) {
        setReading("frequency", null, null);
        setReading("note", null, null);
        setReading("deviation", null, null);
        return;
    }
    const note = nearestNote(fundamental);
    setReading("frequency", `${fundamental.toFixed(2)} Hz`, `Period ${(1000 / fundamental).toFixed(3)} ms`);
    setReading("note", note.name, "A4 = 440 Hz");
    setReading("deviation", `${signed(note.cents, 1)} cents`, `From ${note.frequency.toFixed(2)} Hz`);
}

/** @param {Float32Array} samples */
function measure(samples) {
    // Only the newest samples, so readings react quickly.
    const recent = samples.subarray(-pitchWindowSize(info.sampleRate));
    const level = rms(recent);
    const db = 20 * Math.log10(level);
    isSilent = db < SILENCE_DB;

    if (isSilent) {
        smoother.reset();
        fundamental = null;
    } else {
        fundamental = smoother.push(detectPitch(recent, info.sampleRate));
    }

    showPitch();
    setReading("level", level > 0 ? `${signed(db, 1)} dBFS` : "−∞ dBFS", `Amplitude ${level.toFixed(4)}`);
    if (isSilent) {
        setStatus("Listening. No sound detected.");
    } else if (fundamental === null) {
        setStatus("Sound detected, but no clear pitch.");
    } else {
        setStatus("Pitch detected.", "active");
    }
}

/** @param {number} now */
function frame(now) {
    if (!running) {
        return;
    }
    const samples = input.readSamples();
    if (now - lastMeasured >= MEASURE_INTERVAL_MS) {
        lastMeasured = now;
        measure(samples);
    }
    waveform.draw(samples, info.sampleRate);
    spectrum.draw(input.readSpectrum(), { binHz: info.binHz, fundamental, showPeaks: !isSilent });
    requestAnimationFrame(frame);
}

function showInfo() {
    $("microphone").textContent = info?.microphone || EMPTY;
    $("sample-rate").textContent = info ? `${info.sampleRate} Hz` : EMPTY;
    $("fft").textContent = info
        ? `${info.binHz.toFixed(2)} Hz per bin (${info.fftSize} samples, ${Math.round(1000 / info.binHz)} ms)`
        : EMPTY;
    $("processing").textContent = info ? info.activeProcessing.join(", ") || "off" : EMPTY;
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
        $("toggle").textContent = "Stop microphone";
        $("toggle").classList.remove("primary");
        requestAnimationFrame(frame);
    } catch (error) {
        console.error(error);
        setStatus(describeError(error), "error");
    }
    $("toggle").disabled = false;
}

function stop() {
    running = false;
    input.stop();
    info = null;
    fundamental = null;
    smoother.reset();
    showInfo();
    showPitch();
    setReading("level", null, null);
    waveform.draw(null);
    spectrum.draw(null);
    $("toggle").textContent = "Start microphone";
    $("toggle").classList.add("primary");
    setStatus("Microphone is off.");
}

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
