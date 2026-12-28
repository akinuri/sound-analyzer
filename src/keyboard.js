/*
 * Draws a 61-key keyboard and lights up the detected key.
 */

import { NOTE_NAMES } from "./pitch.js";

// MIDI note numbers: 60 is C4 (middle C), one step per key.
const FIRST_KEY = 36; // C2
const LAST_KEY = 96; // C7
const BLACK_KEYS = [1, 3, 6, 8, 10];

export class Keyboard {
    /** @type {Map<number, HTMLElement>} */
    #keys = new Map();
    /** @type {HTMLElement | undefined} */
    #lit;

    /** @param {HTMLElement} container */
    constructor(container) {
        let whiteKeys = 0;
        for (let midi = FIRST_KEY; midi <= LAST_KEY; midi++) {
            const key = document.createElement("div");
            const isBlack = BLACK_KEYS.includes(midi % 12);
            key.className = isBlack ? "key black" : "key";
            if (isBlack) {
                // Sits on the line between two white keys.
                key.style.setProperty("--position", String(whiteKeys));
            } else {
                whiteKeys++;
            }
            const label = document.createElement("span");
            const isC = midi % 12 === 0;
            // Only C carries the octave number, as a landmark.
            label.textContent = NOTE_NAMES[midi % 12] + (isC ? midi / 12 - 1 : "");
            label.className = isC ? "landmark" : "";
            key.append(label);
            this.#keys.set(midi, key);
            container.append(key);
        }
        container.style.setProperty("--white-keys", String(whiteKeys));
    }

    /** @param {number | null} midi null, or a note beyond the keyboard, lights nothing */
    show(midi) {
        const key = this.#keys.get(midi);
        if (key !== this.#lit) {
            this.#lit?.classList.remove("lit");
            key?.classList.add("lit");
            this.#lit = key;
        }
    }
}
