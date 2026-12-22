// Game sounds, made on the fly (the app ships no sound files and no sounds from other games). They aim for the feel of
// old block-game sounds: a springy "boing" jump, soft sneaker-on-plastic footsteps, a short grunt and clattering bits
// when a character falls apart, and a crisp click for buttons. Each sound is worked out sample by sample at a low
// sample rate with few bits, like an old low-quality sound file, and played back sample-and-hold so the grit stays.
// Can be turned off in the menu.

const SOUND_KEY = 'rer.sound';
let ctx = null;

export function soundEnabled() {
	try {
		return localStorage.getItem(SOUND_KEY) !== 'off';
	} catch {
		return true;
	}
}

export function setSoundEnabled(on) {
	try {
		localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');
	} catch {
		// only for this session
	}
}

function audio() {
	if (!soundEnabled()) return null;
	if (!ctx) {
		const AC = window.AudioContext || window.webkitAudioContext;
		if (!AC) return null;
		ctx = new AC();
	}
	if (ctx.state === 'suspended') ctx.resume().catch(() => {});
	return ctx;
}

/**
 * Phones and tablets (Safari above all) only let a page start sound while the player is touching the screen, so the
 * touch controls call this on every touch: it wakes the sound up and plays a moment of silence.
 */
export function unlockAudio() {
	const c = audio();
	if (!c || unlocked) return;
	try {
		const src = c.createBufferSource();
		src.buffer = c.createBuffer(1, 1, 22050);
		src.connect(c.destination);
		src.start(0);
		unlocked = c.state === 'running';
	} catch {
		// try again on the next touch
	}
}
let unlocked = false;

const CRUSH_RATE = 11025; // samples a second the sounds are worked out at
const CRUSH_LEVELS = 32; // 6 bits: 32 steps each way from silence
const cache = new Map();

/** A wave at phase p (in turns). */
function wave(type, p) {
	const f = p - Math.floor(p);
	if (type === 'square') return f < 0.5 ? 1 : -1;
	if (type === 'triangle') return f < 0.5 ? 4 * f - 1 : 3 - 4 * f;
	if (type === 'saw') return 2 * f - 1;
	return Math.sin(2 * Math.PI * f);
}

/** A band-pass filter (for vowel formants and filtered noise), worked out one sample at a time. */
function bandpass(freq, q) {
	const w = (2 * Math.PI * freq) / CRUSH_RATE;
	const alpha = Math.sin(w) / (2 * q);
	const a0 = 1 + alpha;
	const b0 = alpha / a0;
	const a1 = (-2 * Math.cos(w)) / a0;
	const a2 = (1 - alpha) / a0;
	let x1 = 0;
	let x2 = 0;
	let y1 = 0;
	let y2 = 0;
	return (x) => {
		const y = b0 * x - b0 * x2 - a1 * y1 - a2 * y2;
		x2 = x1;
		x1 = x;
		y2 = y1;
		y1 = y;
		return y;
	};
}

/**
 * One layer of a sound:
 * - type: sine | triangle | square | saw | noise
 * - from, to: pitch in Hz, sliding from `from` to `to` over `slide` seconds (default the whole length), then
 *   settling to `settle` Hz (if given) over the rest
 * - start, length: seconds; volume: 0..1; attack: seconds to fade in; decay: seconds for the volume to fall to about
 *   a third (default: no fall, just a short fade at the end)
 * - wobble: [Hz, depth as a fraction of the pitch] for a spring-like vibrato that dies away with the sound
 * - formants: [[Hz, q], ...] band-pass filters (vowels for a voice, or a colour for noise)
 */
function renderLayer(out, q) {
	const s0 = Math.floor(q.start * CRUSH_RATE);
	const len = Math.floor(q.length * CRUSH_RATE);
	const slide = Math.max(1, Math.floor((q.slide ?? q.length) * CRUSH_RATE));
	const filters = (q.formants || []).map(([f, qq]) => bandpass(f, qq));
	let phase = 0;
	let wobblePhase = 0;
	for (let i = 0; i < len && s0 + i < out.length; i++) {
		const t = i / CRUSH_RATE;
		let freq;
		if (i < slide) freq = q.from * Math.pow(q.to / q.from, i / slide);
		else freq = q.settle ? q.to + (q.settle - q.to) * ((i - slide) / Math.max(1, len - slide)) : q.to;
		let env = q.attack ? Math.min(1, t / q.attack) : 1;
		if (q.decay) env *= Math.exp(-t / q.decay);
		env *= Math.min(1, (len - i) / (CRUSH_RATE * 0.01)); // a tiny fade at the end so it does not pop
		if (q.wobble) {
			wobblePhase += q.wobble[0] / CRUSH_RATE;
			freq *= 1 + Math.sin(2 * Math.PI * wobblePhase) * q.wobble[1] * env;
		}
		let v;
		if (q.type === 'noise') v = Math.random() * 2 - 1;
		else {
			phase += freq / CRUSH_RATE;
			v = wave(q.type, phase);
		}
		if (filters.length) v = filters.reduce((sum, f) => sum + f(v), 0) * (q.gain || 1);
		out[s0 + i] += v * q.volume * env;
	}
}

/** Work out a sound once (as crushed samples) and keep it. */
function crushed(key, layers) {
	if (cache.has(key)) return cache.get(key);
	const seconds = Math.max(...layers.map((q) => q.start + q.length));
	const out = new Float32Array(Math.ceil(seconds * CRUSH_RATE));
	for (const q of layers) renderLayer(out, q);
	for (let i = 0; i < out.length; i++) out[i] = Math.round(Math.max(-1, Math.min(1, out[i])) * CRUSH_LEVELS) / CRUSH_LEVELS;
	cache.set(key, out);
	return out;
}

/** The sounds, as layers. Exported for the tests. */
export const RECIPES = {
	// a spring: shoots up in pitch, then twangs and wobbles as it settles; a faint metallic overtone on top
	jump: [
		{ type: 'triangle', from: 140, to: 470, slide: 0.07, settle: 400, start: 0, length: 0.42, volume: 0.75, attack: 0.004, decay: 0.16, wobble: [24, 0.09] },
		{ type: 'square', from: 140, to: 470, slide: 0.07, settle: 400, start: 0, length: 0.2, volume: 0.12, decay: 0.06, wobble: [24, 0.09] },
		{ type: 'sine', from: 386, to: 1300, slide: 0.07, settle: 1100, start: 0, length: 0.3, volume: 0.18, decay: 0.08, wobble: [24, 0.09] },
	],
	// a sneaker on plastic: a soft low thump and a short scuff
	stepA: [
		{ type: 'sine', from: 150, to: 70, start: 0, length: 0.09, volume: 0.65, attack: 0.002, decay: 0.03 },
		{ type: 'noise', from: 1, to: 1, start: 0, length: 0.05, volume: 0.7, decay: 0.012, formants: [[900, 1.2]] },
	],
	stepB: [
		{ type: 'sine', from: 135, to: 62, start: 0, length: 0.09, volume: 0.65, attack: 0.002, decay: 0.03 },
		{ type: 'noise', from: 1, to: 1, start: 0, length: 0.05, volume: 0.7, decay: 0.012, formants: [[780, 1.2]] },
	],
	// a short "uh" grunt (a buzzy voice through two vowel filters), then the bits clattering down
	die: [
		{ type: 'saw', from: 190, to: 120, start: 0, length: 0.26, volume: 0.9, attack: 0.015, decay: 0.12, formants: [[520, 5], [1000, 6]], gain: 2.2 },
		{ type: 'noise', from: 1, to: 1, start: 0.2, length: 0.12, volume: 0.7, decay: 0.03, formants: [[2200, 2]] },
		{ type: 'noise', from: 1, to: 1, start: 0.33, length: 0.1, volume: 0.55, decay: 0.025, formants: [[1600, 2]] },
		{ type: 'noise', from: 1, to: 1, start: 0.45, length: 0.1, volume: 0.4, decay: 0.025, formants: [[1900, 2]] },
	],
	// a crisp little tick
	click: [{ type: 'square', from: 1400, to: 900, start: 0, length: 0.025, volume: 0.35, decay: 0.008 }],
};

/** The crushed samples of a sound (by recipe name). */
export function soundSamples(name) {
	return crushed(name, RECIPES[name]);
}

/** Play crushed samples at `volume`, holding each one (no smoothing) at the sound card's own rate. */
function play(name, volume) {
	const a = audio();
	if (!a || volume <= 0.02) return;
	const samples = soundSamples(name);
	const hold = a.sampleRate / CRUSH_RATE;
	const n = Math.ceil(samples.length * hold);
	const buffer = a.createBuffer(1, n, a.sampleRate);
	const data = buffer.getChannelData(0);
	for (let i = 0; i < n; i++) data[i] = samples[Math.min(samples.length - 1, Math.floor(i / hold))];
	const src = a.createBufferSource();
	src.buffer = buffer;
	const gain = a.createGain();
	gain.gain.value = volume;
	src.connect(gain).connect(a.destination);
	src.start();
}

let stepCount = 0;

export const sounds = {
	/** A springy boing. volume 0..1 (quieter for players further away). */
	jump(volume = 1) {
		play('jump', 0.4 * volume);
	},
	/** One footstep; steps alternate a little in pitch, left-right. */
	step(volume = 1) {
		play(stepCount++ % 2 === 0 ? 'stepA' : 'stepB', 0.3 * volume);
	},
	die() {
		play('die', 0.4);
	},
	click() {
		play('click', 0.3);
	},
};
