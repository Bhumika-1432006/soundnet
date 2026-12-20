'use strict';
/* The home page and the practice pages. Uses the helpers from app.js. */
{
const NAMES = 'ABCDEFGHIJKL';
const bytesOf = text => [...new TextEncoder().encode(text)];
const lowTone = b => 1500 + 187.5 * (b >> 4), highTone = b => 4687.5 + 187.5 * (b & 15);
const charOf = b => b === 32 ? '␣' : b > 32 && b < 127 ? String.fromCharCode(b) : '•';
const bits = (n, width) => n.toString(2).padStart(width, '0');
const tidy = n => n == null ? '∞' : String(Math.round(n * 10) / 10);

function table(head, rows) {
  const t = el('table'), thead = el('thead'), body = el('tbody'), top = el('tr');
  top.append(...head.map(h => el('th', '', h)));
  thead.append(top);
  body.append(...rows.map(cells => {
    const row = el('tr');
    row.append(...cells.map(c => c instanceof Node ? c : el('td', '', c)));
    return row;
  }));
  t.append(thead, body);
  return t;
}

/* ---------- sound in the browser ---------- */
let audio = null, playing = null;

/** Plays bytes as tone pairs. Calls step(k) as tone k begins and step(-1) at the end. */
function playTones(bytes, seconds, chirp, step) {
  playing?.();
  audio ??= new AudioContext();
  audio.resume();
  const out = audio.createGain(), nodes = [], began = audio.currentTime + .06, first = began + (chirp ? .085 : 0);
  out.gain.value = .12;
  out.connect(audio.destination);
  const tone = (from, to, at, length) => {
    const o = audio.createOscillator(), g = audio.createGain(), edge = Math.min(.006, length / 6);
    o.frequency.setValueAtTime(from, at);
    if (to !== from) o.frequency.linearRampToValueAtTime(to, at + length);
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(1, at + edge);
    g.gain.setValueAtTime(1, at + length - edge);
    g.gain.linearRampToValueAtTime(0, at + length);
    o.connect(g).connect(out);
    o.start(at);
    o.stop(at + length);
    nodes.push(o);
  };
  if (chirp) tone(1500, 7500, began, .085);
  bytes.forEach((b, k) => {
    const at = first + k * seconds;
    tone(lowTone(b), lowTone(b), at, seconds);
    tone(highTone(b), highTone(b), at, seconds);
  });
  let last = null;
  const timer = setInterval(() => {
    const k = Math.floor((audio.currentTime - first) / seconds);
    if (k >= bytes.length) return stop();
    if (k >= 0 && k !== last) step(last = k);
  }, 15);
  function stop() {
    clearInterval(timer);
    nodes.forEach(n => { try { n.stop(); } catch { /* already over */ } });
    out.disconnect();
    playing = null;
    step(-1);
  }
  playing = stop;
}
addEventListener('hashchange', () => playing?.());

/* ---------- home ---------- */
function drawScore() {
  const bytes = bytesOf($('#home-text').value), n = Math.max(bytes.length, 8), w = 1200 / n;
  const y = hz => 250 - (hz - 1500) / 6000 * 240;
  const box = svg('svg', {viewBox: '0 0 1200 260', preserveAspectRatio: 'none', 'aria-hidden': 'true'});
  bytes.forEach((b, k) => {
    const g = svg('g', {});
    for (const [hz, color] of [[lowTone(b), COLOR.a], [highTone(b), COLOR.b]]) {
      g.append(svg('line', {x1: k * w + w * .1, x2: k * w + w * .9, y1: y(hz), y2: y(hz), stroke: color, 'stroke-width': 9}));
    }
    box.append(g);
  });
  // The letters are ordinary text, so stretching the picture does not stretch them.
  const row = el('div', 'letters');
  row.style.gridTemplateColumns = `repeat(${n}, 1fr)`;
  row.append(...bytes.map(b => el('span', '', charOf(b))));
  $('#home-tones').replaceChildren(box, row);
}
$('#home-text').oninput = () => { playing?.(); drawScore(); };
$('#home-play').onclick = () => {
  if (playing) return playing();
  const bytes = bytesOf($('#home-text').value);
  if (!bytes.length) return notice('Type a message first.');
  $('#home-play').textContent = 'Stop';
  playTones(bytes, .12, true, k => {
    const box = $('#home-tones svg');
    box.classList.toggle('playing', k >= 0);
    $$('g', box).forEach((g, i) => g.classList.toggle('on', i === k));
    if (k < 0) $('#home-play').textContent = 'Hear it';
  });
};
$('#home-form').onsubmit = event => {
  event.preventDefault();
  const text = $('#home-text').value;
  if (!text.trim()) return notice('Type a message first.');
  location.hash = '#/live';
  const box = station(local('A') ? 'A' : 'B');
  $('textarea', box).value = text;
  if (!$('.send', box).disabled) $('form', box).requestSubmit();
};
onShow.home = drawScore;

/* ---------- tones ---------- */
let chosen = 0, message = [], toneByte = 0;

function drawTones() {
  message = bytesOf($('#tone-text').value);
  chosen = Math.min(chosen, Math.max(0, message.length - 1));
  $('#tone-letters').replaceChildren(...message.map((b, k) => {
    const key = el('button', '', charOf(b));
    key.type = 'button';
    key.setAttribute('aria-pressed', k === chosen);
    key.onclick = () => { chosen = k; drawTones(); $$('#tone-letters button')[k].focus(); };
    return key;
  }));
  showTone(message[chosen] ?? 0);
}

function showTone(b) {
  toneByte = b;
  const fact = (name, ...value) => {
    const box = el('div'), v = el('b');
    v.append(...value);
    box.append(el('span', '', name), v);
    return box;
  };
  $('#tone-facts').replaceChildren(fact('Letter', charOf(b)), fact('Number', String(b)),
    fact('Bits', el('i', 'low', bits(b >> 4, 4)), ' ', el('i', 'high', bits(b & 15, 4))),
    fact('Low tone', el('i', 'low', `${lowTone(b)} Hz`)), fact('High tone', el('i', 'high', `${highTone(b)} Hz`)));
  for (const [id, now, base] of [['#tone-low', b >> 4, 1500], ['#tone-high', b & 15, 4687.5]]) {
    $(id).replaceChildren(...Array.from({length: 16}, (_, n) => {
      const key = el('button', '', bits(n, 4));
      key.type = 'button';
      key.append(el('small', '', Math.round(base + 187.5 * n)));
      key.setAttribute('aria-pressed', n === now);
      key.onclick = () => {
        showTone(id === '#tone-low' ? n << 4 | toneByte & 15 : toneByte & 240 | n);
        $$('#tone-letters button').forEach(k => k.setAttribute('aria-pressed', false));
        $$('button', $(id))[n].focus();
        playTones([toneByte], .35, false, () => {});
      };
      return key;
    }));
  }
  const line = Array.from({length: 1201}, (_, i) => {
    const t = i / 1200 * .008;
    const v = (Math.sin(2 * Math.PI * lowTone(b) * t) + Math.sin(2 * Math.PI * highTone(b) * t)) / 2;
    return `${i ? 'L' : 'M'}${i} ${(65 - v * 58).toFixed(1)}`;
  });
  const box = svg('svg', {viewBox: '0 0 1200 130', preserveAspectRatio: 'none', 'aria-hidden': 'true'});
  box.append(svg('path', {d: line.join(''), fill: 'none', stroke: COLOR.ink, 'stroke-width': 1.5, 'vector-effect': 'non-scaling-stroke'}));
  $('#tone-wave').replaceChildren(box);
}
$('#tone-text').oninput = () => { playing?.(); drawTones(); };
$('#tone-form').onsubmit = event => event.preventDefault();
$('#tone-one').onclick = () => playTones([toneByte], .6, false, () => {});
$('#tone-all').onclick = () => {
  if (playing) return playing();
  if (!message.length) return notice('Type a message first.');
  $('#tone-all').textContent = 'Stop';
  playTones(message, .45, false, k => {
    if (k < 0) $('#tone-all').textContent = 'Play the message slowly';
    else { chosen = k; drawTones(); }
  });
};
onShow.tones = drawTones;

/* ---------- error check ---------- */
let flips = new Set(), crcTurn = 0;
const bitCount = () => (bytesOf($('#crc-text').value).length + 2) * 8;
const flip = at => { if (!flips.delete(at)) flips.add(at); drawCrc(); };

async function drawCrc() {
  const turn = ++crcTurn, text = $('#crc-text').value, verdict = $('#crc-verdict');
  if (!text) {
    $('#crc-bits').replaceChildren();
    $('#crc-working').replaceChildren();
    verdict.className = 'verdict';
    verdict.textContent = 'Type a message to begin.';
    return;
  }
  const r = await api('crc', {text, flips: [...flips].join()});
  if (!r || turn !== crcTurn) return;
  const focused = document.activeElement?.dataset.bit;
  $('#crc-bits').replaceChildren(...r.heard.map((b, i) => {
    const check = i >= r.heard.length - 2, box = el('div', check ? 'octet check' : 'octet'), row = el('div');
    for (let bit = 0; bit < 8; bit++) {
      const at = i * 8 + bit, value = b >> 7 - bit & 1, key = el('button', flips.has(at) ? 'flipped' : '', value);
      key.type = 'button';
      key.dataset.bit = at;
      key.setAttribute('aria-label', `Bit ${at + 1}, ${value}${flips.has(at) ? ', flipped' : ''}`);
      key.onclick = () => flip(at);
      row.append(key);
    }
    box.append(el('span', '', check ? 'CRC' : charOf(b)), row);
    return box;
  }));
  if (focused) $(`[data-bit="${focused}"]`)?.focus();
  const same = r.crc === r.sentCrc;
  verdict.className = 'verdict ' + (same && !flips.size ? 'good' : 'bad');
  verdict.textContent = !same
    ? `Caught. The packet says ${hex(r.sentCrc, 4)} but the receiver gets ${hex(r.crc, 4)}, so it asks for the packet again.`
    : flips.size ? 'You fooled it. The packet is damaged, but the CRC still matches.'
    : `No damage. The receiver also gets ${hex(r.crc, 4)}, so it accepts the packet.`;
  $('#crc-working').replaceChildren(table(['Byte', 'Value', 'Remainder after it'], [['Start', '', 'FFFF'],
    ...r.working.map((v, i) => [charOf(r.heard[i]), hex(r.heard[i]), hex(v, 4)])]));
}
$('#crc-text').oninput = () => { flips.clear(); drawCrc(); };
$('#crc-form').onsubmit = event => event.preventDefault();
$('#crc-one').onclick = () => flip(Math.floor(Math.random() * bitCount()));
$('#crc-burst').onclick = () => {
  const from = Math.floor(Math.random() * (bitCount() - 15));
  flips = new Set([from, from + 15]);
  for (let k = 1; k < 15; k++) if (Math.random() < .5) flips.add(from + k);
  drawCrc();
};
$('#crc-reset').onclick = () => { flips.clear(); drawCrc(); };
$('#crc-trial').onclick = async event => {
  const button = event.target;
  button.disabled = true;
  const r = await api('crctrial', {text: $('#crc-text').value});
  button.disabled = false;
  if (r) $('#crc-trial-out').textContent = `${r.missed} of ${r.trials.toLocaleString('en')} random packets passed. The theory says about ${Math.round(r.trials / 65536)}.`;
};
onShow.crc = drawCrc;

/* ---------- routes ---------- */
const HALL = [[90, 280], [290, 100], [320, 440], [500, 260], [700, 90], [690, 450], [910, 270]];
let spots, cut, links = [], rounds = [], roundAt = 0, routeTurn = 0, dragging = null;
const map = $('#route-map');
const fromNode = () => +$('#route-from').value, toNode = () => +$('#route-to').value;

function resetHall() {
  spots = HALL.map(p => [...p]);
  cut = new Set();
}
resetHall();
for (const id of ['#route-from', '#route-to']) {
  $(id).append(...HALL.map((_, i) => new Option(`Laptop ${NAMES[i]}`, i)));
  $(id).onchange = () => solveRoutes();
}
$('#route-to').value = HALL.length - 1;

/** @param keep stay on the same round if it still exists, instead of jumping to the last */
async function solveRoutes(keep = false) {
  const turn = ++routeTurn, range = $('#route-range').value / 10;
  $('#route-range-out').textContent = `${range.toFixed(1)} m`;
  links = [];
  for (let a = 0; a < spots.length; a++) for (let b = a + 1; b < spots.length; b++) {
    const d = Math.hypot(spots[a][0] - spots[b][0], spots[a][1] - spots[b][1]) / 100;
    if (d <= range) links.push({a, b, cost: Math.max(.1, Math.round(d * d * 10) / 10), cut: cut.has(`${a}-${b}`)});
  }
  drawMap();
  const r = await api('routes', {nodes: spots.length, source: fromNode(),
    links: links.filter(l => !l.cut).map(l => `${l.a}-${l.b}-${l.cost}`).join()});
  if (!r || turn !== routeTurn) return;
  const wasLast = roundAt >= rounds.length - 1;
  rounds = r.rounds;
  roundAt = keep && !wasLast ? Math.min(roundAt, rounds.length - 1) : rounds.length - 1;
  drawRoutes();
}

/** The best route known in the round being shown, or null. */
function routePath() {
  const from = fromNode(), path = [toNode()], shown = rounds[roundAt];
  if (!shown || shown.cost[path[0]] == null) return null;
  while (path[0] !== from && path.length <= spots.length) path.unshift(shown.from[path[0]]);
  return path;
}

function drawMap() {
  const focused = document.activeElement?.dataset?.key, path = routePath() || [];
  const onPath = l => path.some((n, i) => i && (n === l.a && path[i - 1] === l.b || n === l.b && path[i - 1] === l.a));
  map.replaceChildren(...links.map(l => {
    const [x1, y1] = spots[l.a], [x2, y2] = spots[l.b], key = `${l.a}-${l.b}`;
    const g = svg('g', {class: 'link' + (l.cut ? ' cut' : onPath(l) ? ' used' : ''), tabindex: 0, role: 'button', 'data-key': key,
      'aria-label': `Link ${NAMES[l.a]} to ${NAMES[l.b]}, ${l.cut ? 'cut' : 'cost ' + l.cost}`});
    g.append(svg('line', {x1, y1, x2, y2}), svg('line', {x1, y1, x2, y2}),
      svg('text', {x: x1 + (x2 - x1) * .4, y: y1 + (y2 - y1) * .4 + 6}, l.cut ? 'cut' : tidy(l.cost)));
    const toggle = () => { if (!cut.delete(key)) cut.add(key); solveRoutes(); };
    g.onclick = toggle;
    g.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } };
    return g;
  }), ...spots.map(([x, y], i) => {
    const g = svg('g', {class: i === fromNode() || i === toNode() ? 'node end' : 'node', transform: `translate(${x} ${y})`,
      tabindex: 0, role: 'button', 'data-key': `n${i}`, 'aria-label': `Laptop ${NAMES[i]}. Use the arrow keys to move it.`});
    g.append(svg('circle', {r: 27}), svg('text', {y: 8}, NAMES[i]));
    g.onpointerdown = e => { e.preventDefault(); dragging = i; map.setPointerCapture(e.pointerId); };
    g.onkeydown = e => {
      const step = {ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20]}[e.key];
      if (!step) return;
      e.preventDefault();
      moveNode(i, spots[i][0] + step[0], spots[i][1] + step[1]);
    };
    return g;
  }));
  if (focused) $(`[data-key="${focused}"]`, map)?.focus();
}

function moveNode(i, x, y) {
  spots[i] = [Math.round(CLAMP(x, 32, 968)), Math.round(CLAMP(y, 32, 528))];
  solveRoutes(true);
}
map.onpointermove = e => {
  if (dragging == null) return;
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(map.getScreenCTM().inverse());
  moveNode(dragging, p.x, p.y);
};
map.onpointerup = map.onpointercancel = () => { dragging = null; };

function drawRoutes() {
  drawMap();
  const last = roundAt === rounds.length - 1, path = routePath(), from = NAMES[fromNode()], to = NAMES[toNode()];
  $('#route-title').textContent = roundAt === 0 ? 'Start' : `Round ${roundAt} of ${rounds.length - 1}`;
  $('#route-said').textContent = from === to ? 'Choose two different laptops.'
    : path ? `${last ? 'Cheapest route' : 'Best so far'}: ${path.map(n => NAMES[n]).join(' to ')}, cost ${tidy(rounds[roundAt].cost[toNode()])}.`
      + (last ? ' Nothing changed in this round, so it stops.' : '')
    : last ? `${to} cannot be reached from ${from}. Increase the range or repair a link.` : `${from} does not know a way to ${to} yet.`;
  const t = table(['Round', ...spots.map((_, i) => NAMES[i])], rounds.slice(0, roundAt + 1).map((r, k) => [String(k),
    ...r.cost.map((c, i) => el('td', k && c !== rounds[k - 1].cost[i] ? 'better' : '', tidy(c) + (r.from[i] >= 0 ? ` (${NAMES[r.from[i]]})` : '')))]));
  $('tbody', t).lastElementChild.className = 'now';
  $('#route-table').replaceChildren(t);
  $('#route-back').disabled = roundAt === 0;
  $('#route-next').textContent = last ? 'Start from round 0' : 'Next round';
}
$('#route-back').onclick = () => { roundAt = Math.max(0, roundAt - 1); drawRoutes(); };
$('#route-next').onclick = () => { if (rounds.length) { roundAt = (roundAt + 1) % rounds.length; drawRoutes(); } };
$('#route-range').oninput = () => solveRoutes();
$('#route-reset').onclick = () => { resetHall(); $('#route-range').value = 46; solveRoutes(); };
$('#route-form').onsubmit = event => event.preventDefault();
onShow.routes = () => solveRoutes();

/* ---------- traffic ---------- */
let flow = [], bucketTurn = 0, pouring = null;

async function solveBucket() {
  const turn = ++bucketTurn, size = +$('#bucket-size').value, rate = +$('#bucket-rate').value;
  stopPouring();
  $('#bucket-size-out').textContent = `${size} bytes`;
  $('#bucket-rate-out').textContent = `${rate} bytes`;
  const r = await api('bucket', {arrivals: $('#bucket-arrivals').value, size, rate});
  if (!r || turn !== bucketTurn) return;
  notice('');
  flow = r.seconds;
  const total = k => flow.reduce((sum, s) => sum + s[k], 0);
  $('#bucket-said').textContent = `${total('sent')} of ${total('arrived')} bytes got through. `
    + (total('dropped') ? `${total('dropped')} overflowed and were lost.` : 'Nothing was lost.')
    + ` Arrivals peaked at ${Math.max(...flow.map(s => s.arrived))} a second, but the output never goes above ${rate}.`;
  const at = $('#bucket-at');
  at.max = flow.length - 1;
  at.value = Math.min(at.value, flow.length - 1);
  $('#bucket-table').replaceChildren(table(['Second', 'Arrived', 'Lost', 'Sent', 'Left in bucket'],
    flow.map((s, i) => [i + 1, s.arrived, s.dropped, s.sent, s.left])));
  drawBucket();
}

function drawBucket() {
  const at = +$('#bucket-at').value, s = flow[at];
  if (!s) return;
  $('#bucket-now').textContent = `Second ${at + 1}: ${s.arrived} in, ${s.sent} out, ${s.dropped} lost`;
  const holder = $('#bucket-drawing');
  if (!holder.firstChild) {
    const d = svg('svg', {viewBox: '0 0 260 320', role: 'img', 'aria-label': 'The bucket, with water for bytes'});
    d.append(svg('rect', {id: 'b-in', y: 0, height: 250, fill: COLOR.a}), svg('rect', {id: 'b-level', x: 52, width: 156, fill: COLOR.a}),
      svg('rect', {id: 'b-out', y: 250, height: 66, fill: COLOR.good}),
      svg('rect', {id: 'b-left', x: 32, y: 56, height: 240, fill: COLOR.bad}), svg('rect', {id: 'b-right', x: 214, y: 56, height: 240, fill: COLOR.bad}),
      svg('path', {d: 'M50 56V252H116M144 252H210V56', fill: 'none', stroke: COLOR.ink, 'stroke-width': 5}));
    holder.append(d);
  }
  const set = (id, values) => { for (const k in values) $(id).setAttribute(k, values[k]); };
  const level = (s.left + s.sent) / $('#bucket-size').value * 190;
  const inWidth = s.arrived ? Math.min(44, 4 + s.arrived / 6) : 0, outWidth = s.sent ? 4 + s.sent / $('#bucket-rate').value * 18 : 0;
  const spill = s.dropped ? Math.min(14, 3 + s.dropped / 12) : 0;
  set('#b-in', {x: 130 - inWidth / 2, width: inWidth});
  set('#b-level', {y: 250 - level, height: level});
  set('#b-out', {x: 130 - outWidth / 2, width: outWidth});
  set('#b-left', {x: 46 - spill, width: spill});
  set('#b-right', {width: spill});
  drawFlow(at);
}

function drawFlow(at) {
  const top = Math.max(10, ...flow.map(f => f.arrived)), w = 800 / flow.length, bar = Math.min(34, w * .36), y = v => 210 - v / top * 190;
  const c = svg('svg', {viewBox: '0 0 860 244', role: 'img', 'aria-label': 'Bytes arriving, lost and sent in each second'});
  c.append(svg('rect', {class: 'at', x: 50 + at * w, y: 10, width: w, height: 200}));
  for (const v of [0, top / 2, top]) {
    c.append(svg('line', {x1: 50, x2: 850, y1: y(v), y2: y(v), stroke: COLOR.line}),
      svg('text', {x: 42, y: y(v) + 5, 'text-anchor': 'end'}, Math.round(v)));
  }
  flow.forEach((f, i) => {
    const x = 50 + i * w + w / 2, kept = f.arrived - f.dropped;
    for (const [left, value, base, color, what] of [[x - bar - 1, kept, 0, COLOR.a, 'accepted'],
      [x - bar - 1, f.dropped, kept, COLOR.bad, 'lost'], [x + 1, f.sent, 0, COLOR.good, 'sent']]) {
      if (!value) continue;
      const r = svg('rect', {x: left, y: y(base + value), width: bar, height: y(base) - y(base + value), fill: color});
      r.append(svg('title', {}, `Second ${i + 1}: ${value} bytes ${what}`));
      c.append(r);
    }
    c.append(svg('text', {x, y: 232, 'text-anchor': 'middle'}, i + 1));
  });
  const legend = el('div', 'legend');
  for (const [color, name] of [[COLOR.a, 'Arrived and accepted'], [COLOR.bad, 'Arrived and lost'], [COLOR.good, 'Sent']]) {
    const key = el('span'), dot = el('i');
    dot.style.background = color;
    key.append(dot, name);
    legend.append(key);
  }
  $('#bucket-chart').replaceChildren(legend, c);
}

function stopPouring() {
  clearInterval(pouring);
  pouring = null;
  $('#bucket-play').textContent = 'Play';
}
$('#bucket-play').onclick = () => {
  if (pouring) return stopPouring();
  const at = $('#bucket-at');
  if (+at.value >= flow.length - 1) at.value = 0;
  drawBucket();
  $('#bucket-play').textContent = 'Pause';
  pouring = setInterval(() => {
    if (+at.value >= flow.length - 1 || $('#traffic').hidden) return stopPouring();
    at.value = +at.value + 1;
    drawBucket();
  }, 800);
};
$('#bucket-at').oninput = () => { stopPouring(); drawBucket(); };
$('#bucket-size').oninput = $('#bucket-rate').oninput = $('#bucket-arrivals').onchange = solveBucket;
$('#bucket-form').onsubmit = event => { event.preventDefault(); solveBucket(); };
$$('[data-flow]').forEach(b => b.onclick = () => { $('#bucket-arrivals').value = b.dataset.flow; solveBucket(); });
onShow.traffic = solveBucket;

/* ---------- sockets ---------- */
const showLoss = () => { $('#socket-loss-out').textContent = `${$('#socket-loss').value}%`; };
$('#socket-loss').oninput = showLoss;
onShow.sockets = showLoss;
$('#socket-form').onsubmit = async event => {
  event.preventDefault();
  const button = $('.send', event.target);
  button.disabled = true;
  const r = await api('sockets', {text: $('#socket-text').value, loss: $('#socket-loss').value});
  button.disabled = false;
  if (!r) return;
  notice('');
  $('#socket-out').replaceChildren(...[['TCP', r.tcp], ['UDP', r.udp]].map(([name, trip]) => {
    const box = el('div'), letter = el('p', 'letter'), log = el('ol', 'log');
    letter.append(...trip.parts.map(p => p == null ? el('span', 'gap') : el('span', '', p)));
    log.append(...trip.log.map(line => el('li', line.includes('lost on the way') ? 'bad' : '', line)));
    box.append(el('h3', '', name), letter, log);
    return box;
  }));
};

/* ---------- history ---------- */
let transfers = [], csvUrl = null;

async function loadHistory() {
  const r = await api('history');
  if (!r) return;
  const [head, ...lines] = r.csv.trim().split('\n').map(line => line.trim().split(','));
  transfers = lines.map(line => Object.fromEntries(head.map((h, i) => [h, line[i]])));
  if (csvUrl) URL.revokeObjectURL(csvUrl);
  csvUrl = URL.createObjectURL(new Blob([r.csv], {type: 'text/csv'}));
  $('#history-save').href = csvUrl;
  $('#history-save').hidden = !transfers.length;
  drawHistory();
}

function drawHistory() {
  const real = $('#history-mode').value === 'REAL', own = transfers.filter(t => (t.mode !== 'SIM') === real);
  const said = $('#history-said'), picture = $('#history-chart');
  picture.replaceChildren();
  $('#history-table').replaceChildren();
  if (!own.length) {
    said.textContent = real ? 'No real sound yet. On the Live page, choose a speaker and mic, then send a message.' : 'Nothing yet. Send a message on the Live page.';
    return;
  }
  const good = own.filter(t => t.delivered === 'true');
  said.textContent = `${good.length} of ${own.length} messages delivered.`
    + (good.length ? ` Average speed ${(good.reduce((s, t) => s + t.message_bytes / t.seconds, 0) / good.length).toFixed(1)} bytes a second.` : '');
  const groups = [...new Set(own.map(t => +t.distance_cm))].sort((a, b) => a - b).map(d => {
    const there = own.filter(t => +t.distance_cm === d), sum = k => there.reduce((s, t) => s + +t[k], 0);
    return {d, n: there.length, tries: sum('packets_sent') / Math.max(1, sum('packets'))};
  });
  picture.append(groups.length > 1 ? triesChart(groups) : el('p', 'empty', 'Send messages at two or more distances to get a graph.'));
  $('#history-table').append(table(['When', 'Speed', 'Distance', 'Bytes', 'Packets', 'Times sent', 'Seconds', 'Result'],
    own.slice(-50).reverse().map(t => [t.time.replace('T', ' '), SPEEDS[t.speed]?.[0] ?? t.speed, `${t.distance_cm} cm`, t.message_bytes,
      t.packets, t.packets_sent, t.seconds, t.delivered === 'true' ? el('td', 'good', 'Delivered') : el('td', 'bad', 'Not delivered')])));
}

function triesChart(groups) {
  const top = Math.max(2, ...groups.map(g => g.tries)), far = groups.at(-1).d, x = d => 60 + d / far * 760, y = v => 220 - v / top * 190;
  const c = svg('svg', {viewBox: '0 0 860 290', role: 'img', 'aria-label': 'Tries per packet against distance'});
  for (const v of [0, top / 2, top]) {
    c.append(svg('line', {x1: 60, x2: 830, y1: y(v), y2: y(v), stroke: COLOR.line}), svg('text', {x: 50, y: y(v) + 5, 'text-anchor': 'end'}, tidy(v)));
  }
  c.append(svg('text', {x: 60, y: 14}, 'Tries per packet (1 means nothing was sent again)'),
    svg('text', {x: 445, y: 276, 'text-anchor': 'middle'}, 'Distance in cm'),
    svg('path', {d: groups.map((g, i) => `${i ? 'L' : 'M'}${x(g.d)} ${y(g.tries)}`).join(''), fill: 'none', stroke: COLOR.a, 'stroke-width': 2.5}));
  for (const g of groups) {
    const dot = svg('circle', {cx: x(g.d), cy: y(g.tries), r: 6, fill: COLOR.a});
    dot.append(svg('title', {}, `${g.d} cm: ${g.tries.toFixed(2)} tries per packet, ${g.n} messages`));
    c.append(dot, svg('text', {x: x(g.d), y: 244, 'text-anchor': 'middle'}, g.d));
  }
  return c;
}
$('#history-mode').onchange = drawHistory;
$('#history-refresh').onclick = loadHistory;
$('#history-form').onsubmit = event => event.preventDefault();
onShow.history = loadHistory;

/* ---------- viva: the first answer is the right one; they are shuffled on screen ---------- */
const QUESTIONS = [
  ['How does one letter become sound?', ['Two tones at once, 4 bits each', 'One tone for each bit', 'A recording of the letter'], 'A letter is 8 bits. The first 4 pick one of 16 low tones and the last 4 pick one of 16 high tones. This is frequency shift keying.'],
  ['How does the receiver find where a packet starts?', ['It looks for a rising chirp', 'It uses the clock', 'It waits for silence'], 'Every packet starts with a chirp from 1500 to 7500 Hz. The receiver slides a copy of it along the sound and looks for a strong match, called cross-correlation.'],
  ['What does CRC do when a packet is damaged?', ['It detects the damage but cannot repair it', 'It repairs the damaged bits', 'It stops the damage happening'], 'CRC only detects errors. The packet is thrown away and sent again.'],
  ['Which generator does CRC-CCITT use?', ['x¹⁶ + x¹² + x⁵ + 1', 'x¹⁶ + x¹⁵ + x² + 1', 'x⁸ + x² + x + 1'], 'In hex that is 0x1021. SoundNet starts the remainder at 0xFFFF.'],
  ['How long a burst does a 16-bit CRC always catch?', ['Up to 16 bits', 'Up to 32 bits', 'Any length'], 'It catches every burst up to 16 bits. Heavier random damage slips through about once in 65,536 times.'],
  ['Which flow control does SoundNet use?', ['Stop-and-wait', 'Go-Back-N', 'Selective repeat'], 'It sends one packet, then waits for an answer. Sound is shared, so a window would mostly cause collisions.'],
  ['The ACK gets lost. What happens?', ['The sender times out and sends the packet again', 'The message is lost', 'The receiver sends the data back'], 'The receiver sees a packet number it already has, keeps only one copy, and repeats the ACK.'],
  ['Why does each packet need a number?', ['To spot repeats and put parts in order', 'To make the CRC stronger', 'To choose the tone'], 'Without numbers, a resent packet would look like new data.'],
  ['Both laptops talk at once and collide. Then what?', ['Each waits a random time, from a range that grows', 'Both resend at once', 'The louder laptop always wins'], 'This is backoff, as in Ethernet. The range of the random wait doubles after each failed try, up to 2 seconds.'],
  ['What does Bellman-Ford do in each round?', ['Checks every link for a cheaper route', 'Picks the nearest unvisited node', 'Sends a packet down every path'], 'Picking the nearest unvisited node is Dijkstra. Bellman-Ford checks all links and repeats until nothing changes.'],
  ['For n nodes, how many rounds can Bellman-Ford need to find every cost?', ['n − 1', 'n²', 'Always exactly 2'], 'A shortest path has at most n − 1 links. If one more round still improves something, there is a negative loop.'],
  ['What does a leaky bucket do to a burst?', ['Sends it out at a steady rate', 'Sends it out faster', 'Compresses it'], 'Traffic waits in the bucket and leaves at a fixed rate. If the bucket is full, the extra is dropped.'],
  ['How is a token bucket different from a leaky bucket?', ['It lets saved-up tokens send a burst', 'It never drops anything', 'It only works with UDP'], 'A leaky bucket sends at a fixed rate. A token bucket saves tokens while idle, so short bursts are allowed.'],
  ['What does TCP do before sending data?', ['A three-way handshake', 'A CRC check', 'A broadcast'], 'SYN, SYN-ACK, ACK. UDP sends straight away without any connection.'],
  ['Why use UDP if it can lose data?', ['There is no waiting for resends', 'It is more secure', 'It always arrives in order'], 'In a call, a late sound is useless, so it is better to skip it than to wait for it.'],
  ['Why can two CDMA senders talk at the same time?', ['Their codes are orthogonal', 'They use different frequencies', 'They take turns very quickly'], 'Multiply two orthogonal codes and add up the result, and you get 0. So each receiver cancels the other sender.'],
  ['Which OSI layers does SoundNet build?', ['Physical, data link and part of transport', 'Only the application layer', 'All seven'], 'Tones are physical. Framing, CRC and resending are data link. Splitting and rejoining a message is transport work.'],
  ['Why does a slower speed survive more noise?', ['Longer tones collect more signal energy', 'Slower tones are louder', 'Noise stops when you slow down'], 'Noise averages out over a longer tone while the signal adds up.'],
];
const shuffled = list => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};
let quiz = null;

function startQuiz(questions) {
  quiz = {list: shuffled(questions), at: 0, missed: []};
  ask();
}

function ask() {
  const {list, at, missed} = quiz, box = $('#quiz');
  if (at === list.length) return showScore(box, list, missed);
  const [question, answers, why] = list[at];
  const choices = shuffled(answers).map(text => {
    const b = el('button', 'choice', text);
    b.type = 'button';
    b.onclick = () => {
      const right = text === answers[0];
      if (!right) { missed.push(list[at]); b.classList.add('wrong'); }
      choices.forEach(c => { c.disabled = true; c.classList.toggle('right', c.textContent === answers[0]); });
      const next = el('button', 'send', at + 1 === list.length ? 'See your score' : 'Next question'), told = el('div');
      next.onclick = () => { quiz.at++; ask(); };
      told.setAttribute('role', 'status');
      told.append(el('p', 'why', (right ? 'Right. ' : 'Not quite. ') + why), next);
      box.append(told);
      next.focus();
    };
    return b;
  });
  box.replaceChildren(el('p', 'empty', `Question ${at + 1} of ${list.length}, ${at - missed.length} right so far`), el('h3', '', question), ...choices);
}

function showScore(box, list, missed) {
  const row = el('div', 'row'), again = el('button', missed.length ? 'stop' : 'send', 'Start again');
  again.onclick = () => startQuiz(QUESTIONS);
  box.replaceChildren(el('h3', '', `${list.length - missed.length} of ${list.length} right`),
    el('p', 'why', missed.length ? 'Read these again before your viva:' : 'Every answer was right. Now practise saying the reasons out loud.'));
  if (missed.length) {
    const review = el('ul'), only = el('button', 'send', 'Practise the ones you missed');
    review.append(...missed.map(m => el('li', '', `${m[0]} ${m[1][0]}.`)));
    only.onclick = () => startQuiz(missed);
    row.append(only);
    box.append(review);
  }
  row.append(again);
  box.append(row);
}
onShow.viva = () => { if (!quiz) startQuiz(QUESTIONS); };
}

showPage();
