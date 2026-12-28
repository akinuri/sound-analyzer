/*
 * Fundamental-frequency estimation.
 *
 * Why not just take the strongest FFT peak?
 * A keyboard note is not one frequency. It is a stack of partials at roughly f, 2f, 3f, 4f...
 * The spectrum shows how strong each partial is. The fundamental is the rate at which the whole
 * waveform repeats. They are different questions: on low notes the 2nd or 3rd partial is often the
 * strongest, and small microphones may barely pick up f at all. The waveform still repeats f times
 * per second either way, so we measure the repetition instead.
 *
 * Method: YIN (de Cheveigné & Kawahara, 2002). Slide a copy of the signal against itself and find
 * the shortest shift ("lag") at which the two nearly match. That lag is the period.
 */

// Piano range is 27.5 Hz (A0) to 4186 Hz (C8), plus a little slack.
const MIN_HZ = 26;
const MAX_HZ = 4500;

// Mismatch at the best lag: 0 = repeats perfectly, 1 = no repetition. Above this, report no pitch.
const MAX_MISMATCH = 0.2;

// How much worse than the best lag a shorter lag may be and still win (see step 3).
const TOLERANCE = 0.05;

// Below this many samples, dips need the finer interpolation. C8 has a period of only ~11 samples.
const SHORT_LAG = 64;

export const NOTE_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];

/** Longest lag to test, in samples. @param {number} sampleRate */
function maxLag(sampleRate) {
    return Math.ceil(sampleRate / MIN_HZ);
}

/**
 * Samples detectPitch() needs: the longest lag plus a comparison window that is just as long, so
 * even the lowest note is compared over at least one full period (about 77 ms in total).
 * @param {number} sampleRate
 */
export function pitchWindowSize(sampleRate) {
    return maxLag(sampleRate) * 2 + 2;
}

/**
 * Removes what lies below a frequency (24 dB per octave), so rumble can't hide a note's repetition.
 * Used for measuring only; the plots show the original sound.
 * @param {Float32Array} samples
 * @param {number} sampleRate
 * @param {number} cutoff in Hz
 * @returns {Float32Array}
 */
export function highPass(samples, sampleRate, cutoff) {
    const output = Float32Array.from(samples);
    const angle = 2 * Math.PI * cutoff / sampleRate;
    const cos = Math.cos(angle);
    // Two second-order sections with these Q values make a fourth-order Butterworth filter.
    for (const q of [0.5412, 1.3066]) {
        const alpha = Math.sin(angle) / (2 * q);
        const a0 = 1 + alpha;
        const b0 = (1 + cos) / 2 / a0;
        const a1 = -2 * cos / a0;
        const a2 = (1 - alpha) / a0;
        let x1 = output[0];
        let x2 = x1;
        let y1 = 0;
        let y2 = 0;
        for (let i = 0; i < output.length; i++) {
            const x = output[i];
            const y = b0 * (x - 2 * x1 + x2) - a1 * y1 - a2 * y2;
            x2 = x1;
            x1 = x;
            y2 = y1;
            y1 = y;
            output[i] = y;
        }
    }
    return output;
}

/**
 * Fits a parabola through three neighbouring points to find the turning point between samples.
 * @param {ArrayLike<number>} data
 * @param {number} i index of the lowest (or highest) sample
 * @returns {{ x: number, y: number }}
 */
export function parabolicExtremum(data, i) {
    const a = data[i - 1];
    const b = data[i];
    const c = data[i + 1];
    const curve = a - 2 * b + c;
    if (!curve) {
        return { x: i, y: b };
    }
    const shift = (a - c) / (2 * curve);
    return { x: i + shift, y: b - (a - c) * shift / 4 };
}

/**
 * Finds a dip between samples when the period is only a few samples long. A parabola is too crude
 * there, so rebuild the curve from its samples (windowed-sinc interpolation) and scan it finely.
 * @param {Float32Array} difference
 * @param {number} lag index of the lowest sample
 * @returns {{ x: number, y: number }}
 */
function fineDip(difference, lag) {
    const reach = 8;
    let dip = { x: lag, y: difference[lag] };
    for (let step = -20; step <= 20; step++) {
        const x = lag + step / 20;
        let y = 0;
        for (let i = lag - reach; i <= lag + reach; i++) {
            const distance = x - i;
            const angle = Math.PI * distance;
            const sinc = distance === 0 ? 1 : Math.sin(angle) / angle;
            const taper = Math.cos(angle / (2 * (reach + 1))) ** 2;
            // The curve is mirrored around lag 0.
            y += difference[Math.abs(i)] * sinc * taper;
        }
        if (y < dip.y) {
            dip = { x, y };
        }
    }
    return dip;
}

/**
 * @param {Float32Array} samples at least pitchWindowSize(sampleRate) long
 * @param {number} sampleRate
 * @returns {number | null} fundamental in Hz, or null when nothing repeats clearly enough
 */
export function detectPitch(samples, sampleRate) {
    const longest = maxLag(sampleRate);
    const shortest = Math.floor(sampleRate / MAX_HZ);
    const size = longest + 1;

    // 1. Difference function: how badly the signal mismatches itself at each lag.
    // 2. Divide by the running mean, so lags near zero (where everything trivially matches) don't
    //    win and the result doesn't depend on loudness. A constant offset cancels in the difference.
    const difference = new Float32Array(longest + 2);
    const mismatch = new Float32Array(longest + 2);
    mismatch[0] = 1;
    let runningSum = 0;
    for (let lag = 1; lag <= longest + 1; lag++) {
        let sum = 0;
        for (let i = 0; i < size; i++) {
            const diff = samples[i] - samples[i + lag];
            sum += diff * diff;
        }
        difference[lag] = sum;
        runningSum += sum;
        mismatch[lag] = runningSum > 0 ? sum * lag / runningSum : 1;
    }

    // 3. A signal with period T also matches at 2T, 3T..., so the lowest dip may be a multiple of
    //    the real period. Take the shortest lag that is almost as good as the best one. Comparing
    //    with the best dip, rather than a fixed limit, also rejects the partial match at T/2 that
    //    appears when even partials dominate (reading an octave too high).
    //    Dips are interpolated first, since the true lowest point falls between samples.
    const dips = [];
    let best = Infinity;
    for (let lag = Math.max(shortest, 2); lag <= longest; lag++) {
        if (mismatch[lag] < mismatch[lag - 1] && mismatch[lag] <= mismatch[lag + 1]) {
            let dip = parabolicExtremum(mismatch, lag);
            if (lag < SHORT_LAG && difference[lag] > 0) {
                const fine = fineDip(difference, lag);
                dip = { x: fine.x, y: fine.y * mismatch[lag] / difference[lag] };
            }
            dips.push(dip);
            best = Math.min(best, dip.y);
        }
    }
    if (best > MAX_MISMATCH) {
        return null;
    }
    let period = dips.find((dip) => dip.y <= best + TOLERANCE).x;

    // 4. Refine. A 0.05-sample error on an 11-sample period is 8 cents, but the same error on a dip
    //    several periods along is shared between them. Step out by doubling, following the dip.
    let periods = 1;
    while (period * periods * 2 < longest - 2) {
        periods *= 2;
        let lag = Math.round(period * periods);
        while (lag > 2 && mismatch[lag - 1] < mismatch[lag]) {
            lag--;
        }
        while (lag < longest && mismatch[lag + 1] < mismatch[lag]) {
            lag++;
        }
        const refined = parabolicExtremum(mismatch, lag).x / periods;
        if (Math.abs(refined / period - 1) > 0.02) {
            break;
        }
        period = refined;
    }

    const frequency = sampleRate / period;
    return frequency >= MIN_HZ && frequency <= MAX_HZ ? frequency : null;
}

/**
 * Steadies the reading. The median of the last few estimates ignores a single wrong one (typically
 * an octave jump during the attack) without gliding between notes the way an average would.
 */
export class PitchSmoother {
    static SIZE = 5;
    static MIN_READINGS = 3;
    static MAX_MISSES = 3;

    /** @type {number[]} */
    #recent = [];
    #misses = 0;

    reset() {
        this.#recent = [];
        this.#misses = 0;
    }

    /**
     * @param {number | null} frequency
     * @returns {number | null}
     */
    push(frequency) {
        if (frequency === null) {
            // Ride out brief dropouts, then go idle.
            this.#misses++;
            if (this.#misses >= PitchSmoother.MAX_MISSES) {
                this.reset();
            }
        } else {
            this.#misses = 0;
            this.#recent.push(frequency);
            if (this.#recent.length > PitchSmoother.SIZE) {
                this.#recent.shift();
            }
        }
        if (this.#recent.length < PitchSmoother.MIN_READINGS) {
            return null;
        }
        const sorted = [...this.#recent].sort((a, b) => a - b);
        return sorted[Math.floor(sorted.length / 2)];
    }
}

/**
 * Nearest equal-tempered note, with A4 = 440 Hz.
 * @param {number} frequency
 * @returns {{ midi: number, name: string, frequency: number, cents: number }} midi: note number, 60 = C4
 */
export function nearestNote(frequency) {
    const exact = 69 + 12 * Math.log2(frequency / 440);
    const midi = Math.round(exact);
    return {
        midi,
        name: NOTE_NAMES[midi % 12] + (Math.floor(midi / 12) - 1),
        frequency: 440 * 2 ** ((midi - 69) / 12),
        cents: (exact - midi) * 100,
    };
}
