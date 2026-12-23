'use strict';
/* Checks the online engine: node test/online.test.js. It must agree with the Java engine on the same files. */
const assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
// The same random numbers every run, so a result can be repeated.
let seed = 1;
Math.random = () => {
  seed = seed + 0x6D2B79F5 | 0;
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
};
const E = require('../web/engine.js');
const call = (name, q) => E.API[name](null, q);
const read = file => {
  const b = fs.readFileSync(path.join(__dirname, '..', 'web', file));
  return E.readRecording(E.fromPcm(new Int16Array(b.buffer.slice(b.byteOffset + 44, b.byteOffset + b.length))));
};
const MESSAGE = 'Clap all you like, I will get through.';

async function converse({text, speed = 'NORMAL', noise = 20, echo = 15, distance = 60, clap = false, both = false}) {
  const air = new E.SimAir(), done = {}, got = {};
  let broken = 0, clapAt = Infinity;
  air.configure(noise, echo, distance);
  const listener = {
    sending: (f, raw, attempt) => { if (clap && f.type === 'DATA' && attempt === 1) clapAt = air.now() + 400; },
    progress: (at, from, id, parts, complete) => { if (complete) got[at] = parts.join(''); },
    finished: (from, id, r) => { done[from] = r; },
  };
  const stations = ['A', 'B'].map(n => new E.Station(n, air, listener));
  const receiver = new E.Receiver((s, e, raw, f) => { if (!f) broken++; stations.forEach(st => st.hear(f, e - s)); });
  receiver.configure(speed, 12);
  stations.forEach(s => { s.configure(speed, 12); s.run(); });
  stations[0].send(text);
  if (both) stations[1].send('Reply at the same time');
  while (!(done.A && (!both || done.B)) && air.now() < 90000) {
    if (air.now() >= clapAt) { air.clap(); clapAt = Infinity; }
    receiver.feed(air.nextBlock());
    air.wake();
    await new Promise(setImmediate);
  }
  return {done, got, broken};
}

const checks = {
  'CRC matches the published value': () => assert.equal(E.crc16(Buffer.from('123456789'), 9), 0x29B1),
  'reads the files that Java made': () => {
    for (const file of ['sample-clear.wav', 'sample-noisy.wav', 'sample-clap-twice.wav']) assert.equal(read(file).messages[0].parts.join(''), MESSAGE, file);
    assert.deepEqual(read('sample-clap.wav').messages[0].parts, ['Clap all you', ' like, I wil', null, 'h.']);
  },
  'recordings survive at every speed': () => {
    for (const speed in E.SPEED) {
      const r = E.readRecording(E.makeRecording('ನಮಸ್ಕಾರ 👋 saved', 'A', speed, 12, 1, 25, false));
      assert.equal(r.speed, speed);
      assert.equal(r.messages[0].parts.join(''), 'ನಮಸ್ಕಾರ 👋 saved');
    }
  },
  'messages arrive at every speed': async () => {
    for (const speed in E.SPEED) {
      const r = await converse({text: 'Hello from SoundNet!', speed});
      assert.equal(r.got.B, 'Hello from SoundNet!');
      assert.equal(r.done.A.sent, r.done.A.packets);
    }
  },
  'claps break packets and resending fixes them': async () => {
    const r = await converse({text: 'Clap as loud as you like', clap: true});
    assert.equal(r.got.B, 'Clap as loud as you like');
    assert.ok(r.broken > 0 && r.done.A.sent > r.done.A.packets);
  },
  'two stations sending at once both get through': async () => {
    for (let i = 0; i < 5; i++) {
      const r = await converse({text: 'First message', speed: 'FAST', both: true});
      assert.equal(r.got.B, 'First message');
      assert.equal(r.got.A, 'Reply at the same time');
    }
  },
  'hopeless noise ends in a clear failure': async () => {
    const r = await converse({text: 'x', speed: 'FAST', noise: 100, distance: 500});
    assert.deepEqual([r.done.A.ok, r.done.A.sent], [false, 10]);
  },
  'loses about as many packets as Java': () => {
    assert.ok(E.lossPercent('NORMAL', 10, 60) < 5);
    const middle = E.lossPercent('NORMAL', 16, 100);
    assert.ok(middle > 60 && middle < 98, `lost ${middle}%`);
  },
  'practice pages': () => {
    assert.deepEqual(call('routes', {nodes: '3', source: '0', links: '0-1-2,1-2-3,0-2-9'}).rounds.at(-1), {cost: [0, 2, 5], from: [-1, 0, 1]});
    assert.deepEqual(call('bucket', {arrivals: '40, 120, 0', size: '100', rate: '30'}).seconds.map(s => s.left), [10, 70, 40, 10, 0]);
    assert.throws(() => call('bucket', {arrivals: '4, x', size: '100', rate: '30'}), /whole numbers/);
    const r = call('crc', {text: 'NETWORK', flips: '3'});
    assert.notEqual(r.crc, r.sentCrc);
    const c = call('cdma', {a: 'Hi', b: 'Bye', noise: '0.4'});
    assert.deepEqual([c.textA, c.textB], ['Hi', 'Bye']);
    assert.ok(call('sockets', {text: MESSAGE, loss: '100'}).udp.parts.every(p => p == null));
  },
};

(async () => {
  for (const [name, check] of Object.entries(checks)) {
    const began = Date.now();
    try {
      await check();
      console.log(`ok    ${name} (${Date.now() - began} ms)`);
    } catch (e) {
      process.exitCode = 1;
      console.log(`FAIL  ${name}: ${e.message}`);
    }
  }
  if (!process.exitCode) console.log('\nAll online checks passed');
})();
