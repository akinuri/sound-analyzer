/*
 * Turns the stream of readings into a list of played notes, and shows it.
 */

import { nearestNote } from "./pitch.js";

const MAX_ENTRIES = 200;

// A new note must hold for this many readings, so a passing glitch isn't logged.
const STABLE_READINGS = 2;

// Drifting this far from the logged note still counts as the same note. More than 50, so a pitch
// halfway between two keys doesn't flip back and forth.
const SAME_NOTE_CENTS = 65;

// The same key struck again: the level jumps this much within a few readings.
const STRIKE_DB = 6;
const STRIKE_READINGS = 3;

// After a jump, wait until the smoothed pitch reflects only the new sound. Otherwise striking a
// different key would first log the old note again.
const SETTLE_READINGS = 6;

// When a key is released, the fundamental can die out before its overtones, so the pitch seems to
// jump an octave up for a moment. An overtone of a fading note must hold this long to count.
const FADE_READINGS = 8;
const FADE_DB = 3;

/** @param {number} a @param {number} b */
function centsApart(a, b) {
    return Math.abs(1200 * Math.log2(a / b));
}

/** @param {number} value @param {number} digits */
export function signed(value, digits) {
    const text = Math.abs(value).toFixed(digits);
    if (Number(text) === 0) {
        return text;
    }
    return (value < 0 ? "−" : "+") + text;
}

export class NoteHistory {
    #body;
    #clearButton;
    /** The note being played, or the last one. */
    #current = null;
    #candidate = { frequency: 0, count: 0 };
    /** @type {number[]} */
    #levels = [];
    #readingsSinceStrike = Infinity;

    /** @param {HTMLTableSectionElement} body @param {HTMLButtonElement} clearButton */
    constructor(body, clearButton) {
        this.#body = body;
        this.#clearButton = clearButton;
        clearButton.addEventListener("click", () => {
            if (confirm("Clear the note history?")) {
                this.#clear();
            }
        });
    }

    /**
     * Call once per measurement.
     * @param {number | null} frequency smoothed fundamental
     * @param {number} db level
     * @param {number} strikeDb level without rumble, in which a new strike shows clearly
     */
    add(frequency, db, strikeDb) {
        this.#watchForStrike(strikeDb);
        if (frequency === null) {
            // Keep the current note: a fading one drops in and out before it's gone.
            this.#candidate.count = 0;
            return;
        }

        if (this.#current && centsApart(frequency, this.#current.frequency) < SAME_NOTE_CENTS) {
            this.#candidate.count = 0;
            this.#current.lastDb = strikeDb;
            if (this.#readingsSinceStrike === Infinity) {
                this.#update(frequency, db);
            } else if (this.#readingsSinceStrike >= SETTLE_READINGS) {
                this.#log(frequency, db);
            }
            return;
        }

        const steady = this.#candidate.count > 0
            && centsApart(frequency, this.#candidate.frequency) < SAME_NOTE_CENTS;
        this.#candidate = { frequency, count: steady ? this.#candidate.count + 1 : 1 };
        const needed = this.#isFadingOvertone(frequency, strikeDb) ? FADE_READINGS : STABLE_READINGS;
        if (this.#candidate.count >= needed) {
            this.#log(frequency, db);
        }
    }

    /** @param {number} frequency @param {number} strikeDb */
    #isFadingOvertone(frequency, strikeDb) {
        if (!this.#current || strikeDb > this.#current.lastDb - FADE_DB) {
            return false;
        }
        const multiple = Math.round(frequency / this.#current.frequency);
        return multiple >= 2 && centsApart(frequency, this.#current.frequency * multiple) < SAME_NOTE_CENTS;
    }

    /** Notes after this are new ones, even if the pitch is the same. */
    endNote() {
        this.#current = null;
        this.#candidate.count = 0;
        this.#levels = [];
        this.#readingsSinceStrike = Infinity;
    }

    /** @param {number} db */
    #watchForStrike(db) {
        this.#readingsSinceStrike++;
        this.#levels.push(db);
        if (this.#levels.length > STRIKE_READINGS + 1) {
            this.#levels.shift();
        }
        if (db - Math.min(...this.#levels) >= STRIKE_DB) {
            this.#levels = [db];
            this.#readingsSinceStrike = 0;
        }
    }

    #log(frequency, db) {
        const row = document.createElement("tr");
        for (let i = 0; i < 5; i++) {
            row.insertCell();
        }
        row.cells[0].textContent = new Date().toLocaleTimeString([], { hourCycle: "h23" });
        this.#body.prepend(row);
        if (this.#body.rows.length > MAX_ENTRIES) {
            this.#body.lastElementChild.remove();
        }
        this.#clearButton.disabled = false;

        this.#current = { row, frequency, readings: [], db: -Infinity, lastDb: this.#levels.at(-1) };
        this.#candidate.count = 0;
        this.#levels = this.#levels.slice(-1);
        this.#readingsSinceStrike = Infinity;
        this.#update(frequency, db);
    }

    /** Refines the row while the note sounds: median frequency, loudest level. */
    #update(frequency, db) {
        const note = this.#current;
        note.readings.push(frequency);
        if (note.readings.length > 100) {
            note.readings.shift();
        }
        const sorted = [...note.readings].sort((a, b) => a - b);
        note.frequency = sorted[Math.floor(sorted.length / 2)];
        note.db = Math.max(note.db, db);

        const nearest = nearestNote(note.frequency);
        const { cells } = note.row;
        cells[1].textContent = nearest.name;
        cells[2].textContent = note.frequency.toFixed(2);
        cells[3].textContent = signed(nearest.cents, 1);
        cells[4].textContent = signed(note.db, 1);
    }

    #clear() {
        this.#body.replaceChildren();
        this.#clearButton.disabled = true;
        this.endNote();
    }
}
