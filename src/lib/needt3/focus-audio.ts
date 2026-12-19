/**
 * The sound under a Focus session, made in the browser.
 *
 * The noises, the nature sounds and the beats are generated (Web Audio,
 * nothing downloaded): a few seconds of noise are computed once into a
 * buffer and looped, and the slow parts (the waves' swell, the 16 Hz pulse,
 * the beat tones) run as oscillators on the audio thread. The lo-fi tracks
 * are fetched and decoded only the first time one is picked, then looped from
 * memory so the seam is gapless. One sound plays at a time; a change fades
 * the old one out and the new one in. The volume can change while it plays.
 * Nothing here touches React or runs per frame.
 *
 * Browsers keep an AudioContext suspended until the page has seen a gesture.
 * A session started with a tap is fine; a session found running after a
 * reload waits for the first tap or key and then starts.
 */
import {
  DEFAULT_VOLUME,
  type Sound,
  gainFor,
  trackUrl,
  volumeOf,
} from "./focus";

const FADE_IN = 1.4;
const FADE_OUT = 0.7;
const NOISE_SECONDS = 9;
const NOISE_SEAM_SECONDS = 1;

interface Playing {
  id: Sound;
  /** The voice's level: the volume lands here. */
  gain: GainNode;
  /** Everything that has to be stopped. */
  sources: AudioScheduledSourceNode[];
  /** Everything that has to be disconnected afterwards. */
  nodes: AudioNode[];
}

let ctx: AudioContext | null = null;
let playing: Playing | null = null;
let volume = DEFAULT_VOLUME;
/** The latest request: a slow download that lost the race plays nothing. */
let ticket = 0;
const buffers = new Map<string, AudioBuffer>();
let unlockArmed = false;

const audioCtor = (): typeof AudioContext | null => {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
};

/** False where the browser has no Web Audio (the sound row is then hidden). */
export const canPlaySound = () => audioCtor() !== null;

function context(): AudioContext | null {
  if (ctx) return ctx;
  const C = audioCtor();
  if (!C) return null;
  try {
    ctx = new C();
  } catch {
    ctx = null;
  }
  return ctx;
}

/** Starts the context on the next tap or key if it was still suspended. */
function armUnlock() {
  if (unlockArmed || typeof document === "undefined") return;
  unlockArmed = true;
  const go = () => {
    document.removeEventListener("pointerdown", go, true);
    document.removeEventListener("keydown", go, true);
    unlockArmed = false;
    void ctx?.resume().catch(() => undefined);
  };
  document.addEventListener("pointerdown", go, true);
  document.addEventListener("keydown", go, true);
}

/** Equal-power crossfade of the tail into the head, so the loop has no seam. */
function loopable(raw: Float32Array, length: number, seam: number) {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) out[i] = raw[i];
  for (let i = 0; i < seam; i++) {
    const t = i / seam;
    out[i] = raw[i] * Math.sqrt(t) + raw[length + i] * Math.sqrt(1 - t);
  }
  return out;
}

type NoiseColour = "white" | "pink" | "brown";

/** Fills `raw` with one colour of noise, roughly -1..1. */
function fillNoise(raw: Float32Array, colour: NoiseColour) {
  if (colour === "white") {
    for (let i = 0; i < raw.length; i++) raw[i] = (Math.random() * 2 - 1) * 0.5;
    return;
  }
  if (colour === "brown") {
    let b = 0;
    for (let i = 0; i < raw.length; i++) {
      b = (b + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      raw[i] = b * 3.5;
    }
    return;
  }
  // Paul Kellet's economy filter over white noise.
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < raw.length; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    raw[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
    b6 = w * 0.115926;
  }
}

/**
 * Rain: soft pink noise for the wash, and drops on top, short bursts of
 * bright noise that die away in 5-20 ms, about forty a second at random.
 */
function fillRain(raw: Float32Array, rate: number) {
  fillNoise(raw, "pink");
  for (let i = 0; i < raw.length; i++) raw[i] *= 0.55;
  const drops = Math.floor((raw.length / rate) * 40);
  for (let d = 0; d < drops; d++) {
    const at = Math.floor(Math.random() * raw.length);
    const len = Math.floor(rate * (0.005 + Math.random() * 0.015));
    const amp = 0.15 + Math.random() * Math.random() * 0.6;
    let prev = 0;
    for (let i = 0; i < len && at + i < raw.length; i++) {
      // A one-step difference of white noise: the drop is bright, not a thud.
      const w = Math.random() * 2 - 1;
      raw[at + i] += (w - prev) * 0.5 * amp * Math.exp((-5 * i) / len);
      prev = w;
    }
  }
}

function bufferOf(
  c: AudioContext,
  key: string,
  fill: (raw: Float32Array, rate: number) => void
): AudioBuffer {
  const hit = buffers.get(key);
  if (hit) return hit;
  const rate = c.sampleRate;
  const length = Math.floor(NOISE_SECONDS * rate);
  const seam = Math.floor(NOISE_SEAM_SECONDS * rate);
  const buf = c.createBuffer(2, length, rate);
  for (let ch = 0; ch < 2; ch++) {
    const raw = new Float32Array(length + seam);
    fill(raw, rate);
    buf.copyToChannel(loopable(raw, length, seam), ch);
  }
  buffers.set(key, buf);
  return buf;
}

const noise = (c: AudioContext, colour: NoiseColour) =>
  bufferOf(c, colour, (raw) => fillNoise(raw, colour));

async function trackBuffer(c: AudioContext, url: string): Promise<AudioBuffer> {
  const hit = buffers.get(url);
  if (hit) return hit;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`focus sound ${res.status}`);
  const data = await res.arrayBuffer();
  const buf = await new Promise<AudioBuffer>((resolve, reject) => {
    c.decodeAudioData(data, resolve, reject);
  });
  buffers.set(url, buf);
  return buf;
}

/** What one sound is made of, built into `out`. */
interface Graph {
  sources: AudioScheduledSourceNode[];
  nodes: AudioNode[];
}

function loop(c: AudioContext, buffer: AudioBuffer) {
  const source = c.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  return source;
}

function osc(c: AudioContext, hz: number) {
  const o = c.createOscillator();
  o.frequency.value = hz;
  return o;
}

/** A gain whose level is `base` ± `depth`, moved by a sine at `hz`. */
function modulated(c: AudioContext, hz: number, base: number, depth: number) {
  const g = c.createGain();
  g.gain.value = base;
  const lfo = osc(c, hz);
  const amount = c.createGain();
  amount.gain.value = depth;
  lfo.connect(amount).connect(g.gain);
  return { g, lfo, amount };
}

function buildGenerated(c: AudioContext, id: Sound, out: GainNode): Graph {
  switch (id) {
    case "adhd": {
      // White noise, the colour nearly all the ADHD studies used, with the
      // top octave softened so it is not harsh at length.
      const src = loop(c, noise(c, "white"));
      const lp = c.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 12000;
      src.connect(lp).connect(out);
      return { sources: [src], nodes: [src, lp] };
    }
    case "pulse": {
      // Pink noise with a 16 Hz amplitude pulse at medium depth (Woods et
      // al. 2024 found beta-rate modulation helped most at 16 Hz).
      const src = loop(c, noise(c, "pink"));
      const am = modulated(c, 16, 0.65, 0.35);
      src.connect(am.g).connect(out);
      return { sources: [src, am.lfo], nodes: [src, am.g, am.lfo, am.amount] };
    }
    case "brown":
    case "pink": {
      const src = loop(c, noise(c, id));
      src.connect(out);
      return { sources: [src], nodes: [src] };
    }
    case "rainfall": {
      const src = loop(c, bufferOf(c, "rain", fillRain));
      const band = c.createBiquadFilter();
      band.type = "highpass";
      band.frequency.value = 400;
      const top = c.createBiquadFilter();
      top.type = "lowpass";
      top.frequency.value = 8000;
      src.connect(band).connect(top).connect(out);
      return { sources: [src], nodes: [src, band, top] };
    }
    case "stream": {
      // Running water: three resonant bands over pink noise, each centre
      // drifting at its own slow rate, so the burble never repeats in step.
      const src = loop(c, noise(c, "pink"));
      const sources: AudioScheduledSourceNode[] = [src];
      const nodes: AudioNode[] = [src];
      const mix = c.createGain();
      mix.gain.value = 1.6;
      for (const [hz, drift, rate] of [
        [500, 180, 0.13],
        [900, 260, 0.21],
        [1400, 380, 0.34],
      ] as const) {
        const bp = c.createBiquadFilter();
        bp.type = "bandpass";
        bp.Q.value = 4;
        bp.frequency.value = hz;
        const lfo = osc(c, rate);
        const amount = c.createGain();
        amount.gain.value = drift;
        lfo.connect(amount).connect(bp.frequency);
        src.connect(bp).connect(mix);
        sources.push(lfo);
        nodes.push(bp, lfo, amount);
      }
      mix.connect(out);
      nodes.push(mix);
      return { sources, nodes };
    }
    case "waves": {
      // Surf: brown noise whose loudness and brightness swell together. Two
      // slow sines a little out of step make each wave a different length.
      const src = loop(c, noise(c, "brown"));
      const lp = c.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 900;
      const swell = c.createGain();
      swell.gain.value = 0.6;
      const lfoA = osc(c, 0.09);
      const lfoB = osc(c, 0.061);
      const toGain = c.createGain();
      toGain.gain.value = 0.22;
      const toCut = c.createGain();
      toCut.gain.value = 300;
      for (const l of [lfoA, lfoB]) {
        l.connect(toGain).connect(swell.gain);
        l.connect(toCut).connect(lp.frequency);
      }
      src.connect(lp).connect(swell).connect(out);
      return {
        sources: [src, lfoA, lfoB],
        nodes: [src, lp, swell, lfoA, lfoB, toGain, toCut],
      };
    }
    case "beta": {
      // Binaural beat: 200 Hz in the left ear, 216 Hz in the right, heard
      // as a 16 Hz beat. Unmasked on purpose: beats inside noise did not
      // entrain in the studies that tried it.
      const left = osc(c, 200);
      const right = osc(c, 216);
      const merge = c.createChannelMerger(2);
      const level = c.createGain();
      level.gain.value = 0.45;
      left.connect(merge, 0, 0);
      right.connect(merge, 0, 1);
      merge.connect(level).connect(out);
      return { sources: [left, right], nodes: [left, right, merge, level] };
    }
    default:
      return { sources: [], nodes: [] };
  }
}

function fadeOutAndStop(p: Playing, c: AudioContext) {
  const t = c.currentTime;
  p.gain.gain.cancelScheduledValues(t);
  p.gain.gain.setValueAtTime(p.gain.gain.value, t);
  p.gain.gain.linearRampToValueAtTime(0, t + FADE_OUT);
  for (const s of p.sources) {
    try {
      s.stop(t + FADE_OUT + 0.05);
    } catch {
      /* already stopped */
    }
  }
  const first = p.sources[0];
  const done = () => {
    for (const n of p.nodes) n.disconnect();
    p.gain.disconnect();
  };
  if (first) first.onended = done;
  else done();
}

/** Silence, with a short fade. Safe to call when nothing plays. */
export function stopSound() {
  ticket++;
  if (playing && ctx) fadeOutAndStop(playing, ctx);
  playing = null;
}

/** The sound the engine is playing now, or "off". */
export const currentSound = (): Sound => playing?.id ?? "off";

/**
 * Sets the loudness, 0..100. Applies to what plays now (a short glide, so a
 * dragged slider does not crackle) and to whatever plays next.
 */
export function setSoundVolume(v: number) {
  volume = volumeOf(v);
  if (!playing || !ctx) return;
  const t = ctx.currentTime;
  const g = playing.gain.gain;
  g.cancelScheduledValues(t);
  g.setValueAtTime(g.value, t);
  g.setTargetAtTime(gainFor(playing.id, volume), t, 0.05);
}

/**
 * Plays `id` under the session (or silence for "off"). Resolves true when the
 * sound is running or waiting for a first tap, false when it cannot play
 * (no Web Audio, the file did not load).
 */
export async function playSound(id: Sound): Promise<boolean> {
  if (id === "off") {
    stopSound();
    return true;
  }
  if (playing?.id === id) return true;
  const c = context();
  if (!c) return false;
  const mine = ++ticket;
  try {
    const url = trackUrl(id);
    const track = url ? await trackBuffer(c, url) : null;
    if (mine !== ticket) return true;
    if (playing) fadeOutAndStop(playing, c);
    const gain = c.createGain();
    gain.gain.value = 0;
    gain.connect(c.destination);
    let graph: Graph;
    if (track) {
      const src = loop(c, track);
      src.connect(gain);
      graph = { sources: [src], nodes: [src] };
    } else graph = buildGenerated(c, id, gain);
    for (const s of graph.sources) s.start();
    gain.gain.linearRampToValueAtTime(
      gainFor(id, volume),
      c.currentTime + FADE_IN
    );
    playing = { id, gain, ...graph };
    if (c.state === "suspended") {
      void c.resume().catch(() => undefined);
      armUnlock();
    }
    return true;
  } catch {
    return false;
  }
}
