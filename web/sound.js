'use strict';
/* The speaker and microphone. The engine sends waves to play and gets back what the mic hears. */
const RATE = 48000;
let mic = null;             // {context, stream} while this page is the sound card

const COLLECT = `registerProcessor('collect', class extends AudioWorkletProcessor {
  constructor() { super(); this.block = new Float32Array(2048); this.at = 0; }
  process([input]) {
    const sound = input[0];
    if (sound) for (const v of sound) {
      this.block[this.at++] = v;
      if (this.at === this.block.length) { this.port.postMessage(this.block.slice()); this.at = 0; }
    }
    return true;
  }
});`;

const toPcm = sound => Int16Array.from(sound, v => Math.max(-1, Math.min(1, v)) * 32767);

async function openMic() {
  closeMic();
  // Speech clean-up removes steady tones, so all of it must be off.
  const stream = await navigator.mediaDevices.getUserMedia(
    {audio: {echoCancellation: false, noiseSuppression: false, autoGainControl: false, voiceIsolation: false, channelCount: 1}});
  const context = new AudioContext({sampleRate: RATE});
  await context.resume();
  const code = URL.createObjectURL(new Blob([COLLECT], {type: 'text/javascript'}));
  await context.audioWorklet.addModule(code);
  URL.revokeObjectURL(code);
  const collect = new AudioWorkletNode(context, 'collect', {numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit'});
  context.createMediaStreamSource(stream).connect(collect);
  const mine = mic = {context, stream};
  let waiting = [], busy = false;
  collect.port.onmessage = async ({data}) => {
    waiting.push(data);
    if (busy) return;
    busy = true;                                   // one request at a time keeps the sound in order
    while (waiting.length && mic === mine) {
      const blocks = waiting, all = new Float32Array(blocks.length * 2048);
      waiting = [];
      blocks.forEach((b, i) => all.set(b, i * 2048));
      if (!await api('heard', toPcm(all))) break;
    }
    busy = false;
  };
  stream.getAudioTracks()[0].onended = () => { if (mic === mine) notice('The microphone stopped. Choose the mode again to restart it.'); };
}

function closeMic() {
  mic?.stream.getTracks().forEach(t => t.stop());
  mic?.context.close();
  mic = null;
}

/** Plays 16-bit samples sent as Base64, then tells the engine that the air is quiet again. */
function playWave({pcm}) {
  if (!mic) return;                                // another tab is the sound card
  const bytes = Uint8Array.from(atob(pcm), c => c.charCodeAt(0)), samples = new Int16Array(bytes.buffer);
  const buffer = mic.context.createBuffer(1, samples.length, RATE), source = mic.context.createBufferSource();
  buffer.getChannelData(0).set(Float32Array.from(samples, v => v / 32768));
  source.buffer = buffer;
  source.connect(mic.context.destination);
  source.onended = () => api('played');
  source.start();
}
