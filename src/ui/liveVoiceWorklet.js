class ShijiLiveVoiceProcessor extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    const { frameSamples } = processorOptions;
    this.frameBytes = frameSamples * 2;
    this.buffer = new ArrayBuffer(this.frameBytes);
    this.view = new DataView(this.buffer);
    this.offset = 0;
    this.flushed = false;
    this.port.onmessage = ({ data }) => {
      if (data !== 'flush' || this.flushed) return;
      this.flushed = true;
      if (this.offset) this.emitFrame();
      this.port.postMessage('flushed');
    };
  }

  emitFrame() {
    this.port.postMessage(this.buffer, [this.buffer]);
    this.buffer = new ArrayBuffer(this.frameBytes);
    this.view = new DataView(this.buffer);
    this.offset = 0;
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (this.flushed || !channel) return true;
    for (const value of channel) {
      const sample = Math.max(-1, Math.min(1, value));
      this.view.setInt16(this.offset, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
      this.offset += 2;
      if (this.offset === this.frameBytes) this.emitFrame();
    }
    return true;
  }
}

registerProcessor('shiji-live-voice', ShijiLiveVoiceProcessor);
