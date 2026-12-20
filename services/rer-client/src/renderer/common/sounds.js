// Game sounds, made on the fly with the Web Audio synthesizer (the app ships no sound files): a springy "boing" jump,
// plastic footsteps, a tumbling "bwoop" when a character falls apart, and a soft click for buttons. Can be turned
// off in the menu.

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

/** One tone sliding from f0 to f1 Hz over `seconds`, fading out. */
function tone(type, f0, f1, seconds, volume, delay = 0) {
	const a = audio();
	if (!a) return;
	const t = a.currentTime + delay;
	const osc = a.createOscillator();
	const gain = a.createGain();
	osc.type = type;
	osc.frequency.setValueAtTime(f0, t);
	osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + seconds);
	gain.gain.setValueAtTime(0.0001, t);
	gain.gain.exponentialRampToValueAtTime(volume, t + 0.01);
	gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
	osc.connect(gain).connect(a.destination);
	osc.start(t);
	osc.stop(t + seconds + 0.02);
}

/** A tone that slides from f0 to f1 and wobbles (vibrato), like a spring. */
function spring(f0, f1, seconds, volume, wobbleHz, wobbleDepth, delay = 0) {
	const a = audio();
	if (!a) return;
	const t = a.currentTime + delay;
	const osc = a.createOscillator();
	const lfo = a.createOscillator();
	const lfoGain = a.createGain();
	const gain = a.createGain();
	osc.type = 'triangle';
	osc.frequency.setValueAtTime(f0, t);
	osc.frequency.exponentialRampToValueAtTime(f1, t + seconds * 0.45);
	osc.frequency.exponentialRampToValueAtTime(f1 * 0.8, t + seconds);
	lfo.frequency.value = wobbleHz;
	lfoGain.gain.setValueAtTime(wobbleDepth, t);
	lfoGain.gain.linearRampToValueAtTime(wobbleDepth * 0.2, t + seconds);
	lfo.connect(lfoGain).connect(osc.frequency);
	gain.gain.setValueAtTime(0.0001, t);
	gain.gain.exponentialRampToValueAtTime(volume, t + 0.012);
	gain.gain.setValueAtTime(volume, t + seconds * 0.35);
	gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
	osc.connect(gain).connect(a.destination);
	osc.start(t);
	lfo.start(t);
	osc.stop(t + seconds + 0.02);
	lfo.stop(t + seconds + 0.02);
}

/** A short noise tap through a filter (a plastic foot on a plastic floor). */
function tap(seconds, volume, freq, delay = 0) {
	const a = audio();
	if (!a) return;
	const t = a.currentTime + delay;
	const n = Math.floor(a.sampleRate * seconds);
	const buffer = a.createBuffer(1, n, a.sampleRate);
	const data = buffer.getChannelData(0);
	for (let i = 0; i < n; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 3;
	const src = a.createBufferSource();
	src.buffer = buffer;
	const filter = a.createBiquadFilter();
	filter.type = 'lowpass';
	filter.frequency.value = freq;
	filter.Q.value = 2;
	const gain = a.createGain();
	gain.gain.value = volume;
	src.connect(filter).connect(gain).connect(a.destination);
	src.start(t);
}

let stepCount = 0;

/** A short burst of filtered noise (bits of the body clattering). */
function clatter(seconds, volume, delay = 0) {
	const a = audio();
	if (!a) return;
	const t = a.currentTime + delay;
	const n = Math.floor(a.sampleRate * seconds);
	const buffer = a.createBuffer(1, n, a.sampleRate);
	const data = buffer.getChannelData(0);
	for (let i = 0; i < n; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 2;
	const src = a.createBufferSource();
	src.buffer = buffer;
	const filter = a.createBiquadFilter();
	filter.type = 'bandpass';
	filter.frequency.value = 1800;
	filter.Q.value = 0.8;
	const gain = a.createGain();
	gain.gain.value = volume;
	src.connect(filter).connect(gain).connect(a.destination);
	src.start(t);
}

export const sounds = {
	/** A springy boing. volume 0..1 (quieter for players further away). */
	jump(volume = 1) {
		if (volume <= 0.02) return;
		spring(170, 520, 0.32, 0.13 * volume, 28, 40);
		tone('sine', 340, 1040, 0.12, 0.04 * volume);
	},
	/** One footstep; steps alternate a little in pitch, left-right. */
	step(volume = 1) {
		if (volume <= 0.02) return;
		const high = stepCount++ % 2 === 0;
		tone('sine', high ? 150 : 135, 70, 0.07, 0.1 * volume);
		tap(0.045, 0.22 * volume, high ? 1100 : 950);
	},
	die() {
		tone('square', 480, 90, 0.42, 0.09);
		tone('triangle', 240, 60, 0.5, 0.1, 0.02);
		clatter(0.25, 0.25, 0.18);
		clatter(0.18, 0.18, 0.42);
	},
	click() {
		tone('sine', 900, 700, 0.05, 0.06);
	},
};
