const targetRate = 16000;
const samplesPerFrame = 1280;
const bytesPerSamplePair = 4;

class MaaiCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.started = false;
    this.stopped = false;
    this.remaining = sampleRate;
    this.userSum = 0;
    this.assistantSum = 0;
    this.position = 0;
    this.frame = new DataView(new ArrayBuffer(samplesPerFrame * bytesPerSamplePair));
    this.port.onmessage = ({data}) => {
      if (data === 'start') this.started = true;
      if (data === 'stop') this.stopped = true;
    };
  }

  process(inputs, outputs) {
    if (this.stopped) return false;
    if (!this.started) return true;
    const user = inputs[0][0];
    const assistant = inputs[1][0];
    // Each source sample spans targetRate units. Average over sampleRate units
    // to downsample with the right phase across render quantum boundaries.
    for (let i = 0; i < outputs[0][0].length; i++) {
      let remainingInput = targetRate;
      while (remainingInput > 0) {
        const width = Math.min(this.remaining, remainingInput);
        this.userSum += (user?.[i] ?? 0) * width;
        this.assistantSum += (assistant?.[i] ?? 0) * width;
        this.remaining -= width;
        remainingInput -= width;
        if (this.remaining !== 0) continue;

        this.frame.setInt16(this.position, toPCM16(this.userSum / sampleRate), true);
        this.frame.setInt16(this.position + 2, toPCM16(this.assistantSum / sampleRate), true);
        this.position += bytesPerSamplePair;
        this.remaining = sampleRate;
        this.userSum = 0;
        this.assistantSum = 0;
        if (this.position !== this.frame.byteLength) continue;

        const captured = (currentFrame + i + (targetRate - remainingInput) / targetRate) / sampleRate;
        const audio = this.frame.buffer;
        this.port.postMessage({audio, captured}, [audio]);
        this.frame = new DataView(new ArrayBuffer(samplesPerFrame * bytesPerSamplePair));
        this.position = 0;
      }
    }
    // The destination connection drives processing. Leave its output silent.
    return true;
  }
}

function toPCM16(value) {
  return Math.max(-32768, Math.min(32767, Math.round(value * 32768)));
}

registerProcessor('maai-capture', MaaiCapture);
