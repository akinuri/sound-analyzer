/* Runs on the audio thread and passes on every sample it receives. */
class RecorderProcessor extends AudioWorkletProcessor {
    process([input]) {
        if (input.length > 0) {
            this.port.postMessage(input[0].slice());
        }
        return true;
    }
}

registerProcessor("recorder", RecorderProcessor);
