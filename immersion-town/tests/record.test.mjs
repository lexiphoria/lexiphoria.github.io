import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadBrowserScripts } from './harness.mjs';

const tick = () => new Promise((r) => setTimeout(r, 0));

// A fake speech recogniser the test drives by hand
class FakeRec {
  static last = null;
  constructor() { FakeRec.last = this; }
  start() {}
  stop() { this.onend && this.onend(); }
  abort() { this.onend && this.onend(); }
  say(text) {
    const result = [{ transcript: text }, { transcript: `${text} too` }];
    result.isFinal = true;
    this.onresult({ results: [result] });
    this.onend();
  }
}

function fakeMedia({ fail = false } = {}) {
  const calls = { getUserMedia: 0, trackStops: 0, revoked: [], recorders: [] };
  const stream = { getTracks: () => [{ stop: () => { calls.trackStops += 1; } }] };
  class FakeRecorder {
    constructor(s) { this.stream = s; this.state = 'inactive'; this.mimeType = 'audio/webm'; calls.recorders.push(this); }
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      this.ondataavailable && this.ondataavailable({ data: new Blob(['x']) });
      this.onstop && this.onstop();
    }
  }
  const globals = {
    isSecureContext: true,
    SpeechRecognition: FakeRec,
    MediaRecorder: FakeRecorder,
    navigator: {
      userAgent: 'node-test', language: 'en-US',
      mediaDevices: { getUserMedia: () => { calls.getUserMedia += 1; return fail ? Promise.reject(new Error('denied')) : Promise.resolve(stream); } },
    },
    URL: class extends URL { static createObjectURL() { return 'blob:voice-1'; } static revokeObjectURL(u) { calls.revoked.push(u); } },
  };
  return { calls, globals };
}

function listen(C, opts = {}) {
  const got = { result: null, audio: [], fail: null };
  C.startListening({
    onText() {}, onState() {},
    onResult: (alts) => { got.result = alts; },
    onFail: (code) => { got.fail = code; },
    onAudio: (url) => got.audio.push(url),
    ...opts,
  });
  return got;
}

test('keepAudio records alongside recognition and hands back a blob URL', async () => {
  const { calls, globals } = fakeMedia();
  const C = loadBrowserScripts(['js/core.js'], { globals }).IT.core;
  assert.equal(C.canListen, true);
  const got = listen(C, { keepAudio: true });
  await tick();
  FakeRec.last.say('men can sew');
  await tick();
  assert.deepEqual([...got.result], ['men can sew', 'men can sew too']);
  assert.deepEqual(got.audio, ['blob:voice-1']);
  assert.equal(calls.trackStops, 1, 'microphone released');
});

test('without keepAudio the microphone is not opened for recording', async () => {
  const { calls, globals } = fakeMedia();
  const C = loadBrowserScripts(['js/core.js'], { globals }).IT.core;
  const got = listen(C);
  await tick();
  FakeRec.last.say('hello');
  await tick();
  assert.equal(calls.getUserMedia, 0);
  assert.deepEqual(got.audio, []);
});

test('a refused or missing recorder never calls onAudio but recognition still works', async () => {
  const refused = fakeMedia({ fail: true });
  let C = loadBrowserScripts(['js/core.js'], { globals: refused.globals }).IT.core;
  let got = listen(C, { keepAudio: true });
  await tick();
  FakeRec.last.say('hello there');
  await tick();
  assert.deepEqual([...got.result], ['hello there', 'hello there too']);
  assert.deepEqual(got.audio, []);

  const none = fakeMedia();
  delete none.globals.MediaRecorder;
  C = loadBrowserScripts(['js/core.js'], { globals: none.globals }).IT.core;
  got = listen(C, { keepAudio: true });
  await tick();
  FakeRec.last.say('hello');
  await tick();
  assert.deepEqual(got.audio, []);
  assert.equal(none.calls.getUserMedia, 0);
});

test('stopListening discards the recording; no speech discards it too', async () => {
  const { calls, globals } = fakeMedia();
  const C = loadBrowserScripts(['js/core.js'], { globals }).IT.core;
  let got = listen(C, { keepAudio: true });
  await tick();
  C.stopListening();
  await tick();
  assert.deepEqual(got.audio, []);
  assert.equal(calls.trackStops, 1);

  got = listen(C, { keepAudio: true });
  await tick();
  FakeRec.last.onend(); // ended with nothing heard
  await tick();
  assert.equal(got.fail, 'no-speech');
  assert.deepEqual(got.audio, []);
  assert.equal(calls.trackStops, 2);
});

test('recognition that ends before the microphone opens releases it at once', async () => {
  const { calls, globals } = fakeMedia();
  const C = loadBrowserScripts(['js/core.js'], { globals }).IT.core;
  const got = listen(C, { keepAudio: true });
  FakeRec.last.say('quick'); // before getUserMedia resolves
  await tick();
  await tick();
  assert.deepEqual(got.audio, []);
  assert.equal(calls.recorders.length, 0);
  assert.equal(calls.trackStops, 1);
});

test('dropAudio revokes the URL', () => {
  const { calls, globals } = fakeMedia();
  const C = loadBrowserScripts(['js/core.js'], { globals }).IT.core;
  C.dropAudio('blob:voice-1');
  C.dropAudio(null);
  assert.deepEqual(calls.revoked, ['blob:voice-1']);
});

test('speak calls onEnd when the voice finishes (response time starts there)', () => {
  const spoken = [];
  const globals = {
    speechSynthesis: { getVoices: () => [], speak: (u) => spoken.push(u), cancel() {} },
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
  };
  const C = loadBrowserScripts(['js/core.js'], { globals }).IT.core;
  let ended = 0;
  C.speak('Who does the cooking?', { onEnd: () => { ended += 1; } });
  assert.equal(spoken.length, 1);
  assert.equal(ended, 0);
  spoken[0].onend();
  assert.equal(ended, 1);
  C.speak('No callback here.');
  assert.doesNotThrow(() => spoken[1].onend && spoken[1].onend());
});
