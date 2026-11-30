const frameBytes = 5120;
const maxFrameAgeMs = 500;
const maxBufferedBytes = frameBytes * 5;
const startupTimeoutMs = 30_000;
const predictionTimeoutMs = 2000;

export async function createMaaiSampler(context, {onPrediction, onState, signal}) {
  signal?.throwIfAborted();
  onState('connecting');

  let capture;
  let socket;
  try {
    await context.audioWorklet.addModule('/maai-worklet.js');
    signal?.throwIfAborted();
    capture = new AudioWorkletNode(context, 'maai-capture', {
      numberOfInputs: 2,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 1,
      channelCountMode: 'explicit',
    });
    const url = new URL('/api/maai', location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    socket = new WebSocket(url);
    capture.connect(context.destination);
  } catch (error) {
    socket?.close();
    capture?.disconnect();
    capture?.port.close();
    if (!signal?.aborted) onState('unavailable');
    throw error;
  }

  const sources = [null, null];
  const sent = new Map();
  let sequence = 0;
  let lastPrediction = 0;
  let started = false;
  let active = false;
  let closed = false;
  let deadline = setTimeout(unavailable, startupTimeoutMs);

  function disconnectSource(index) {
    if (!sources[index]) return;
    try {
      sources[index].disconnect(capture, 0, index);
    } catch (error) {
      // The caller may already have disconnected its source during teardown.
      if (error.name !== 'InvalidAccessError') throw error;
    } finally {
      sources[index] = null;
    }
  }

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(deadline);
    signal?.removeEventListener('abort', close);
    sent.clear();
    socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
    socket.close();
    capture.onprocessorerror = null;
    capture.port.onmessage = null;
    capture.port.postMessage('stop');
    capture.port.close();
    disconnectSource(0);
    disconnectSource(1);
    capture.disconnect();
  }

  function unavailable() {
    if (closed) return;
    close();
    onState('unavailable');
  }

  function startCapture() {
    if (closed || started || socket.readyState !== WebSocket.OPEN || !sources[0] || !sources[1]) return;
    started = true;
    capture.port.postMessage('start');
  }

  function setSource(index, source) {
    if (closed || sources[index] === source) return;
    try {
      disconnectSource(index);
      if (source) {
        source.connect(capture, 0, index);
        sources[index] = source;
      }
      startCapture();
    } catch {
      unavailable();
    }
  }

  capture.port.onmessage = ({data}) => {
    if (closed || socket.readyState !== WebSocket.OPEN) return;
    if (data?.audio?.byteLength !== frameBytes || !Number.isFinite(data.captured)) {
      unavailable();
      return;
    }
    const now = performance.now();
    // Translate from the worklet sample clock, including main-thread delivery
    // delay, before comparing this score with browser speech observations.
    const age = Math.max(0, (context.currentTime - data.captured) * 1000);
    if (age > maxFrameAgeMs || socket.bufferedAmount >= maxBufferedBytes) {
      unavailable();
      return;
    }
    for (const [seq, at] of sent) {
      if (now - at <= maxFrameAgeMs) break;
      sent.delete(seq);
    }
    sent.set(++sequence, now - age);
    try { socket.send(data.audio); }
    catch { unavailable(); }
  };

  capture.onprocessorerror = unavailable;
  socket.onopen = startCapture;
  socket.onerror = socket.onclose = unavailable;
  socket.onmessage = ({data}) => {
    if (closed || typeof data !== 'string') return;
    let prediction;
    try { prediction = JSON.parse(data); }
    catch { return; }
    const {seq, user, assistant} = prediction ?? {};
    if (!Number.isSafeInteger(seq) || seq <= lastPrediction || !sent.has(seq) ||
        !probability(user) || !probability(assistant)) return;

    const at = sent.get(seq);
    lastPrediction = seq;
    // The model can skip frames during the encoder's initial warmup.
    for (const key of sent.keys()) {
      if (key > seq) break;
      sent.delete(key);
    }
    if (performance.now() - at > maxFrameAgeMs) return;
    clearTimeout(deadline);
    deadline = setTimeout(unavailable, predictionTimeoutMs);
    if (!active) {
      active = true;
      onState('active');
    }
    if (!closed) onPrediction({user, assistant, at});
  };

  signal?.addEventListener('abort', close, {once: true});
  return {
    setMicrophone: node => setSource(0, node),
    setPlayback: node => setSource(1, node),
    close,
  };
}

function probability(value) {
  return Number.isFinite(value) && value >= 0 && value <= 1;
}
