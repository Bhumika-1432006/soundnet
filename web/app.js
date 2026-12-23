'use strict';
const $ = (q, root = document) => root.querySelector(q);
const $$ = (q, root = document) => [...root.querySelectorAll(q)];
const css = getComputedStyle(document.documentElement);
const COLOR = Object.fromEntries(['a', 'b', 'good', 'bad', 'ink', 'soft', 'line', 'sheet']
  .map(k => [k, css.getPropertyValue('--' + k).trim()]));
const CHIRP = 4096, HEADER = 5;
let state = {mode: 'SIM', me: 'A'};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function notice(text) {
  $('#notice span').textContent = text || '';
  $('#notice').hidden = !text;
}
$('#notice button').onclick = () => notice('');

async function api(path, body = {}) {
  let reply;
  try {
    reply = await fetch('/api/' + path, {method: 'POST', headers: {'X-SoundNet': '1'},
      body: ArrayBuffer.isView(body) ? body : new URLSearchParams(body)});
  } catch {
    notice('SoundNet has stopped. Start it again, and this page reconnects by itself.');
    return null;
  }
  if (reply.ok && reply.headers.get('Content-Type') === 'audio/wav') return reply.blob();
  const data = await reply.json().catch(() => ({}));
  if (!reply.ok) {
    notice(data.error || 'That did not work.');
    return null;
  }
  return data;
}

/* ---------- pages ---------- */
const onShow = {both: () => cdma()};          // what each page does when it opens

function showPage() {
  const wanted = location.hash.slice(2), page = $$('main').some(m => m.id === wanted) ? wanted : 'home';
  $$('main').forEach(m => { m.hidden = m.id !== page; });
  $('nav [aria-current]')?.removeAttribute('aria-current');
  const link = $(`nav [data-page=${page}]`);
  link.setAttribute('aria-current', 'page');
  document.title = page === 'home' ? 'SoundNet' : `${link.textContent} - SoundNet`;
  if (page !== 'recordings') player.pause();
  scrollTo(0, 0);
  onShow[page]?.();
}
addEventListener('hashchange', showPage);

/* ---------- the sonogram ---------- */
const BANDS = 96, KEEP = 270, SHOWN = 250 * 1024;
const image = document.createElement('canvas');
image.height = BANDS;
let columns = [], spans = [], letters = [], newest = 0, newestAt = 0;

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const TINT = {A: rgb(COLOR.a), B: rgb(COLOR.b), none: rgb('#5b6783')}, BLANK = rgb(COLOR.sheet);

function drawAir() {
  requestAnimationFrame(drawAir);
  if (!$('#live').hidden) {
    drawSound($('#air'), {columns, spans, letters}, newest + Math.min(60, performance.now() - newestAt) * 48);
  } else if (!$('#recordings').hidden) drawRecording();
}

/** Draws about five seconds of sound that end at sample `right`, with a line at `playhead` if there is one. */
function drawSound(canvas, {columns, spans, letters}, right, playhead) {
  const pen = canvas.getContext('2d'), ratio = devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
  }
  pen.setTransform(ratio, 0, 0, ratio, 0, 0);
  pen.clearRect(0, 0, w, h);
  const top = 34, bottom = h - 40;
  const x = sample => w - (right - sample) / SHOWN * w;

  if (columns.length) {
    image.width = columns.length;
    const ctx = image.getContext('2d'), pixels = ctx.createImageData(columns.length, BANDS);
    columns.forEach((column, c) => {
      const span = spans.find(s => column.i >= s.start && column.i <= s.end);
      const tint = TINT[span?.from] || TINT.none;
      for (let b = 0; b < BANDS; b++) {
        const p = ((BANDS - 1 - b) * columns.length + c) * 4, v = (column.s[b] / 255) ** 1.6;
        for (let k = 0; k < 3; k++) pixels.data[p + k] = BLANK[k] + (tint[k] - BLANK[k]) * v;
        pixels.data[p + 3] = 255;
      }
    });
    ctx.putImageData(pixels, 0, 0);
    const first = x(columns[0].i - 512), last = x(columns.at(-1).i + 512);
    pen.drawImage(image, first, top, last - first, bottom - top);
  }

  pen.font = '15px ' + css.fontFamily;
  pen.textBaseline = 'middle';
  pen.textAlign = 'left';
  for (const s of spans) {
    const from = x(s.start), to = x(Math.min(s.end, right));
    if (to < 0) continue;
    pen.fillStyle = s.ok === false ? COLOR.bad : COLOR[s.from?.toLowerCase()] || COLOR.soft;
    pen.fillRect(from, top - 6, to - from, 3);
    pen.fillText(s.label, Math.max(from, 4), top - 19);
  }
  pen.textAlign = 'center';
  for (const l of letters) {
    const at = x(l.i + l.n / 2);
    if (at < -20 || !l.text) continue;
    pen.font = (l.data ? `600 ${Math.min(19, l.n / SHOWN * w * 1.5)}px ` : "13px ") + css.fontFamily;
    pen.fillStyle = l.span.ok === false ? COLOR.bad : l.data ? COLOR[l.span.from?.toLowerCase()] || COLOR.ink : COLOR.soft;
    pen.fillText(l.text, at, bottom + 19);
  }

  pen.font = '14px ' + css.fontFamily;
  pen.textAlign = 'left';
  for (const [text, at] of [['High tones, last 4 bits', .07], ['Low tones, first 4 bits', .53]]) {
    const y = top + (bottom - top) * at, width = pen.measureText(text).width;
    pen.fillStyle = COLOR.sheet + 'd9';
    pen.fillRect(8, y - 11, width + 12, 22);
    pen.fillStyle = COLOR.ink;
    pen.fillText(text, 14, y);
  }
  if (playhead != null) {
    pen.fillStyle = COLOR.ink;
    pen.fillRect(x(playhead) - 1, top - 8, 2, bottom - top + 16);
  }
}

function letterFor(v) {
  return v === 32 ? '␣' : v > 32 && v < 127 ? String.fromCharCode(v) : '•';
}

function spanLabel(p) {
  return !p.ok ? 'Damaged' : p.type === 'DATA' ? `Packet ${p.seq + 1} of ${p.total}` : p.type === 'ACK' ? 'Got it' : 'Send again';
}

function heardByte(m) {
  if (m.k === 0) {
    const from = {1: 'A', 2: 'B'}[m.v & 15];
    const label = {1: 'Packet', 2: 'Got it', 3: 'Send again'}[m.v >> 4] || 'Unclear';
    spans = [...spans.slice(-13), {start: m.i - CHIRP, end: Infinity, from, label, length: 0}];
  }
  const span = spans.at(-1);
  if (!span) return;
  if (m.k === 4) span.length = m.v;
  const data = m.k >= HEADER && m.k < HEADER + span.length;
  const text = data ? letterFor(m.v) : '';
  letters.push({i: m.i, n: m.n, data, text, span});
  if (m.k === 2) letters.push({i: m.i, n: m.n, text: 'header', span});
  if (m.k === HEADER + span.length) letters.push({i: m.i + m.n / 2, n: m.n, text: 'CRC', span});
  letters = letters.slice(-320);
}

/* ---------- packets between A and B ---------- */
let rows = [];
const ladder = $('#ladder');
const local = name => state.mode !== 'PAIR' || state.me === name;

function describe(p) {
  if (p.type === 'ACK') return `Got packet ${p.seq + 1}`;
  if (p.type === 'NAK') return 'That was damaged, send again';
  return `Packet ${p.seq + 1} of ${p.total}: “${p.text}”`;
}

function addRow(packet) {
  const item = el('li'), button = el('button'), what = el('span', 'what'), note = el('span');
  what.append(el('span', '', packet.type ? describe(packet) : 'Something unreadable'), note);
  button.append(what, el('span', 'wire'));
  item.append(button);
  const row = {packet, item, note, status: 'going'};
  button.onclick = () => inspect(row);
  const pinned = ladder.scrollHeight - ladder.scrollTop - ladder.clientHeight < 60;
  ladder.append(item);
  $('#ladder-empty').hidden = true;
  rows.push(row);
  if (rows.length > 120) rows.shift().item.remove();
  setRow(row, 'going', packet.attempt > 1 ? `try ${packet.attempt}` : 'in the air');
  if (pinned) ladder.scrollTop = ladder.scrollHeight;
  return row;
}

function setRow(row, status, note) {
  row.status = status;
  row.item.className = `${status} from-${row.packet.from.toLowerCase()}`;
  row.note.textContent = note;
}

const giveUp = from => rows.filter(r => r.status === 'going' && r.packet.from === from)
  .forEach(r => setRow(r, r.packet.type === 'DATA' ? 'lost' : 'done', r.packet.type === 'DATA' ? 'no reply' : 'sent'));

function sent(m) {
  giveUp(m.from);
  addRow({...m, sentBytes: m.bytes});
}

function heard(m) {
  const span = spans.at(-1);
  if (span) {
    Object.assign(span, {end: m.end, ok: m.ok});
    if (m.ok) span.from = m.from;
    span.label = spanLabel(m);
  }
  const going = rows.filter(r => r.status === 'going');
  if (state.mode === 'PAIR') {
    if (m.ok && m.from === state.me) return;                      // our own voice in our own mic
    const mine = going.find(r => r.packet.type === 'DATA');
    if (m.ok && mine && m.type === 'ACK') setRow(mine, 'ok', 'arrived');
    if (m.ok && mine && m.type === 'NAK') setRow(mine, 'broken', 'damaged');
    if (!m.ok && mine) return;                                    // most likely our own packet
    const row = addRow({...m, from: m.from || (state.me === 'A' ? 'B' : 'A'), heardBytes: m.bytes});
    setRow(row, m.ok ? 'ok' : 'broken', m.ok ? 'arrived' : 'damaged');
    return;
  }
  const row = m.ok ? going.find(r => r.packet.from === m.from && r.packet.type === m.type) : going[0];
  if (!row) return;
  Object.assign(row.packet, {heardBytes: m.bytes, crc: m.crc, sentCrc: m.sentCrc});
  setRow(row, m.ok ? 'ok' : 'broken', m.ok ? 'arrived' : 'damaged');
}

/* ---------- what is inside a packet ---------- */
const hex = (n, digits = 2) => n == null ? '' : n.toString(16).toUpperCase().padStart(digits, '0');

function inspect({packet, status}) {
  const {sentBytes, heardBytes} = packet, known = sentBytes || heardBytes;
  $('#inspector-title').textContent = packet.type ? describe(packet) : 'Damaged packet';
  const verdict = $('#inspector-verdict');
  const [text, tone] = {
    ok: ['It arrived intact.', 'good'],
    broken: ['The receiver found damage, so it threw this packet away.', 'bad'],
    lost: ['Nobody answered in time.', 'bad'],
    done: ['Sent. This device cannot see whether it arrived.', ''],
    going: ['Still in the air.', ''],
  }[status];
  verdict.textContent = text;
  verdict.className = tone;
  const crc = $('#inspector-crc');
  crc.replaceChildren();
  if (packet.crc != null) {
    crc.append(el('span', '', `CRC in the packet: ${hex(packet.sentCrc, 4)}`),
      el('span', packet.crc === packet.sentCrc ? 'good' : 'bad', `CRC worked out by the receiver: ${hex(packet.crc, 4)}`));
  }
  $('#inspector-bytes').replaceChildren(...known.map((byte, k) => {
    const other = heardBytes?.[k], isCrc = k >= known.length - 2;
    const row = el('tr', sentBytes && heardBytes && byte !== other ? 'changed' : '');
    const part = isCrc ? 'CRC' : ['Type and sender', 'Message id', 'Packet number', 'Packets in total', 'Data length'][k] || 'Data';
    const meaning = isCrc ? 'error check'
      : k === 0 ? `${['', 'data', 'got it', 'send again'][byte >> 4] || '?'}, from ${{1: 'A', 2: 'B'}[byte & 15] || '?'}`
      : k === 2 ? `packet ${byte + 1}` : k < HEADER ? String(byte)
      : byte > 32 && byte < 127 ? `“${String.fromCharCode(byte)}”` : byte === 32 ? 'space' : 'part of a character';
    for (const cell of [part, hex(sentBytes?.[k]) || '?', hex(other) || '-', meaning,
      `${1500 + 93.75 * (byte >> 4)} Hz`, `${3000 + 93.75 * (byte & 15)} Hz`]) row.append(el('td', '', cell));
    return row;
  }));
  $('#inspector').showModal();
}

/* ---------- stations ---------- */
const station = name => $(`.station[data-name=${name}]`);

function busy(name, on) {
  $('.send', station(name)).disabled = on;
  $('.stop', station(name)).hidden = !on;
}

$$('.station').forEach(box => {
  const name = box.dataset.name, report = $('.report', box), text = $('textarea', box);
  $('form', box).onsubmit = async event => {
    event.preventDefault();
    busy(name, true);
    report.className = 'report';
    report.textContent = 'Sending…';
    if (await api('send', {from: name, text: text.value})) return;
    busy(name, false);
    report.textContent = '';
  };
  text.onkeydown = event => {
    if (event.key !== 'Enter' || event.shiftKey) return;
    event.preventDefault();
    if (!$('.send', box).disabled) $('form', box).requestSubmit();
  };
  $('.stop', box).onclick = () => {
    report.textContent = 'Stopping after this packet…';
    api('cancel');
  };
});

function finished(m) {
  busy(m.from, false);
  giveUp(m.from);
  const report = $('.report', station(m.from)), again = m.sent - m.packets;
  report.className = 'report ' + (m.ok ? 'ok' : 'bad');
  report.textContent = m.ok
    ? `Delivered in ${m.seconds.toFixed(1)} s, ${(m.bytes / m.seconds).toFixed(1)} bytes a second. `
      + (again ? `${again} ${again === 1 ? 'packet' : 'packets'} sent again.` : 'Nothing had to be sent again.')
    : state.mode === 'SIM' ? 'Not delivered. Lower the noise, move closer or choose the Careful speed, then send it again.'
    : 'Not delivered. Check that the speaker is not muted, turn the volume to about 70%, and use the same speed on both devices. Then send it again.';
}

function incoming(m) {
  const inbox = $('.inbox', station(m.at));
  $('.empty', inbox)?.remove();
  let letter = inbox.firstElementChild;
  if (letter?.dataset.id !== String(m.id)) {
    letter = el('p', 'letter');
    letter.dataset.id = m.id;
    inbox.prepend(letter);
    while (inbox.children.length > 5) inbox.lastElementChild.remove();
  }
  const had = (letter.dataset.had || '').split(',');
  letter.replaceChildren(...m.parts.map((part, i) =>
    part == null ? el('span', 'gap') : el('span', had.includes(String(i)) ? '' : 'new', part)));
  letter.dataset.had = m.parts.flatMap((part, i) => part == null ? [] : [i]).join(',');
}

/* ---------- settings ---------- */
const OUT = {
  noise: () => state.noise === 0 ? 'none' : `${Math.abs(state.noiseDb).toFixed(0)} dB ${state.noiseDb < 0 ? 'below' : 'above'} signal`,
  echo: () => `${state.echo}%`,
  distance: () => state.distance < 100 ? `${state.distance} cm` : `${(state.distance / 100).toFixed(1)} m`,
  size: () => state.size,
};

let first = true;

function applyState(m) {
  if (first && m.mode !== 'SIM') api('mode', {mode: 'SIM', me: 'A'});      // reloading the page closed the microphone
  first = false;
  const changedMode = m.mode !== state.mode || m.me !== state.me;
  state = m;
  $('#mode').value = m.mode === 'PAIR' ? 'PAIR-' + m.me : m.mode;
  document.body.classList.toggle('real', m.mode !== 'SIM');
  for (const key in OUT) {
    if (document.activeElement !== $('#' + key)) $('#' + key).value = m[key];
    $(`#${key}-out`).textContent = OUT[key]();
  }
  $('#speed').value = m.speed;
  $$('.station').forEach(box => box.classList.toggle('remote', !local(box.dataset.name)));
  if (changedMode) reset();
}

function reset() {
  columns = []; spans = []; letters = []; rows = [];
  ladder.replaceChildren();
  $('#ladder-empty').hidden = false;
  ['A', 'B'].forEach(name => { busy(name, false); $('.report', station(name)).textContent = ''; });
}

for (const key in OUT) $('#' + key).oninput = event => api('settings', {[key]: event.target.value});
$('#speed').onchange = event => api('settings', {speed: event.target.value});
$('#mode').onchange = async event => {
  const [mode, me = 'A'] = event.target.value.split('-');
  notice('');
  if (mode === 'SIM') closeMic();
  else {
    try {
      await openMic();
    } catch {
      closeMic();
      $('#mode').value = 'SIM';
      notice('Could not open the microphone. Allow it for this page: select the icon beside the web address, then try again.');
      if (state.mode !== 'SIM') api('mode', {mode: 'SIM', me: 'A'});
      return;
    }
  }
  api('mode', {mode, me});
};
$('#clap').onclick = () => api('disturb', {what: 'clap'});
$('#whistle').onclick = () => api('disturb', {what: 'whistle'});

/* ---------- recordings ---------- */
let recording = null, recordingTurn = 0;
const player = $('#rec-audio');
const CLAMP = (v, low, high) => Math.max(low, Math.min(high, v));

async function openRecording(blob, name) {
  const turn = ++recordingTurn;
  notice('');
  let sound;
  try {
    // The browser unpacks WAV, MP3 and M4A, and converts them to 48,000 samples a second.
    sound = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await blob.arrayBuffer());
  } catch {
    return notice(`${name} could not be opened. Use a WAV, MP3 or M4A audio file.`);
  }
  if (sound.duration > 180) return notice('Keep recordings under 3 minutes.');
  const pcm = new Int16Array(sound.length), channels = sound.numberOfChannels;
  for (let c = 0; c < channels; c++) {
    const data = sound.getChannelData(c);
    for (let i = 0; i < pcm.length; i++) pcm[i] += CLAMP(data[i], -1, 1) / channels * 32767;
  }
  const r = await api('decode', pcm);
  if (!r || turn !== recordingTurn) return;

  const letters = [], spans = r.packets.map(p => {
    const span = {start: p.start, end: p.end, from: p.from, ok: p.ok, label: spanLabel(p)};
    p.bytes.forEach((v, k) => {
      const i = p.start + CHIRP + k * r.symbol, data = k >= HEADER && k < p.bytes.length - 2;
      if (i + r.symbol / 2 > p.end) return;                       // read too far, over the next packet
      if (data) letters.push({i, n: r.symbol, data, text: letterFor(v), span});
      if (k === 2) letters.push({i, n: r.symbol, text: 'header', span});
      if (k === p.bytes.length - 2) letters.push({i: i + r.symbol / 2, n: r.symbol, text: 'CRC', span});
    });
    return span;
  });
  if (recording) URL.revokeObjectURL(recording.url);
  recording = {...r, name, spans, letters, url: URL.createObjectURL(blob), shown: null,
    columns: r.columns.map((s, k) => ({i: r.first + k * r.block, s: Uint8Array.from(atob(s), c => c.charCodeAt(0))}))};
  player.src = recording.url;
  $('#rec-name').textContent = name;
  $('#rec-save').href = recording.url;
  $('#rec-save').download = /\.\w+$/.test(name) ? name : 'soundnet-message.wav';
  $('#rec-packets').replaceChildren(...r.packets.map(p => {
    const item = el('li'), button = el('button');
    button.type = 'button';
    button.append(el('span', '', p.ok ? describe(p) : 'Damaged packet'),
      el('span', p.ok ? 'good' : 'bad', p.ok ? 'intact' : 'CRC does not match'));
    button.onclick = () => inspect({packet: {...p, heardBytes: p.bytes}, status: p.ok ? 'ok' : 'broken'});
    item.append(button);
    return item;
  }));
  if (!r.packets.length) $('#rec-packets').append(el('li', 'empty', 'None found.'));
  $('#rec-verdict').textContent = recordingVerdict(r);
  $('#rec-result').hidden = false;
  showHeard(Infinity);
  $('#rec-result').scrollIntoView({behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start'});
}

function recordingVerdict(r) {
  const damaged = r.packets.filter(p => !p.ok).length, speed = SPEEDS[r.speed][0];
  if (!r.packets.length) return 'No SoundNet packets found. If this is a phone recording, hold the phone closer to the speaker and turn off noise reduction.';
  if (!r.messages.length) return 'Every packet was damaged. Record it again with less noise, or at the Careful speed.';
  const gaps = r.messages.some(m => !m.complete);
  return `${speed} speed. ` + (gaps ? 'Some packets never arrived intact. Say the message twice to fill gaps like this.'
    : damaged ? `${damaged} damaged ${damaged === 1 ? 'packet was' : 'packets were'} thrown away, and a repeat filled the gap.`
    : 'Every packet arrived intact.');
}

/** Shows the message as it stands after `sample` samples have been played. */
function showHeard(sample) {
  const ready = recording.packets.filter(p => p.ok && p.type === 'DATA' && p.end <= sample);
  if (recording.shown === ready.length) return;
  recording.shown = ready.length;
  $('#rec-text-out').replaceChildren(...recording.messages.map(m => {
    const got = new Set(ready.filter(p => p.from === m.from && p.id === m.id && p.total === m.parts.length).map(p => p.seq));
    const letter = el('p', 'letter');
    letter.append(...m.parts.map((part, i) => got.has(i) ? el('span', '', part) : el('span', 'gap')));
    return letter;
  }));
}

function drawRecording() {
  if (!recording) return;
  const at = player.currentTime * 48000, resting = at === 0 || player.ended;
  const right = CLAMP(at + SHOWN / 2, SHOWN, Math.max(SHOWN, recording.samples));
  const near = list => list.filter(v => v.i > right - SHOWN - 8192 && v.i < right + 8192);
  drawSound($('#rec-air'), {columns: near(recording.columns), spans: recording.spans, letters: near(recording.letters)}, right, at);
  showHeard(resting ? Infinity : at);
  $$('#rec-packets li').forEach((item, i) => {
    const p = recording.packets[i];
    item.classList.toggle('now', !resting && !!p && at >= p.start && at < p.end);
  });
}

$('#rec-form').onsubmit = async event => {
  event.preventDefault();
  const button = $('.send', event.target);
  button.disabled = true;
  const wav = await api('record', {text: $('#rec-text').value, speed: $('#rec-speed').value, times: $('#rec-times').value,
    noise: $('#rec-noise').value, clap: $('#rec-clap').checked});
  if (wav) await openRecording(wav, 'Your recording');
  button.disabled = false;
};
$('#rec-file').onchange = event => {
  const file = event.target.files[0];
  if (file) openRecording(file, file.name);
  event.target.value = '';
};
const drop = $('#rec-drop');
drop.ondragover = event => { event.preventDefault(); drop.classList.add('over'); };
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = event => {
  event.preventDefault();
  drop.classList.remove('over');
  const file = event.dataTransfer.files[0];
  if (file) openRecording(file, file.name);
};
$$('.samples button').forEach(button => button.onclick = async () => {
  const reply = await fetch(button.dataset.file).catch(() => null);
  if (!reply?.ok) return notice('That sample could not be loaded.');
  openRecording(await reply.blob(), button.dataset.file);
});

/* ---------- two at once ---------- */
function svg(tag, attributes, text) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const k in attributes) node.setAttribute(k, attributes[k]);
  if (text != null) node.textContent = text;
  return node;
}

function steps(values, range, color) {
  const box = svg('svg', {viewBox: '0 0 640 76', preserveAspectRatio: 'none', 'aria-hidden': 'true'});
  const thin = {stroke: COLOR.line, 'vector-effect': 'non-scaling-stroke'};
  const w = 640 / values.length, y = v => 38 - Math.max(-1, Math.min(1, v / range)) * 34;
  for (let bit = 1; bit < 8; bit++) box.append(svg('line', {x1: bit * 80, x2: bit * 80, y1: 0, y2: 76, ...thin}));
  box.append(svg('line', {x1: 0, x2: 640, y1: 38, y2: 38, ...thin}));
  box.append(svg('path', {d: values.map((v, i) => `${i ? 'L' : 'M'}${i * w} ${y(v)}H${(i + 1) * w}`).join(''),
    fill: 'none', stroke: color, 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke'}));
  return box;
}

let cdmaTurn = 0;
async function cdma() {
  const a = $('#cdma-a').value, b = $('#cdma-b').value, noise = $('#cdma-noise').value / 10, turn = ++cdmaTurn;
  $('#cdma-noise-out').textContent = noise ? `${noise.toFixed(1)}× one sender` : 'none';
  const r = await api('cdma', {a, b, noise});
  if (!r || turn !== cdmaTurn) return;
  const picker = $('#cdma-letter'), count = r.outA.length / 8, chosen = Math.min(picker.value || 0, count - 1);
  picker.replaceChildren(...Array.from({length: count}, (_, i) => new Option(`${i + 1}: ${a[i] ?? '-'} and ${b[i] ?? '-'}`, i)));
  picker.value = chosen;
  const chips = list => list.slice(chosen * 64, chosen * 64 + 64), bits = list => list.slice(chosen * 8, chosen * 8 + 8);
  const track = (title, note, values, range, color, said) => {
    const row = el('div', 'track'), head = el('div');
    head.append(el('strong', '', title), el('p', '', note));
    row.append(head, steps(values, range, color), el('div', 'said', said));
    return row;
  };
  $('#cdma').replaceChildren(
    track('A sends', 'Bits times code + − + − + − + −', chips(r.a), 2.4, COLOR.a, ''),
    track('B sends', 'Bits times code + + − − + + − −', chips(r.b), 2.4, COLOR.b, ''),
    track('In the air', 'Both added together, plus noise', chips(r.mix), 2.4, COLOR.ink, ''),
    track("Listen with A's code", 'Above the line is 1, below is 0', bits(r.outA), 1.4, COLOR.a, r.textA),
    track("Listen with B's code", 'Above the line is 1, below is 0', bits(r.outB), 1.4, COLOR.b, r.textB),
    track('Listen with a wrong code', 'Without noise this is exactly flat', bits(r.outWrong), 1.4, COLOR.soft, 'No message'));
}
['#cdma-a', '#cdma-b', '#cdma-noise', '#cdma-letter'].forEach(q => $(q).oninput = cdma);
$('#cdma-form').onsubmit = event => event.preventDefault();

/* ---------- measure ---------- */
const SPEEDS = {CAREFUL: ['Careful', COLOR.a], NORMAL: ['Normal', COLOR.good], FAST: ['Fast', COLOR.b]};
let points = [];

function chart() {
  const box = svg('svg', {viewBox: '0 0 920 400', role: 'img', 'aria-label': 'Packets lost against noise, for three speeds'});
  const x = db => 60 + (db - 4) / 20 * 740, y = loss => 340 - loss / 100 * 300;
  for (let loss = 0; loss <= 100; loss += 25) {
    box.append(svg('line', {x1: 60, x2: 800, y1: y(loss), y2: y(loss), stroke: COLOR.line}),
      svg('text', {x: 50, y: y(loss) + 5, 'text-anchor': 'end'}, `${loss}%`));
  }
  for (let db = 4; db <= 24; db += 4) box.append(svg('text', {x: x(db), y: 362, 'text-anchor': 'middle'}, `${db} dB`));
  box.append(svg('text', {x: 430, y: 390, 'text-anchor': 'middle'}, 'How much louder the noise is than the signal'),
    svg('text', {x: 60, y: 18}, 'Packets lost'));
  const keys = Object.keys(SPEEDS);
  keys.forEach((speed, k) => {
    const [name, color] = SPEEDS[speed], own = points.filter(p => p.speed === speed);
    box.append(svg('line', {x1: 818, x2: 838, y1: 40 + k * 24, y2: 40 + k * 24, stroke: color, 'stroke-width': 3}),
      svg('text', {x: 846, y: 45 + k * 24}, name));
    if (!own.length) return;
    box.append(svg('path', {d: own.map((p, i) => `${i ? 'L' : 'M'}${x(p.db)} ${y(p.loss)}`).join(''),
      fill: 'none', stroke: color, 'stroke-width': 2.5}));
    own.forEach(p => {
      const dot = svg('circle', {cx: x(p.db), cy: y(p.loss), r: 5, fill: color, stroke: COLOR.sheet, 'stroke-width': 2});
      dot.append(svg('title', {}, `${name}, ${p.db} dB: ${p.loss.toFixed(0)}% lost`));
      box.append(dot);
    });
  });
  $('#chart').replaceChildren(box);
  if (!points.length) return;
  const table = el('table'), head = el('tr');
  head.append(el('th', '', 'Noise above signal'), ...keys.map(s => el('th', '', SPEEDS[s][0])));
  table.append(head, ...[...new Set(points.map(p => p.db))].map(db => {
    const row = el('tr');
    row.append(el('td', '', `${db} dB`), ...keys.map(s => {
      const p = points.find(q => q.db === db && q.speed === s);
      return el('td', '', p ? `${p.loss.toFixed(0)}% lost` : '');
    }));
    return row;
  }));
  $('#chart-table').replaceChildren(table);
}

function measured(m) {
  $('#run-measure').disabled = !m.finished;
  if (m.finished) {
    $('#chart-note').textContent = document.body.classList.contains('online') ? 'Finished.' : 'Finished. Saved to results/noise-experiment.csv.';
    return;
  }
  points.push(m);
  chart();
}
$('#run-measure').onclick = async event => {
  const button = event.target;
  button.disabled = true;
  points = [];
  $('#chart-note').textContent = 'Running…';
  if (!await api('measure')) button.disabled = false;
};

/* ---------- live connection ---------- */
const HANDLERS = {state: applyState, byte: heardByte, rx: heard, tx: sent, message: incoming, done: finished,
  measure: measured, play: playWave, error: m => notice(m.text)};
const source = new EventSource('/events');
source.onmessage = ({data}) => {
  const m = JSON.parse(data);
  if (m.e !== 'air') return HANDLERS[m.e]?.(m);
  if (m.i < newest) { columns = []; spans = []; letters = []; }
  columns.push({i: m.i, s: Uint8Array.from(atob(m.s), c => c.charCodeAt(0))});
  if (columns.length > KEEP) columns.shift();
  newest = m.i;
  newestAt = performance.now();
};
source.onerror = () => notice('SoundNet has stopped. Start it again, and this page reconnects by itself.');
source.onopen = () => { if ($('#notice span').textContent.startsWith('SoundNet has stopped')) notice(''); };

chart();
requestAnimationFrame(drawAir);
