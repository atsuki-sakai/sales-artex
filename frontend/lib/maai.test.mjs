import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import {createMaaiSampler} from './maai.mjs';

test('44.1kHzと48kHzの音声を同期した16kHzの2チャネルフレームで取得する', async () => {
  const source = await readFile(new URL('../public/maai-worklet.js', import.meta.url), 'utf8');
  for (const sampleRate of [44_100, 48_000]) {
    const frames = [];
    let Capture;
    const worklet = vm.createContext({
      sampleRate,
      currentFrame: 0,
      registerProcessor: (name, processor) => {
        assert.equal(name, 'maai-capture');
        Capture = processor;
      },
      AudioWorkletProcessor: class {
        port = {postMessage: (data, transfer) => frames.push(structuredClone(data, {transfer}))};
      },
    });
    vm.runInContext(source, worklet);
    const capture = new Capture();
    capture.port.onmessage({data: 'start'});
    const sampleCount = sampleRate * 0.08;
    for (let start = 0; start < sampleCount * 2; start += 128) {
      worklet.currentFrame = start;
      const mic = Float32Array.from({length: 128}, (_, i) => start + i < sampleCount ? 0.25 : -1);
      const playback = Float32Array.from({length: 128}, (_, i) => start + i < sampleCount ? -0.5 : 1);
      const silent = new Float32Array(128);
      capture.process([[mic], [playback]], [[silent]]);
      assert.ok(silent.every(sample => sample === 0));
    }
    assert.equal(frames.length, 2);
    for (const [index, frame] of frames.entries()) {
      assert.equal(frame.audio.byteLength, 5120);
      assert.equal(frame.captured, (index + 1) * 0.08);
      const pcm = new DataView(frame.audio);
      for (let offset = 0; offset < 5120; offset += 4) {
        assert.equal(pcm.getInt16(offset, true), index === 0 ? 8192 : -32768);
        assert.equal(pcm.getInt16(offset + 2, true), index === 0 ? -16384 : 32767);
      }
    }
  }
});

test('2チャネル接続後に送信を始め、欠番後の予測と停止を処理する', async t => {
  let capture;
  let socket;
  const commands = [];
  const sent = [];
  class Worklet {
    constructor(_context, name, options) {
      assert.equal(name, 'maai-capture');
      assert.equal(options.numberOfInputs, 2);
      capture = this;
    }
    port = {postMessage: command => commands.push(command), close() {}};
    connect() {}
    disconnect() {}
  }
  class Socket {
    static OPEN = 1;
    readyState = 0;
    bufferedAmount = 0;
    constructor(url) {
      assert.equal(String(url), 'wss://desk.example/api/maai');
      socket = this;
    }
    send(audio) { sent.push(audio); }
    close() { this.readyState = 3; }
  }
  for (const [key, value] of Object.entries({
    AudioWorkletNode: Worklet,
    WebSocket: Socket,
    location: {href: 'https://desk.example/'},
  })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {configurable: true, writable: true, value});
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
  }

  const states = [];
  const predictions = [];
  const controller = new AbortController();
  const context = {audioWorklet: {addModule: async path => assert.equal(path, '/maai-worklet.js')},
    currentTime: 0.16, destination: {}};
  const sampler = await createMaaiSampler(context, {
    onState: state => states.push(state),
    onPrediction: prediction => predictions.push(prediction),
    signal: controller.signal,
  });
  t.after(() => sampler.close());

  sampler.setMicrophone({connect: (node, _out, input) => {
    assert.equal(node, capture);
    assert.equal(input, 0);
  }, disconnect() {}});
  socket.readyState = Socket.OPEN;
  socket.onopen();
  assert.deepEqual(commands, []);
  sampler.setPlayback({connect: (node, _out, input) => {
    assert.equal(node, capture);
    assert.equal(input, 1);
  }, disconnect() {}});
  assert.deepEqual(commands, ['start']);

  for (const captured of [0.08, 0.16]) {
    capture.port.onmessage({data: {audio: new ArrayBuffer(5120), captured}});
  }
  assert.equal(sent.length, 2);
  assert.deepEqual(states, ['connecting']);
  const reply = (seq, user, assistant) => socket.onmessage({data: JSON.stringify({seq, user, assistant})});
  reply(2, 3, 0);
  assert.equal(predictions.length, 0);
  reply(2, 0.8, 0.1);
  reply(1, 0.1, 0.8);
  reply(2, 0.2, 0.5);
  assert.deepEqual(states, ['connecting', 'active']);
  assert.equal(predictions.length, 1);
  assert.equal(predictions[0].user, 0.8);
  assert.equal(predictions[0].assistant, 0.1);
  assert.ok(predictions[0].at <= performance.now());

  controller.abort();
  assert.equal(socket.readyState, 3);
  assert.deepEqual(commands, ['start', 'stop']);
  assert.deepEqual(states, ['connecting', 'active']);

  const fallbackStates = [];
  const fallback = await createMaaiSampler(context, {
    onState: state => fallbackStates.push(state),
    onPrediction: () => assert.fail('入力が滞留したら推論結果を使わない'),
  });
  t.after(() => fallback.close());
  fallback.setMicrophone({connect() {}, disconnect() {}});
  fallback.setPlayback({connect() {}, disconnect() {}});
  socket.readyState = Socket.OPEN;
  socket.onopen();
  socket.bufferedAmount = 5120 * 5;
  capture.port.onmessage({data: {audio: new ArrayBuffer(5120), captured: context.currentTime}});
  assert.equal(sent.length, 2);
  assert.equal(socket.readyState, 3);
  assert.deepEqual(fallbackStates, ['connecting', 'unavailable']);
});
