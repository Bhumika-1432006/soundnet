'use strict';
/*
 * The SoundNet engine for the online version, where there is no Java. It is a line-by-line twin of
 * src/soundnet/*.java and runs in a web worker. test/online.test.js checks that both agree.
 */
const RATE = 48000, CHIRP = 4096, GUARD = 512, HEADER = 5, CRC = 2, MAX_DATA = 32, BLOCK = 1024, SIGNAL_RMS = 0.4;
const SPEED = {CAREFUL: 3072, NORMAL: 2048, FAST: 1536};
const utf8 = text => new TextEncoder().encode(text), textOf = bytes => new TextDecoder().decode(bytes);
const fail = text => { throw new Error(text); };
const lowTone = n => 1500 + 93.75 * n, highTone = n => 3000 + 93.75 * n;

let spare = null;
function gaussian() {
  if (spare != null) { const v = spare; spare = null; return v; }
  const r = Math.sqrt(-2 * Math.log(1 - Math.random())), a = 2 * Math.PI * Math.random();
  spare = r * Math.sin(a);
  return r * Math.cos(a);
}

/* ---------- Crc16.java, Frame.java ---------- */
function crc16(data, length) {
  let remainder = 0xFFFF;
  for (let i = 0; i < length; i++) {
    remainder ^= data[i] << 8;
    for (let bit = 0; bit < 8; bit++) remainder = (remainder & 0x8000 ? remainder << 1 ^ 0x1021 : remainder << 1) & 0xFFFF;
  }
  return remainder;
}
const TYPES = ['DATA', 'ACK', 'NAK'];
const sentCrc = b => b[b.length - 2] << 8 | b[b.length - 1];

function encode({type, from, id, seq, total, data}) {
  const out = new Uint8Array(HEADER + data.length + CRC);
  out.set([TYPES.indexOf(type) + 1 << 4 | (from === 'A' ? 1 : 2), id, seq, total, data.length]);
  out.set(data, HEADER);
  const crc = crc16(out, out.length - CRC);
  out.set([crc >> 8, crc & 255], out.length - CRC);
  return out;
}

function plausibleHeader(b) {
  const type = b[0] >> 4, from = b[0] & 15;
  return type >= 1 && type <= 3 && (from === 1 || from === 2) && b[4] <= MAX_DATA;
}

function decode(b) {
  if (b.length < HEADER + CRC || !plausibleHeader(b) || b[4] !== b.length - HEADER - CRC || crc16(b, b.length - CRC) !== sentCrc(b)) return null;
  return {type: TYPES[(b[0] >> 4) - 1], from: (b[0] & 15) === 1 ? 'A' : 'B', id: b[1], seq: b[2], total: b[3], data: b.slice(HEADER, b.length - CRC)};
}

/* ---------- Fft.java ---------- */
class Fft {
  constructor(n) {
    this.n = n;
    this.cos = Float64Array.from({length: n / 2}, (_, i) => Math.cos(2 * Math.PI * i / n));
    this.sin = Float64Array.from({length: n / 2}, (_, i) => Math.sin(2 * Math.PI * i / n));
  }
  forward(re, im) {
    const {n, cos, sin} = this;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const half = len / 2, step = n / len;
      for (let s = 0; s < n; s += len) {
        for (let k = 0; k < half; k++) {
          const c = cos[k * step], d = -sin[k * step], a = s + k, b = a + half;
          const xr = re[b] * c - im[b] * d, xi = re[b] * d + im[b] * c;
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
        }
      }
    }
  }
  inverse(re, im) {
    this.forward(im, re);
    for (let i = 0; i < this.n; i++) { re[i] /= this.n; im[i] /= this.n; }
  }
}

/* ---------- Modem.java ---------- */
function edge(i, length) {
  const d = Math.min(i, length - 1 - i);
  return d >= 128 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * d / 128);
}
const CHIRP_WAVE = Float32Array.from({length: CHIRP}, (_, i) => {
  const t = i / RATE;
  return 0.8 * Math.sin(2 * Math.PI * (1500 * t + 3000 * t * t / (2 * CHIRP / RATE))) * edge(i, CHIRP);
});

function modulate(bytes, speed) {
  const n = SPEED[speed], out = new Float32Array(CHIRP + bytes.length * n);
  out.set(CHIRP_WAVE);
  bytes.forEach((b, k) => {
    const low = 2 * Math.PI * lowTone(b >> 4) / RATE, high = 2 * Math.PI * highTone(b & 15) / RATE;
    for (let i = 0; i < n; i++) out[CHIRP + k * n + i] = 0.4 * (Math.sin(low * i) + Math.sin(high * i)) * edge(i, n);
  });
  return out;
}

function strength(x, frequency) {
  const c = 2 * Math.cos(2 * Math.PI * frequency / RATE);
  let s1 = 0, s2 = 0;
  for (let i = 0; i < x.length; i++) { const s = x[i] + c * s1 - s2; s2 = s1; s1 = s; }
  return s1 * s1 + s2 * s2 - c * s1 * s2;
}

/** The last byte still echoes in the room, so a tenth of its strength is taken off first. */
function demodulate(x, before) {
  let low = 0, high = 0, bestLow = -Infinity, bestHigh = -Infinity;
  for (let i = 0; i < 16; i++) {
    const l = strength(x, lowTone(i)), h = strength(x, highTone(i));
    const newLow = l - 0.1 * before[i], newHigh = h - 0.1 * before[16 + i];
    if (newLow > bestLow) { bestLow = newLow; low = i; }
    if (newHigh > bestHigh) { bestHigh = newHigh; high = i; }
    before[i] = l;
    before[16 + i] = h;
  }
  return low << 4 | high;
}

/* ---------- Receiver.java ---------- */
const WINDOW = 8192, LAGS = WINDOW - CHIRP, CAPACITY = 1 << 17, receiverFft = new Fft(WINDOW);
const chirpRe = new Float64Array(WINDOW), chirpIm = new Float64Array(WINDOW);
chirpRe.set(CHIRP_WAVE);
const chirpNorm = Math.sqrt(CHIRP_WAVE.reduce((sum, v) => sum + v * v, 0));
receiverFft.forward(chirpRe, chirpIm);

class Receiver {
  constructor(onPacket, onByte = () => {}) {
    Object.assign(this, {onPacket, onByte, ring: new Float32Array(CAPACITY), z: [0, 0, 0, 0], written: 0, search: 0,
      speed: 'NORMAL', usualData: 12, searchInsideDamage: false, dataStart: -1});
  }
  configure(speed, usualData) { this.speed = speed; this.usualData = usualData; }
  feed(block) {
    for (let from = 0; from < block.length; from += WINDOW) {
      const to = Math.min(block.length, from + WINDOW);
      for (let i = from; i < to; i++) this.ring[this.written++ % CAPACITY] = this.highPass(this.highPass(block[i], 0), 2);
      while (this.dataStart < 0 ? this.findChirp() : this.readByte());
    }
  }
  highPass(x, at) {
    const z = this.z, y = 0.888 * (z[at + 1] + x - z[at]);
    z[at] = x;
    z[at + 1] = y;
    return y;
  }
  slice(from, length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.ring[(from + i) % CAPACITY];
    return out;
  }
  findChirp() {
    if (this.written - this.search < WINDOW) return false;
    const x = this.slice(this.search, WINDOW), re = Float64Array.from(x), im = new Float64Array(WINDOW);
    receiverFft.forward(re, im);
    for (let i = 0; i < WINDOW; i++) {
      const r = re[i] * chirpRe[i] + im[i] * chirpIm[i];
      im[i] = im[i] * chirpRe[i] - re[i] * chirpIm[i];
      re[i] = r;
    }
    receiverFft.inverse(re, im);
    let energy = 1e-6, best = 0, at = -1;
    for (let i = 0; i < CHIRP; i++) energy += x[i] * x[i];
    for (let lag = 0; lag < LAGS; lag++) {
      const match = Math.abs(re[lag]) / (chirpNorm * Math.sqrt(Math.max(energy, 1e-6)));
      if (match > best) { best = match; at = lag; }
      energy += x[lag + CHIRP] * x[lag + CHIRP] - x[lag] * x[lag];
    }
    if (best < 0.17) this.search += LAGS;
    else if (at > LAGS - 1024) this.search += at - 512;
    else if (!sweepsAllTheWay(x, at)) this.search += at + 256;
    else {
      Object.assign(this, {dataStart: this.search + at + CHIRP, locked: SPEED[this.speed], count: 0, before: new Float64Array(32),
        expected: HEADER + this.usualData + CRC, bytes: new Uint8Array(HEADER + MAX_DATA + CRC)});
    }
    return true;
  }
  readByte() {
    const n = this.locked, at = this.dataStart + this.count * n;
    if (this.written < at + n) return false;
    const value = demodulate(this.slice(at + GUARD - 128, n - GUARD), this.before);
    this.bytes[this.count] = value;
    this.onByte(at, this.count, value);
    this.count++;
    if (this.count === HEADER && plausibleHeader(this.bytes)) this.expected = HEADER + this.bytes[4] + CRC;
    if (this.count === this.expected) {
      const raw = this.bytes.slice(0, this.count), start = this.dataStart - CHIRP, end = this.dataStart + this.count * n, frame = decode(raw);
      this.search = !frame && this.searchInsideDamage ? this.dataStart : end - 256;
      this.dataStart = -1;
      this.onPacket(start, end, raw, frame);
    }
    return true;
  }
}

function sweepsAllTheWay(x, at) {
  const quarter = CHIRP / 4;
  for (let q = 0; q < 4; q++) {
    let match = 0, energy = 1e-9, own = 0;
    for (let i = q * quarter; i < (q + 1) * quarter; i++) {
      const c = CHIRP_WAVE[i];
      match += c * x[at + i];
      energy += x[at + i] * x[at + i];
      own += c * c;
    }
    if (Math.abs(match) / Math.sqrt(energy * own) <= 0.08) return false;
  }
  return true;
}

/* ---------- SimAir.java, RealAir.java ---------- */
const noiseDb = (noise, distance) => 20 * (noise / 100 * 3 - 2) - 20 * Math.log10(Math.min(1, 60 / distance));

/** Lets a station wait for something. Every tick checks who can go on. */
class Waiting {
  constructor() { this.waiters = []; }
  until(test) { return test() ? Promise.resolve() : new Promise(go => this.waiters.push({test, go})); }
  wake() {
    const ready = this.waiters.filter(w => w.test());
    if (!ready.length) return;
    this.waiters = this.waiters.filter(w => !ready.includes(w));
    ready.forEach(w => w.go());
  }
}

class SimAir extends Waiting {
  constructor() {
    super();
    Object.assign(this, {voices: [], history: new Float32Array(8192), position: 0, noiseRms: 0, echo: 0, gain: 1,
      clapLeft: 0, whistleLeft: 0, whistlePhase: 0, latency: 30});
  }
  configure(noise, echo, distance) {
    this.noiseRms = noise === 0 ? 0 : SIGNAL_RMS * 10 ** (noise / 100 * 3 - 2);
    this.echo = echo / 100;
    this.gain = Math.min(1, 60 / distance);
  }
  clap() { this.clapLeft = 14; }
  whistle() { this.whistleLeft = RATE * 9 / 10; }
  say(wave) { const voice = {wave, at: 0}; this.voices.push(voice); return voice; }
  start(listener) {
    let began = performance.now();
    this.timer = setInterval(() => {
      const now = performance.now();
      if ((now - began) * RATE / 1000 - this.position > RATE) began = now - this.position * 1000 / RATE;    // the tab was asleep
      while (this.position < (now - began) * RATE / 1000) {
        listener(this.nextBlock());
        this.wake();
      }
    }, 8);
  }
  nextBlock() {
    const out = new Float32Array(BLOCK), past = n => this.history[this.position - n & 8191];
    for (let i = 0; i < BLOCK; i++) {
      let s = 0;
      for (const v of this.voices) if (v.at < v.wave.length) s += v.wave[v.at++];
      s *= this.gain;
      this.history[this.position & 8191] = s;
      s += this.echo * (0.5 * past(390) + 0.35 * past(1100) + 0.2 * past(2250)) + this.noiseRms * gaussian();
      if (this.clapLeft > 0.01) { s += this.clapLeft * gaussian(); this.clapLeft *= 0.9997; }
      if (this.whistleLeft > 0) {
        this.whistleLeft--;
        this.whistlePhase += 2 * Math.PI * (2300 + 500 * Math.sin(this.whistleLeft / 9000)) / RATE;
        s += 1.5 * Math.sin(this.whistlePhase);
      }
      out[i] = s;
      this.position++;
    }
    this.voices = this.voices.filter(v => v.at < v.wave.length);
    return out;
  }
  transmit(wave) { const voice = this.say(wave); return this.until(() => voice.at >= voice.wave.length); }
  now() { return Math.floor(this.position * 1000 / RATE); }
  close() { clearInterval(this.timer); this.waiters = []; }
}

class RealAir extends Waiting {
  constructor(play) { super(); Object.assign(this, {play, latency: 350, playing: false}); }
  start(listener) { this.listener = listener; this.timer = setInterval(() => this.wake(), 8); }
  heard(sound) { for (let at = 0; at < sound.length; at += BLOCK) this.listener(sound.slice(at, at + BLOCK)); }
  played() { this.playing = false; }
  transmit(wave) {
    this.playing = true;
    this.play(wave);
    const limit = this.now() + wave.length * 1000 / RATE + 2000;
    return this.until(() => !this.playing || this.now() >= limit);
  }
  now() { return performance.now(); }
  close() { clearInterval(this.timer); this.waiters = []; }
}

/* ---------- Station.java ---------- */
const MAX_TRIES = 10, TURNAROUND = 180;

function split(text, size) {
  const parts = [];
  let current = '', used = 0;
  for (const c of text) {
    const length = utf8(c).length;
    if (used + length > size) { parts.push(utf8(current)); current = ''; used = 0; }
    current += c;
    used += length;
  }
  return [...parts, utf8(current)];
}

class Station {
  constructor(name, air, listener) {
    Object.assign(this, {name, air, listener, inbox: [], outbox: [], speed: 'NORMAL', dataSize: 12, deafUntil: -Infinity,
      cancelled: false, nextId: Math.floor(Math.random() * 256), arrivingId: -1, arriving: []});
  }
  configure(speed, dataSize) { this.speed = speed; this.dataSize = dataSize; }
  send(text) { this.cancelled = false; this.inbox.push({send: text}); }
  cancel() { this.cancelled = true; }
  hear(frame, samples) {
    if (frame) { if (frame.from !== this.name) this.inbox.push({frame}); }
    else if (this.air.now() - samples * 1000 / RATE > this.deafUntil) this.inbox.push({broken: true});
  }
  async run() {
    while (true) {
      if (this.outbox.length) { await this.deliver(this.outbox.shift()); continue; }
      await this.air.until(() => this.inbox.length);
      const event = this.inbox.shift();
      if (event.send != null) await this.deliver(event.send);
      else if (event.frame?.type === 'DATA') await this.accept(event.frame);
      else if (event.broken) await this.say({type: 'NAK', from: this.name, id: 0, seq: 0, total: 0, data: []}, 1);
    }
  }
  async deliver(text) {
    const parts = split(text, this.dataSize), id = this.nextId = this.nextId + 1 & 255, began = this.air.now();
    let sent = 0, naks = 0, timeouts = 0, ok = true;
    for (let seq = 0; seq < parts.length && ok; seq++) {
      ok = false;
      for (let attempt = 1; attempt <= MAX_TRIES && !ok && !this.cancelled; attempt++) {
        await this.say({type: 'DATA', from: this.name, id, seq, total: parts.length, data: parts[seq]}, attempt);
        sent++;
        const answer = await this.waitForAnswer(id, seq, Math.floor(Math.random() * (250 << Math.min(attempt - 1, 3))));
        if (answer === 'ACK') ok = true;
        else if (answer === 'NAK') naks++;
        else timeouts++;
      }
    }
    this.listener.finished(this.name, id, {ok, packets: parts.length, sent, naks, timeouts, bytes: utf8(text).length, seconds: (this.air.now() - began) / 1000});
  }
  async waitForAnswer(id, seq, extra) {
    let deadline = this.air.now() + this.answerTime() + extra;
    while (true) {
      await this.air.until(() => this.inbox.length || this.air.now() >= deadline);
      if (this.air.now() >= deadline) return null;
      const {send, frame} = this.inbox.shift();
      if (send != null) this.outbox.push(send);
      if (!frame) continue;
      if (frame.type === 'NAK') return 'NAK';
      if (frame.type === 'ACK' && frame.id === id && frame.seq === seq) return 'ACK';
      if (frame.type === 'DATA') {
        await this.accept(frame);
        deadline = this.air.now() + this.answerTime() + extra;
      }
    }
  }
  answerTime() { return TURNAROUND + 1000 * (CHIRP + (HEADER + CRC) * SPEED[this.speed]) / RATE + 2 * this.air.latency + 400; }
  async accept(f) {
    if (f.total === 0 || f.seq >= f.total) return;
    if (f.id !== this.arrivingId || f.total !== this.arriving.length) { this.arrivingId = f.id; this.arriving = Array(f.total).fill(null); }
    const isNew = this.arriving[f.seq] == null;
    this.arriving[f.seq] = textOf(f.data);
    if (isNew) this.listener.progress(this.name, f.from, f.id, [...this.arriving], !this.arriving.includes(null));
    await this.say({type: 'ACK', from: this.name, id: f.id, seq: f.seq, total: f.total, data: []}, 1);
  }
  async say(frame, attempt) {
    const until = this.air.now() + TURNAROUND;
    await this.air.until(() => this.air.now() >= until);
    const raw = encode(frame);
    this.deafUntil = Infinity;
    this.listener.sending(frame, raw, attempt);
    await this.air.transmit(modulate(raw, this.speed));
    this.deafUntil = this.air.now() + this.air.latency + 150;
  }
}

/* ---------- Sonogram.java ---------- */
class Sonogram {
  constructor(floor) { Object.assign(this, {floor, fft: new Fft(2048), window: new Float32Array(2048), loudest: -20, heard: 0}); }
  position() { return this.heard - 1024; }
  rewind() { this.heard = 0; this.window.fill(0); }
  column(block) {
    const n = Math.min(block.length, 2048), re = new Float64Array(2048), im = new Float64Array(2048), db = [];
    this.window.copyWithin(0, n);
    this.window.set(block.subarray(block.length - n), 2048 - n);
    this.heard += block.length;
    for (let i = 0; i < 2048; i++) re[i] = this.window[i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / 2048));
    this.fft.forward(re, im);
    let peak = -200;
    for (let b = 0; b < 96; b++) {
      const from = Math.round((1200 + 3600 * b / 96) * 2048 / RATE), to = Math.round((1200 + 3600 * (b + 1) / 96) * 2048 / RATE);
      let power = 1e-12;
      for (let k = from; k < Math.max(to, from + 1); k++) power = Math.max(power, re[k] * re[k] + im[k] * im[k]);
      db.push(10 * Math.log10(power));
      peak = Math.max(peak, db[b]);
    }
    this.loudest += (peak > this.loudest ? 0.25 : 0.004) * (peak - this.loudest);
    const top = Math.max(this.loudest, this.floor);
    return btoa(String.fromCharCode(...db.map(v => Math.trunc(Math.max(0, Math.min(255, (v - top + 38) / 38 * 255))))));
  }
}

const describePacket = (start, end, raw, f) => ({start, end, ok: !!f, bytes: [...raw], from: f?.from ?? null, type: f?.type ?? null,
  id: f?.id ?? null, seq: f?.seq ?? null, total: f?.total ?? null, text: f ? textOf(f.data) : null, sentCrc: sentCrc(raw), crc: crc16(raw, raw.length - CRC)});

/* ---------- Recording.java ---------- */
function makeRecording(text, from, speed, size, times, noise, clap) {
  const air = new SimAir(), parts = split(text, size), id = Math.floor(Math.random() * 256), hit = parts.length >> 1, blocks = [], gap = RATE / 4;
  const listen = samples => { for (let done = 0; done < samples; done += BLOCK) blocks.push(air.nextBlock()); };
  air.configure(noise, 15, 60);
  listen(gap);
  for (let time = 0; time < times; time++) parts.forEach((data, seq) => {
    const wave = modulate(encode({type: 'DATA', from, id, seq, total: parts.length, data}), speed);
    air.say(wave);
    if (clap && time === 0 && seq === hit) {
      const third = Math.floor(wave.length / 3);
      listen(third); air.clap(); listen(third); air.clap(); listen(third + gap);
    } else listen(wave.length + gap);
  });
  const scale = (clap ? 0.14 : 0.8) / (1 + 3 * air.noiseRms), out = new Float32Array(blocks.length * BLOCK);
  blocks.forEach((block, b) => block.forEach((s, i) => { out[b * BLOCK + i] = Math.max(-1, Math.min(1, s * scale)); }));
  return out;
}

function readRecording(sound) {
  let best = null, most = -1;
  for (const speed of ['NORMAL', 'CAREFUL', 'FAST']) {
    const packets = [], receiver = new Receiver((start, end, raw, frame) => {
      if (start >= sound.length) return;
      const last = packets.at(-1);
      if (last && last.end > start) last.end = start;
      packets.push({start, end: Math.min(end, sound.length), raw, frame});
    });
    receiver.searchInsideDamage = true;
    receiver.configure(speed, 12);
    receiver.feed(sound);
    receiver.feed(new Float32Array((HEADER + MAX_DATA + CRC) * SPEED[speed] + 16384));
    const good = packets.filter(p => p.frame).length;
    if (good > most) { most = good; best = {speed, packets}; }
  }
  const messages = new Map();
  for (const {frame: f} of best.packets) {
    if (!f || f.type !== 'DATA' || f.seq >= f.total) continue;
    const key = `${f.from} ${f.id} ${f.total}`;
    if (!messages.has(key)) messages.set(key, {from: f.from, id: f.id, parts: Array(f.total).fill(null)});
    messages.get(key).parts[f.seq] = textOf(f.data);
  }
  best.messages = [...messages.values()].map(m => ({...m, complete: !m.parts.includes(null)}));
  return best;
}

function describeRecording(sound) {
  const r = readRecording(sound), sonogram = new Sonogram(-10), columns = [];
  for (let pass = 0; pass < 2; pass++) {
    sonogram.rewind();
    for (let i = 0; i < Math.floor(sound.length / BLOCK); i++) columns[i] = sonogram.column(sound.subarray(i * BLOCK, (i + 1) * BLOCK));
  }
  return {speed: r.speed, symbol: SPEED[r.speed], samples: sound.length, block: BLOCK, first: 0, columns,
    packets: r.packets.map(p => describePacket(p.start, p.end, p.raw, p.frame)), messages: r.messages};
}

function fromPcm(pcm) {
  if (!pcm.length) fail('That recording is empty.');
  if (pcm.length > 180 * RATE) fail('Keep recordings under 3 minutes.');
  return Float32Array.from(pcm, v => v / 32768);
}
const toPcm = sound => Int16Array.from(sound, v => Math.round(v * 32767));

function toWav(sound) {
  const size = sound.length * 2, out = new DataView(new ArrayBuffer(44 + size));
  const name = (at, text) => [...text].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)));
  name(0, 'RIFF'); out.setUint32(4, 36 + size, true); name(8, 'WAVEfmt '); out.setUint32(16, 16, true);
  out.setUint16(20, 1, true); out.setUint16(22, 1, true); out.setUint32(24, RATE, true); out.setUint32(28, RATE * 2, true);
  out.setUint16(32, 2, true); out.setUint16(34, 16, true); name(36, 'data'); out.setUint32(40, size, true);
  toPcm(sound).forEach((v, i) => out.setInt16(44 + i * 2, v, true));
  return out.buffer;
}

/* ---------- Cdma.java, BellmanFord.java, LeakyBucket.java, Measure.java ---------- */
function cdma(a, b, noise) {
  const A = [1, -1, 1, -1, 1, -1, 1, -1], B = [1, 1, -1, -1, 1, 1, -1, -1], WRONG = [1, 1, 1, 1, -1, -1, -1, -1];
  const dataA = utf8(a), dataB = utf8(b);
  if (dataA.length > 24 || dataB.length > 24) fail('Use 24 characters or fewer.');
  const total = 8 * Math.max(1, dataA.length, dataB.length);
  const spread = (data, code) => Array.from({length: total * 8}, (_, i) => {
    const bit = i >> 3;
    return bit < data.length * 8 ? (data[bit >> 3] >> 7 - bit % 8 & 1 ? 1 : -1) * code[i % 8] : 0;
  });
  const chipsA = spread(dataA, A), chipsB = spread(dataB, B), mix = chipsA.map((v, i) => v + chipsB[i] + noise * gaussian());
  const despread = code => Array.from({length: total}, (_, bit) => code.reduce((sum, c, i) => sum + mix[bit * 8 + i] * c, 0) / 8);
  const decide = (bits, count) => textOf(Uint8Array.from({length: count}, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((v, bit) => v << 1 | (bit > 0 ? 1 : 0), 0)));
  const outA = despread(A), outB = despread(B);
  return {a: chipsA, b: chipsB, mix, outA, outB, outWrong: despread(WRONG), textA: decide(outA, dataA.length), textB: decide(outB, dataB.length)};
}

function bellmanFord(nodes, links, source) {
  const cost = Array(nodes).fill(Infinity), from = Array(nodes).fill(-1), rounds = [];
  const note = () => rounds.push({cost: cost.map(c => c === Infinity ? null : c), from: [...from]});
  cost[source] = 0;
  note();
  for (let round = 1, changed = true; changed; round++) {
    if (round > nodes) fail('A loop with a negative cost has no shortest route.');
    changed = false;
    const before = [...cost];
    const relax = (via, to, link) => {
      if (before[via] + link >= cost[to]) return;
      cost[to] = before[via] + link;
      from[to] = via;
      changed = true;
    };
    for (const [a, b, c] of links) { relax(a, b, c); relax(b, a, c); }
    note();
  }
  return rounds;
}

function leakyBucket(arrivals, size, rate) {
  const out = [];
  let level = 0;
  for (let t = 0; t < arrivals.length || level > 0; t++) {
    const arrived = arrivals[t] ?? 0, dropped = Math.max(0, level + arrived - size);
    level += arrived - dropped;
    const sent = Math.min(level, rate);
    level -= sent;
    out.push({arrived, dropped, sent, left: level});
  }
  return out;
}

function lossPercent(speed, db, trials) {
  let good = 0;
  for (let trial = 0; trial < trials; trial++) {
    const data = Uint8Array.from({length: 12}, () => Math.random() * 256), lead = 2000 + Math.floor(Math.random() * 6000);
    const wave = modulate(encode({type: 'DATA', from: 'A', id: 1, seq: 0, total: 1, data}), speed), rms = SIGNAL_RMS * 10 ** (db / 20);
    const heard = new Float32Array(lead + wave.length + 12000);
    heard.set(wave, lead);
    for (let i = 0; i < heard.length; i++) heard[i] += rms * gaussian();
    let ok = false;
    const receiver = new Receiver((s, e, raw, f) => { if (f && f.data.join() === data.join()) ok = true; });
    receiver.configure(speed, 12);
    receiver.feed(heard);
    if (ok) good++;
  }
  return 100 * (trials - good) / trials;
}

/* ---------- Labs.java ---------- */
function labText(q, most) {
  const data = utf8(q.text ?? '');
  if (!data.length) fail('Type a message first.');
  if (data.length > most) fail(`Use ${most} characters or fewer.`);
  return data;
}
const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
const number = (q, key, now, low, high) => q[key] == null ? now : clamp(parseInt(q[key], 10), low, high);

function numbers(list, most, highest) {
  const items = (list ?? '').split(/[,\s]+/).filter(Boolean);
  if (items.some(s => !/^[+-]?\d+$/.test(s))) fail('Use whole numbers with commas between them.');
  if (items.length > most) fail(`Use ${most} numbers or fewer.`);
  const out = items.map(Number);
  if (out.some(n => n < 0 || n > highest)) fail(`Use numbers from 0 to ${highest}.`);
  return out;
}

function withCrc(data) {
  const crc = crc16(data, data.length);
  return Uint8Array.of(...data, crc >> 8, crc & 255);
}

function crcLab(q) {
  const data = labText(q, 16), sent = withCrc(data), heard = sent.slice();
  for (const bit of numbers(q.flips, sent.length * 8, sent.length * 8 - 1)) heard[bit >> 3] ^= 0x80 >> bit % 8;
  return {sent: [...sent], heard: [...heard], working: Array.from(data, (_, i) => crc16(heard, i + 1)), crc: crc16(heard, data.length), sentCrc: sentCrc(heard)};
}

function crcTrial(q) {
  const data = labText(q, 16), original = withCrc(data).join(), packet = new Uint8Array(data.length + 2), trials = 1000000;
  let missed = 0;
  for (let i = 0; i < trials; i++) {
    for (let k = 0; k < packet.length; k++) packet[k] = Math.random() * 256;
    if (crc16(packet, data.length) === sentCrc(packet) && packet.join() !== original) missed++;
  }
  return {trials, missed};
}

/** A web page cannot open TCP or UDP sockets, so the online version acts out the steps. The page says so. */
function pretendSockets(q) {
  const data = labText(q, 120), parts = split(textOf(data), 12), loss = number(q, 'loss', 0, 0, 100), udp = ['Server: waiting, with no connection'];
  const got = parts.map((p, i) => {
    const lost = Math.floor(Math.random() * 100) < loss;
    udp.push(`Client: sent datagram ${i + 1}${lost ? ', lost on the way' : ''}`);
    return lost ? null : textOf(p);
  });
  udp.push(`Server: received ${got.filter(p => p != null).length} of ${got.length}. Nobody resends the rest`);
  return {udp: {parts: got, log: udp}, tcp: {parts: [textOf(data)], log: ['Server: listening', 'Client: connected (SYN, SYN-ACK, ACK)',
    `Client: wrote ${data.length} bytes, then closed the connection`, `Server: read ${data.length} bytes, complete and in order`]}};
}

/* ---------- Engine.java ---------- */
class Engine {
  constructor(out) {
    Object.assign(this, {out, stations: {}, mode: 'SIM', me: 'A', noise: 25, echo: 15, distance: 60, size: 12, speed: 'NORMAL', measuring: false});
  }
  open(mode, me) {
    this.air?.close();
    Object.assign(this, {mode, me, stations: {}, sonogram: new Sonogram(mode === 'SIM' ? 34 : 8)});
    const air = this.air = mode === 'SIM' ? new SimAir() : new RealAir(wave => this.out({e: 'play', pcm: toBase64(toPcm(wave))}));
    const receiver = this.receiver = new Receiver((start, end, raw, f) => {
      this.out({e: 'rx', ...describePacket(start, end, raw, f)});
      Object.values(this.stations).forEach(s => s.hear(f, end - start));
    }, (i, k, v) => this.out({e: 'byte', i, k, v, n: SPEED[this.speed]}));
    const listener = {
      sending: (f, raw, attempt) => this.out({e: 'tx', from: f.from, type: f.type, id: f.id, seq: f.seq, total: f.total, attempt, bytes: [...raw], text: textOf(Uint8Array.from(f.data))}),
      progress: (at, from, id, parts, complete) => this.out({e: 'message', at, from, id, parts, complete}),
      finished: (from, id, r) => this.out({e: 'done', from, id, ...r}),
    };
    for (const name of mode === 'PAIR' ? [me] : ['A', 'B']) this.stations[name] = new Station(name, air, listener);
    this.apply();
    air.start(block => {
      receiver.feed(block);
      const s = this.sonogram.column(block);
      this.out({e: 'air', i: this.sonogram.position(), s});
    });
    Object.values(this.stations).forEach(s => s.run());
    this.out(this.state());
  }
  apply() {
    this.receiver.configure(this.speed, this.size);
    Object.values(this.stations).forEach(s => s.configure(this.speed, this.size));
    if (this.mode === 'SIM') this.air.configure(this.noise, this.echo, this.distance);
  }
  configure(q) {
    this.noise = number(q, 'noise', this.noise, 0, 100);
    this.echo = number(q, 'echo', this.echo, 0, 100);
    this.distance = number(q, 'distance', this.distance, 10, 500);
    this.size = number(q, 'size', this.size, 4, MAX_DATA);
    if (q.speed in SPEED) this.speed = q.speed;
    this.apply();
    this.out(this.state());
  }
  state() {
    const {mode, me, noise, echo, distance, size, speed} = this;
    return {e: 'state', mode, me, noise, echo, distance, size, speed, noiseDb: noiseDb(noise, distance)};
  }
  send(from, text) {
    if (!this.stations[from]) fail(`Station ${from} is on the other device.`);
    checkText(text);
    this.stations[from].send(text);
  }
  disturb(what) {
    if (this.mode !== 'SIM') fail('This is real air. Make the noise yourself.');
    if (what === 'clap') this.air.clap(); else this.air.whistle();
  }
  async measure() {
    if (this.measuring) fail('A measurement is already running.');
    this.measuring = true;
    for (let db = 4; db <= 24; db += 2) for (const speed in SPEED) {
      this.out({e: 'measure', speed, db, loss: lossPercent(speed, db, 200), finished: false});
      await new Promise(go => setTimeout(go));
    }
    this.measuring = false;
    this.out({e: 'measure', finished: true});
  }
}

function toBase64(pcm) {
  const bytes = new Uint8Array(pcm.buffer), parts = [];
  for (let i = 0; i < bytes.length; i += 8192) parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  return btoa(parts.join(''));
}

function checkText(text = '') {
  if (!text.trim()) fail('Type a message first.');
  if (utf8(text).length > 240) fail('Keep the message under 240 characters. Sound is slow.');
}

/* ---------- Main.java: one function for each address ---------- */
const API = {
  mode: (engine, q) => engine.open(q.mode, q.me === 'B' ? 'B' : 'A'),
  settings: (engine, q) => engine.configure(q),
  send: (engine, q) => engine.send(q.from === 'B' ? 'B' : 'A', q.text),
  cancel: engine => Object.values(engine.stations).forEach(s => s.cancel()),
  disturb: (engine, q) => engine.disturb(q.what),
  measure: engine => { if (engine.measuring) fail('A measurement is already running.'); engine.measure(); },
  heard: (engine, pcm) => { engine.air.heard?.(fromPcm(pcm)); },
  played: engine => { engine.air.played?.(); },
  record: (engine, q) => { checkText(q.text); return toWav(makeRecording(q.text, 'A', q.speed in SPEED ? q.speed : 'NORMAL', 12, number(q, 'times', 1, 1, 3), number(q, 'noise', 0, 0, 100), q.clap === 'true')); },
  decode: (engine, pcm) => describeRecording(fromPcm(pcm)),
  cdma: (engine, q) => cdma(q.a ?? '', q.b ?? '', clamp(+q.noise || 0, 0, 5)),
  crc: (engine, q) => crcLab(q),
  crctrial: (engine, q) => crcTrial(q),
  routes: (engine, q) => ({rounds: bellmanFord(+q.nodes, (q.links || '').split(',').filter(Boolean).map(l => l.split('-').map(Number)), +q.source)}),
  bucket: (engine, q) => {
    const arrivals = numbers(q.arrivals, 20, 1000);
    if (!arrivals.length) fail('Type how many bytes arrive each second, such as 40, 0, 120.');
    return {seconds: leakyBucket(arrivals, number(q, 'size', 10, 10, 1000), number(q, 'rate', 5, 5, 500))};
  },
  sockets: (engine, q) => pretendSockets(q),
};

if (typeof module !== 'undefined') {
  module.exports = {API, SPEED, SimAir, Station, Receiver, encode, modulate, crc16, toWav, fromPcm, makeRecording, readRecording, lossPercent};
} else {
  const engine = new Engine(event => postMessage({event}));
  engine.open('SIM', 'A');
  onmessage = ({data: {id, name, body}}) => {
    if (name === 'events') return postMessage({event: engine.state()});
    try {
      const result = API[name] ? API[name](engine, body) : fail('That address does not exist.');
      postMessage({id, status: 200, result: result ?? {}});
    } catch (e) {
      postMessage({id, status: 400, result: {error: e.message}});
    }
  };
}
