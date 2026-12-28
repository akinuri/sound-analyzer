/*
 * Canvas drawing for the waveform and the spectrum.
 */

import { parabolicExtremum } from "./pitch.js";

const FONT = "12px system-ui, sans-serif";
const PADDING = { top: 24, right: 16, bottom: 28, left: 56 };

const WAVEFORM_MS = 30;
const AMPLITUDE_STEPS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1];

const SPECTRUM_MIN_HZ = 20;
const SPECTRUM_MAX_HZ = 20000;
const SPECTRUM_MIN_DB = -120;
const SPECTRUM_MAX_DB = 0;
// Below this width in pixels, only every tenfold step gets a label, so they don't run together.
const NARROW_PLOT = 300;
const FREQUENCY_TICKS = [
    [20, "20"], [50, "50"], [100, "100"], [200, "200"], [500, "500"],
    [1000, "1k"], [2000, "2k"], [5000, "5k"], [10000, "10k"], [20000, "20k"],
];

const MAX_PEAKS = 8;
const PEAK_RANGE_DB = 50;
const PEAK_PROMINENCE_DB = 12;

/** Shared canvas handling: sizing, theme colours, axes. */
class Plot {
    /** @param {HTMLCanvasElement} canvas */
    constructor(canvas) {
        this.canvas = canvas;
        this.ctx = canvas.getContext("2d");
        const redraw = () => {
            this.#resize();
            this.redraw();
        };
        new ResizeObserver(redraw).observe(canvas);
        window.addEventListener("themechange", redraw);
        this.#resize();
    }

    #resize() {
        const ratio = window.devicePixelRatio || 1;
        const { clientWidth, clientHeight } = this.canvas;
        this.canvas.width = Math.round(clientWidth * ratio);
        this.canvas.height = Math.round(clientHeight * ratio);
        this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        this.left = PADDING.left;
        this.top = PADDING.top;
        this.right = clientWidth - PADDING.right;
        this.bottom = clientHeight - PADDING.bottom;
        this.width = this.right - this.left;
        this.height = this.bottom - this.top;

        const style = getComputedStyle(this.canvas);
        const color = (name) => style.getPropertyValue(name).trim();
        this.colors = {
            surface: color("--surface"),
            text: color("--text"),
            muted: color("--muted"),
            grid: color("--grid"),
            signal: color("--signal"),
            fundamental: color("--fundamental"),
        };
    }

    /** Overridden by each plot. */
    redraw() {}

    clear() {
        this.ctx.clearRect(0, 0, this.canvas.clientWidth, this.canvas.clientHeight);
        this.ctx.font = FONT;
        this.ctx.lineJoin = "round";
        this.ctx.lineWidth = 1;
    }

    gridX(x, label) {
        this.line(x, this.top, x, this.bottom, this.colors.grid);
        this.label(label, x, this.bottom + 16, "center");
    }

    gridY(y, label) {
        this.line(this.left, y, this.right, y, this.colors.grid);
        this.label(label, this.left - 8, y + 4, "right");
    }

    line(x1, y1, x2, y2, color) {
        this.ctx.strokeStyle = color;
        this.ctx.beginPath();
        this.ctx.moveTo(x1, y1);
        this.ctx.lineTo(x2, y2);
        this.ctx.stroke();
    }

    label(text, x, y, align, color = this.colors.muted) {
        this.ctx.fillStyle = color;
        this.ctx.textAlign = align;
        this.ctx.fillText(text, x, y);
    }
}

export class WaveformPlot extends Plot {
    #samples = null;
    #sampleRate = 0;
    #scale = AMPLITUDE_STEPS[0];
    #quietSince = 0;

    /**
     * @param {Float32Array | null} samples null draws the empty axes
     * @param {number} [sampleRate]
     */
    draw(samples, sampleRate = 0) {
        this.#samples = samples;
        this.#sampleRate = sampleRate;
        this.redraw();
    }

    redraw() {
        const { ctx } = this;
        const samples = this.#samples;
        const count = Math.ceil(this.#sampleRate * WAVEFORM_MS / 1000);
        const start = samples ? findTrigger(samples, count) : 0;
        if (samples) {
            this.#updateScale(samples.subarray(start, start + count));
        }

        const middle = this.top + this.height / 2;
        const scale = this.#scale;
        this.clear();
        this.gridY(this.top, `+${scale}`);
        this.gridY(middle, "0");
        this.gridY(this.bottom, `−${scale}`);
        for (let ms = 0; ms <= WAVEFORM_MS; ms += 5) {
            this.gridX(this.left + this.width * ms / WAVEFORM_MS, ms === WAVEFORM_MS ? `${ms} ms` : `${ms}`);
        }
        if (!samples) {
            return;
        }

        ctx.save();
        ctx.beginPath();
        ctx.rect(this.left, this.top, this.width, this.height);
        ctx.clip();
        ctx.strokeStyle = this.colors.signal;
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let i = 0; i < count; i++) {
            const x = this.left + this.width * i / (count - 1);
            ctx.lineTo(x, middle - samples[start + i] / scale * this.height / 2);
        }
        ctx.stroke();
        ctx.restore();
    }

    /** Zooms out at once so nothing is cut off, and back in only after a second of lower level. */
    #updateScale(samples) {
        let peak = 0;
        for (const sample of samples) {
            peak = Math.max(peak, Math.abs(sample));
        }
        const wanted = AMPLITUDE_STEPS.find((step) => step >= peak) ?? 1;
        const now = performance.now();
        if (wanted >= this.#scale) {
            this.#scale = wanted;
            this.#quietSince = now;
        } else if (now - this.#quietSince > 1000) {
            this.#scale = wanted;
        }
    }
}

/**
 * Like an oscilloscope trigger: start each frame at a similar point of the wave so it stands still.
 * Uses the upward zero crossing just before the highest point, in the newest part of the buffer.
 * @param {Float32Array} samples
 * @param {number} count samples that will be drawn
 */
function findTrigger(samples, count) {
    const latest = samples.length - count;
    // Search a bit over one period of the lowest note (37 ms).
    const earliest = Math.max(1, latest - Math.ceil(count * 1.3));
    let i = earliest;
    for (let j = earliest; j < latest; j++) {
        if (samples[j] > samples[i]) {
            i = j;
        }
    }
    while (i > 1 && samples[i - 1] > 0) {
        i--;
    }
    return i;
}

export class SpectrumPlot extends Plot {
    #spectrum = null;
    #binHz = 0;
    #fundamental = null;
    #showPeaks = false;
    #noise = null;

    /**
     * @param {Float32Array | null} spectrum null draws the empty axes
     * @param {object} [options]
     * @param {number} [options.binHz]
     * @param {number | null} [options.fundamental]
     * @param {boolean} [options.showPeaks]
     * @param {{ spectrum: number[], ceiling: Float32Array } | null} [options.noise]
     */
    draw(spectrum, { binHz = 0, fundamental = null, showPeaks = false, noise = null } = {}) {
        this.#spectrum = spectrum;
        this.#binHz = binHz;
        this.#fundamental = fundamental;
        this.#showPeaks = showPeaks;
        this.#noise = noise;
        this.redraw();
    }

    /** Logarithmic, so every octave is equally wide. */
    #x(hz) {
        const position = Math.log(hz / SPECTRUM_MIN_HZ) / Math.log(SPECTRUM_MAX_HZ / SPECTRUM_MIN_HZ);
        return this.left + this.width * position;
    }

    #y(db) {
        const clamped = Math.min(Math.max(db, SPECTRUM_MIN_DB), SPECTRUM_MAX_DB);
        return this.top + this.height * (SPECTRUM_MAX_DB - clamped) / (SPECTRUM_MAX_DB - SPECTRUM_MIN_DB);
    }

    redraw() {
        this.clear();
        for (let db = SPECTRUM_MIN_DB; db <= SPECTRUM_MAX_DB; db += 20) {
            this.gridY(this.#y(db), db === 0 ? "0 dB" : `−${-db}`);
        }
        for (const [hz, label] of FREQUENCY_TICKS) {
            const isLabelled = this.width >= NARROW_PLOT || Number.isInteger(Math.log10(hz));
            this.gridX(this.#x(hz), isLabelled ? label : "");
        }
        if (!this.#spectrum) {
            return;
        }
        this.#drawFundamental();
        if (this.#noise) {
            this.#drawCurve(this.#noise.spectrum, this.colors.muted, 1);
        }
        this.#drawCurve(this.#spectrum, this.colors.signal, 2);
        if (this.#showPeaks) {
            this.#drawPeaks();
        }
    }

    /** The measured fundamental, which may sit on a small peak or on none at all (see pitch.js). */
    #drawFundamental() {
        if (this.#fundamental === null) {
            return;
        }
        const x = this.#x(this.#fundamental);
        this.ctx.lineWidth = 2;
        this.line(x, this.top, x, this.bottom, this.colors.fundamental);
        this.ctx.lineWidth = 1;
        this.label("fundamental", x, this.top - 8, x < this.left + 40 ? "left" : "center", this.colors.text);
    }

    /** @param {ArrayLike<number>} spectrum @param {string} color @param {number} width */
    #drawCurve(spectrum, color, width) {
        const { ctx } = this;
        const lastBin = Math.min(spectrum.length - 1, Math.floor(SPECTRUM_MAX_HZ / this.#binHz));
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.beginPath();
        // High up, many bins share one pixel: keep the loudest so no peak is lost.
        let column = null;
        let loudest = -Infinity;
        for (let bin = Math.ceil(SPECTRUM_MIN_HZ / this.#binHz); bin <= lastBin; bin++) {
            const x = this.#x(bin * this.#binHz);
            if (column !== null && x - column >= 1) {
                ctx.lineTo(column, this.#y(loudest));
                column = null;
            }
            if (column === null) {
                column = x;
                loudest = -Infinity;
            }
            loudest = Math.max(loudest, spectrum[bin]);
        }
        ctx.lineTo(column, this.#y(loudest));
        ctx.stroke();
    }

    #drawPeaks() {
        const { ctx } = this;
        /** @type {{ left: number, right: number, y: number }[]} */
        const placed = [];
        for (const peak of findPeaks(this.#spectrum, this.#binHz, this.#noise?.ceiling)) {
            const x = this.#x(peak.hz);
            const y = this.#y(peak.db);
            ctx.fillStyle = this.colors.signal;
            ctx.strokeStyle = this.colors.surface;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(x, y, 5, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            // Strongest first; a label that would overlap an earlier one is left out.
            const text = `${peak.hz.toFixed(peak.hz < 1000 ? 1 : 0)} Hz`;
            const half = ctx.measureText(text).width / 2 + 4;
            const labelX = Math.min(Math.max(x, this.left + half), this.right - half);
            const labelY = Math.max(y - 12, this.top + 12);
            const box = { left: labelX - half, right: labelX + half, y: labelY };
            if (placed.some((b) => box.left < b.right && box.right > b.left && Math.abs(box.y - b.y) < 16)) {
                continue;
            }
            placed.push(box);
            ctx.lineWidth = 4;
            ctx.textAlign = "center";
            ctx.strokeText(text, labelX, labelY);
            this.label(text, labelX, labelY, "center", this.colors.text);
        }
    }
}

/**
 * Spectral peaks, strongest first. These are the partials of the sound: none of them is assumed to
 * be the fundamental.
 * @param {Float32Array} spectrum dB per bin
 * @param {number} binHz
 * @param {Float32Array} [ceiling] room noise per bin; peaks must rise above it
 * @returns {{ hz: number, db: number }[]}
 */
function findPeaks(spectrum, binHz, ceiling) {
    const first = Math.ceil(SPECTRUM_MIN_HZ / binHz);
    const last = Math.min(spectrum.length - 2, Math.floor(SPECTRUM_MAX_HZ / binHz));
    const peaks = [];
    for (let bin = first; bin <= last; bin++) {
        const db = spectrum[bin];
        if (db <= spectrum[bin - 1] || db < spectrum[bin + 1] || (ceiling && db <= ceiling[bin])) {
            continue;
        }
        // Must be the highest point nearby and stand clear of a valley on both sides.
        const reach = Math.max(5, Math.round(bin * 0.02));
        let lowestLeft = db;
        let lowestRight = db;
        let highest = db;
        for (let i = 1; i <= reach; i++) {
            const left = spectrum[Math.max(bin - i, 0)];
            const right = spectrum[Math.min(bin + i, spectrum.length - 1)];
            lowestLeft = Math.min(lowestLeft, left);
            lowestRight = Math.min(lowestRight, right);
            highest = Math.max(highest, left, right);
        }
        if (highest > db || db - Math.max(lowestLeft, lowestRight) < PEAK_PROMINENCE_DB) {
            continue;
        }
        // Interpolating between bins locates a peak far more finely than the bin spacing.
        const top = parabolicExtremum(spectrum, bin);
        peaks.push({ hz: top.x * binHz, db: top.y });
    }
    peaks.sort((a, b) => b.db - a.db);
    return peaks.filter((peak) => peak.db > peaks[0].db - PEAK_RANGE_DB).slice(0, MAX_PEAKS);
}
