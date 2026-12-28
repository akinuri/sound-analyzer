/*
 * Microphone capture. Hands out raw samples and FFT data; knows nothing about pitch or drawing.
 */

import { WavRecorder } from "./recorder.js";

/*
 * FFT size is a trade-off: bin spacing = sampleRate / FFT_SIZE. At 48 kHz, 16384 samples give
 * 2.9 Hz bins, enough to separate the partials of the lowest piano note (27.5 Hz apart). The cost
 * is time: each spectrum covers the last 341 ms, so it lags the waveform a little.
 */
const FFT_SIZE = 16384;

// Each spectrum is blended with the previous one, so peaks are steady enough to read.
const SPECTRUM_SMOOTHING = 0.6;

// Browser features meant for voice calls. They would distort what we measure.
const VOICE_PROCESSING = {
    echoCancellation: "echo cancellation",
    noiseSuppression: "noise suppression",
    autoGainControl: "auto gain",
};

export class MicrophoneInput {
    /** @type {MediaStream | null} */
    #stream = null;
    /** @type {AudioContext | null} */
    #context = null;
    /** @type {AnalyserNode | null} */
    #analyser = null;
    /** @type {MediaStreamAudioSourceNode | null} */
    #source = null;
    /** @type {WavRecorder | null} */
    #recorder = null;

    #samples = new Float32Array(FFT_SIZE);
    #spectrum = new Float32Array(FFT_SIZE / 2);

    static isSupported() {
        return Boolean(navigator.mediaDevices?.getUserMedia && window.AudioContext);
    }

    /** @param {() => void} onLost called if the microphone goes away, e.g. is unplugged */
    async start(onLost) {
        try {
            // Plain values are preferences, not demands: browsers ignore what they can't do.
            this.#stream = await navigator.mediaDevices.getUserMedia({
                audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
            });
            this.#context = new AudioContext();
            this.#analyser = new AnalyserNode(this.#context, {
                fftSize: FFT_SIZE,
                smoothingTimeConstant: SPECTRUM_SMOOTHING,
            });
            // Not connected to the speakers, which would cause feedback.
            this.#source = this.#context.createMediaStreamSource(this.#stream);
            this.#source.connect(this.#analyser);
            await this.#context.resume();
            this.#stream.getAudioTracks()[0].addEventListener("ended", onLost);
        } catch (error) {
            this.stop();
            throw error;
        }
    }

    stop() {
        this.#stream?.getTracks().forEach((track) => track.stop());
        this.#context?.close();
        this.#stream = null;
        this.#context = null;
        this.#analyser = null;
        this.#source = null;
        this.#recorder = null;
    }

    get isRecording() {
        return this.#recorder !== null;
    }

    async startRecording() {
        this.#recorder = await WavRecorder.start(this.#source);
    }

    /** @returns {Blob} WAV file */
    stopRecording() {
        const file = this.#recorder.stop();
        this.#recorder = null;
        return file;
    }

    get info() {
        const track = this.#stream.getAudioTracks()[0];
        const settings = track.getSettings();
        const sampleRate = this.#context.sampleRate;
        return {
            microphone: track.label,
            sampleRate,
            fftSize: FFT_SIZE,
            binHz: sampleRate / FFT_SIZE,
            // What the browser really applied, which may differ from what we asked for.
            activeProcessing: Object.keys(VOICE_PROCESSING)
                .filter((key) => settings[key])
                .map((key) => VOICE_PROCESSING[key]),
        };
    }

    /** The last FFT_SIZE samples, oldest first. The array is reused between calls. */
    readSamples() {
        this.#analyser.getFloatTimeDomainData(this.#samples);
        return this.#samples;
    }

    /** Magnitude in dB for each FFT bin. The array is reused between calls. */
    readSpectrum() {
        this.#analyser.getFloatFrequencyData(this.#spectrum);
        return this.#spectrum;
    }
}

/**
 * Root mean square: the signal's average strength, where 1 is digital full scale.
 * @param {Float32Array} samples
 */
export function rms(samples) {
    let mean = 0;
    for (const sample of samples) {
        mean += sample / samples.length;
    }
    let sum = 0;
    for (const sample of samples) {
        sum += (sample - mean) ** 2;
    }
    return Math.sqrt(sum / samples.length);
}
