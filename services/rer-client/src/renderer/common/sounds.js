// Game sounds, made on the fly (the app ships no sound files). On purpose they sound plain and crunchy, like an old
// game: simple square/triangle/noise waves with no effects, worked out at a low sample rate (8 kHz) and only 4 bits,
// then played back sample-and-hold so the grit stays. Can be turned off in the menu.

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

const CRUSH_RATE = 8000; // samples a second the sounds are worked out at
const CRUSH_LEVELS = 8; // 4 bits: 8 steps each way from silence
const cache = new Map();

/** A wave at phase p (in turns): square, triangle, sine or noise. */
function wave(type, p) {
	const f = p - Math.floor(p);
	if (type === 'square') return f < 0.5 ? 1 : -1;
	if (type === 'triangle') return f < 0.5 ? 4 * f - 1 : 3 - 4 * f;
	if (type === 'noise') return Math.random() * 2 - 1;
	return Math.sin(2 * Math.PI * f);
}

/**
 * Work out a sound as crushed samples. parts: [{ type, from, to, start, length, volume }] with the pitch sliding in a
 * straight line from `from` to `to` Hz and a plain on/off volume with a short fade at the end. Noise is held for
 * (CRUSH_RATE / from) samples, so a higher `from` gives a hissier noise.
 */
function crushed(key, parts) {
	if (cache.has(key)) return cache.get(key);
	const seconds = Math.max(...parts.map((q) => q.start + q.length));
	const n = Math.ceil(seconds * CRUSH_RATE);
	const out = new Float32Array(n);
	for (const q of parts) {
		let phase = 0;
		let held = 0;
		const s0 = Math.floor(q.start * CRUSH_RATE);
		const len = Math.floor(q.length * CRUSH_RATE);
		for (let i = 0; i < len && s0 + i < n; i++) {
			const k = i / len;
			const freq = q.from + (q.to - q.from) * k;
			if (q.type === 'noise') {
				if (i % Math.max(1, Math.round(CRUSH_RATE / freq)) === 0) held = wave('noise');
				out[s0 + i] += held * q.volume * (k > 0.75 ? (1 - k) * 4 : 1);
			} else {
				phase += freq / CRUSH_RATE;
				out[s0 + i] += wave(q.type, phase) * q.volume * (k > 0.75 ? (1 - k) * 4 : 1);
			}
		}
	}
	for (let i = 0; i < n; i++) out[i] = Math.round(Math.max(-1, Math.min(1, out[i])) * CRUSH_LEVELS) / CRUSH_LEVELS;
	cache.set(key, out);
	return out;
}

/** Play crushed samples at `volume`, holding each one (no smoothing) at the sound card's own rate. */
function play(samples, volume) {
	const a = audio();
	if (!a || volume <= 0.02) return;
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
	/** A plain rising blip. volume 0..1 (quieter for players further away). */
	jump(volume = 1) {
		play(crushed('jump', [{ type: 'square', from: 220, to: 660, start: 0, length: 0.16, volume: 0.5 }]), 0.35 * volume);
	},
	/** One footstep: a dull thud; steps alternate a little in pitch, left-right. */
	step(volume = 1) {
		const high = stepCount++ % 2 === 0;
		const key = high ? 'step-a' : 'step-b';
		play(
			crushed(key, [
				{ type: 'triangle', from: high ? 120 : 105, to: 60, start: 0, length: 0.06, volume: 0.6 },
				{ type: 'noise', from: 1500, to: 1500, start: 0, length: 0.03, volume: 0.25 },
			]),
			0.3 * volume,
		);
	},
	die() {
		play(
			crushed('die', [
				{ type: 'square', from: 440, to: 90, start: 0, length: 0.4, volume: 0.45 },
				{ type: 'noise', from: 2000, to: 2000, start: 0.18, length: 0.2, volume: 0.35 },
				{ type: 'noise', from: 1200, to: 1200, start: 0.42, length: 0.15, volume: 0.3 },
			]),
			0.35,
		);
	},
	click() {
		play(crushed('click', [{ type: 'square', from: 800, to: 800, start: 0, length: 0.03, volume: 0.4 }]), 0.25);
	},
};
