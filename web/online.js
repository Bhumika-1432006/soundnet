'use strict';
/*
 * On a laptop, the dashboard talks to the Java program. On a website there is no Java, so this file
 * answers the same requests with engine.js instead. Add ?online to a local address to try it.
 */
if (!['localhost', '127.0.0.1'].includes(location.hostname) || location.search.includes('online')) {
  document.body.classList.add('online');
  const worker = new Worker('engine.js'), realFetch = window.fetch.bind(window), waiting = new Map(), KEY = 'soundnet-transfers';
  const HEAD = 'time,mode,speed,distance_cm,packet_bytes,message_bytes,packets,packets_sent,asked_again,no_reply,seconds,delivered\n';
  let stream = null, next = 0, now = {};

  const saved = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
  function save(m) {
    const time = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 19);
    const line = [time, now.mode, now.speed, now.distance, now.size, m.bytes, m.packets, m.sent, m.naks, m.timeouts, m.seconds.toFixed(2), m.ok].join();
    try { localStorage.setItem(KEY, saved() + line + '\n'); } catch { /* private browsing: nothing is kept */ }
  }

  worker.onmessage = ({data}) => {
    if (data.event) {
      if (data.event.e === 'state') now = data.event;
      if (data.event.e === 'done') save(data.event);
      stream?.onmessage?.({data: JSON.stringify(data.event)});
      return;
    }
    const wav = data.result instanceof ArrayBuffer;
    waiting.get(data.id)?.(new Response(wav ? data.result : JSON.stringify(data.result),
      {status: data.status, headers: {'Content-Type': wav ? 'audio/wav' : 'application/json'}}));
    waiting.delete(data.id);
  };
  worker.onerror = () => notice('SoundNet could not start in this browser. Try an up-to-date Chrome or Edge.');

  window.fetch = (address, options = {}) => {
    if (!String(address).startsWith('/api/')) return realFetch(address, options);
    const name = address.slice(5), {body} = options;
    if (name === 'history') {
      const lines = saved();
      return Promise.resolve(new Response(JSON.stringify({csv: lines ? HEAD + lines : ''})));
    }
    return new Promise(done => {
      const id = ++next;
      waiting.set(id, done);
      worker.postMessage({id, name, body: ArrayBuffer.isView(body) ? body : Object.fromEntries(body)});
    });
  };

  window.EventSource = class {
    constructor() {
      stream = this;
      queueMicrotask(() => { this.onopen?.(); worker.postMessage({name: 'events'}); });
    }
  };
}
