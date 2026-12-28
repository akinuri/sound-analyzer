/*
 * Room noise reference: a short recording of the room without any notes, used to tell steady noise
 * (fans, hum, hiss) from real sound. It only decides what to ignore. The sound itself is never
 * altered, because subtracting noise would distort the measurements.
 */

const STORAGE_KEY = "sound-analyzer.noise";
const VERSION = 1;

// Let the sound of the button click leave the FFT window (341 ms) before listening.
const SETTLE_MS = 500;
const MEASURE_MS = 2000;

/** How long a measurement takes from click to result. */
export const MEASURE_DURATION_MS = SETTLE_MS + MEASURE_MS;

// Noise wavers around its average. Sound must exceed it by this much to count.
const MARGIN_DB = 10;

// A tone spreads over several neighbouring FFT bins. Fewer than this is a random spike.
const MIN_TONE_BINS = 3;

const LOWEST_DB = -160;
const LOWEST_HZ = 20;
const HARMONICS_TO_CHECK = 16;

/** @typedef {{ version: number, microphone: string, sampleRate: number, db: number, spectrum: number[] }} Reference */

export class RoomNoise {
    /** @type {Reference | null} */
    #reference = load();
    /** Per FFT bin, the level a sound must exceed. @type {Float32Array | null} */
    #ceiling = null;
    #recording = null;

    constructor() {
        this.#updateCeiling();
    }

    get isMeasuring() {
        return this.#recording !== null;
    }

    get exists() {
        return this.#reference !== null;
    }

    /** Average noise level. @returns {number | null} */
    get db() {
        return this.#reference?.db ?? null;
    }

    /** A reference only holds for the microphone and sample rate it was made with. */
    matches({ microphone, sampleRate }) {
        return this.exists
            && this.#reference.microphone === microphone
            && this.#reference.sampleRate === sampleRate;
    }

    /** What the spectrum plot needs. */
    get plotData() {
        return { spectrum: this.#reference.spectrum, ceiling: this.#ceiling };
    }

    startMeasuring() {
        this.#recording = { start: performance.now(), power: null, count: 0, levels: [] };
    }

    cancelMeasuring() {
        this.#recording = null;
    }

    /**
     * Call for every spectrum while measuring.
     * @param {Float32Array} spectrum dB per bin
     * @param {number} db level
     * @param {{ microphone: string, sampleRate: number }} info
     * @returns {boolean} true once finished
     */
    record(spectrum, db, info) {
        const recording = this.#recording;
        const elapsed = performance.now() - recording.start;
        if (elapsed < SETTLE_MS) {
            return false;
        }
        // Average the power, not the dB values, which would underestimate the noise.
        recording.power ??= new Float64Array(spectrum.length);
        for (let bin = 0; bin < spectrum.length; bin++) {
            recording.power[bin] += 10 ** (spectrum[bin] / 10);
        }
        recording.count++;
        recording.levels.push(db);
        if (elapsed < MEASURE_DURATION_MS) {
            return false;
        }

        // The median level ignores a brief bump during the recording.
        const levels = recording.levels.sort((a, b) => a - b);
        this.#reference = {
            version: VERSION,
            microphone: info.microphone,
            sampleRate: info.sampleRate,
            db: Math.max(levels[Math.floor(levels.length / 2)], LOWEST_DB),
            spectrum: Array.from(recording.power, (power) => (
                Math.round(Math.max(10 * Math.log10(power / recording.count), LOWEST_DB))
            )),
        };
        this.#recording = null;
        this.#updateCeiling();
        save(this.#reference);
        return true;
    }

    /**
     * The lowest frequency at which something rises above the noise, or null if nothing does.
     * Compared per frequency because the total level says little: fan rumble can outweigh a note
     * that is perfectly clear at its own frequency.
     * @param {Float32Array} spectrum
     * @param {number} binHz
     * @returns {number | null}
     */
    lowestSound(spectrum, binHz) {
        let run = 0;
        for (let bin = Math.ceil(LOWEST_HZ / binHz); bin < spectrum.length; bin++) {
            run = spectrum[bin] > this.#ceiling[bin] ? run + 1 : 0;
            if (run === MIN_TONE_BINS) {
                return (bin - run + 1) * binHz;
            }
        }
        return null;
    }

    /**
     * Checks a detected pitch against the noise, using the harmonics that rise above it.
     *
     * None do: the pitch is the noise itself, e.g. mains hum.
     * Only every nth does: noise and note together seem to repeat more slowly than the note alone.
     * A 262 Hz note over 50 Hz hum can read as 52 Hz, a fifth of the real pitch. The note is then
     * n times higher.
     * @param {number} frequency
     * @param {Float32Array} spectrum
     * @param {number} binHz
     * @returns {number | null} the pitch, corrected if needed, or null if it's only noise
     */
    checkPitch(frequency, spectrum, binHz) {
        let step = 0;
        for (let harmonic = 1; harmonic <= HARMONICS_TO_CHECK; harmonic++) {
            const bin = Math.round(frequency * harmonic / binHz);
            if (bin < spectrum.length && spectrum[bin] > this.#ceiling[bin]) {
                step = greatestCommonDivisor(harmonic, step);
            }
        }
        return step === 0 ? null : frequency * step;
    }

    clear() {
        this.#reference = null;
        this.#updateCeiling();
        try {
            localStorage.removeItem(STORAGE_KEY);
        } catch (error) {
            console.warn("Couldn't clear the saved room noise", error);
        }
    }

    /** Uses the loudest nearby bin, so a hum that drifts slightly in frequency stays covered. */
    #updateCeiling() {
        const spectrum = this.#reference?.spectrum;
        this.#ceiling = spectrum
            ? Float32Array.from(spectrum, (_, bin) => {
                const reach = Math.max(2, Math.round(bin * 0.01));
                return Math.max(...spectrum.slice(Math.max(bin - reach, 0), bin + reach + 1)) + MARGIN_DB;
            })
            : null;
    }
}

/** @param {number} a @param {number} b */
function greatestCommonDivisor(a, b) {
    return b === 0 ? a : greatestCommonDivisor(b, a % b);
}

/** @returns {Reference | null} */
function load() {
    try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
        return saved?.version === VERSION && Number.isFinite(saved.db) && Array.isArray(saved.spectrum) ? saved : null;
    } catch {
        return null;
    }
}

/** @param {Reference} reference */
function save(reference) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(reference));
    } catch (error) {
        // Still works until the page is closed.
        console.warn("Couldn't save the room noise", error);
    }
}
