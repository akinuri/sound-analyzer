/*
 * Records the unprocessed sound to a WAV file. MediaRecorder would be simpler, but it compresses,
 * which changes the sound.
 */

export class WavRecorder {
    /** @type {Float32Array[]} */
    #chunks = [];
    #node;
    #source;

    /** @param {AudioNode} source */
    static async start(source) {
        await source.context.audioWorklet.addModule(new URL("./recorder-worklet.js", import.meta.url));
        return new WavRecorder(source);
    }

    /** @param {AudioNode} source */
    constructor(source) {
        this.#source = source;
        this.#node = new AudioWorkletNode(source.context, "recorder", {
            numberOfOutputs: 0,
            channelCount: 1,
            channelCountMode: "explicit",
        });
        this.#node.port.onmessage = ({ data }) => this.#chunks.push(data);
        source.connect(this.#node);
    }

    /** @returns {Blob} */
    stop() {
        this.#source.disconnect(this.#node);
        this.#node.port.onmessage = null;
        return encodeWav(this.#chunks, this.#source.context.sampleRate);
    }
}

/**
 * Mono, 32-bit float: exactly the samples the browser delivered.
 * @param {Float32Array[]} chunks
 * @param {number} sampleRate
 */
function encodeWav(chunks, sampleRate) {
    const dataSize = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
    const header = new DataView(new ArrayBuffer(44));
    const text = (offset, value) => {
        for (let i = 0; i < value.length; i++) {
            header.setUint8(offset + i, value.charCodeAt(i));
        }
    };
    text(0, "RIFF");
    header.setUint32(4, 36 + dataSize, true);
    text(8, "WAVEfmt ");
    header.setUint32(16, 16, true);
    header.setUint16(20, 3, true); // float samples
    header.setUint16(22, 1, true); // channels
    header.setUint32(24, sampleRate, true);
    header.setUint32(28, sampleRate * 4, true);
    header.setUint16(32, 4, true);
    header.setUint16(34, 32, true);
    text(36, "data");
    header.setUint32(40, dataSize, true);
    return new Blob([header, ...chunks], { type: "audio/wav" });
}
