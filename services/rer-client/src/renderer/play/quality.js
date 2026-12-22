// Keeps the game smooth on slow devices: when frames take too long it turns shadows off, then draws fewer pixels.
// A step that doesn't help is undone (for example when an iPad in Low Power Mode never goes above 30 fps).

const WINDOW = 90; // frames per measurement
const SLOW_MS = 23; // slower than about 43 fps
const RATIOS = [2, 1.5, 1.25, 1, 0.8];

export class AutoQuality {
	/** shadows(): may shadows be turned off, and are they on? setShadows(on) */
	constructor(renderer, { touch, shadows, setShadows }) {
		this.renderer = renderer;
		this.shadows = shadows;
		this.setShadows = setShadows;
		this.fps = 0;
		this.stopped = false;
		this.trial = null; // { before: ms, undo() } the last step, until we know whether it helped
		this.times = [];
		// phones and tablets have so many pixels that 1.5 per point already looks sharp
		if (touch) renderer.setPixelRatio(Math.min(renderer.getPixelRatio(), 1.5));
	}

	/** Call every frame with the time since the last one. */
	frame(ms) {
		if (ms > 250) { // the page was in the background or loading
			this.times = [];
			return;
		}
		this.times.push(ms);
		if (this.times.length < WINDOW) return;
		const average = this.times.reduce((a, b) => a + b, 0) / WINDOW;
		// the middle value: a single hiccup doesn't count as slow
		const typical = this.times.sort((a, b) => a - b)[WINDOW / 2];
		this.times = [];
		this.fps = Math.round(1000 / average);
		if (this.stopped) return;
		if (this.trial) {
			const { before, undo } = this.trial;
			this.trial = null;
			if (typical > before * 0.92) {
				undo();
				if (this.trialWas === 'pixels') {
					this.stopped = true;
					return;
				}
			}
		}
		if (typical > SLOW_MS) this.lower(typical);
	}

	lower(before) {
		const ratio = this.renderer.getPixelRatio();
		if (this.shadows() && this.trialWas !== 'shadows') {
			this.trialWas = 'shadows';
			this.setShadows(false);
			this.trial = { before, undo: () => this.setShadows(true) };
			return;
		}
		const next = RATIOS.find((r) => r < ratio - 0.01);
		if (!next) {
			this.stopped = true;
			return;
		}
		this.trialWas = 'pixels';
		this.renderer.setPixelRatio(next);
		this.trial = { before, undo: () => this.renderer.setPixelRatio(ratio) };
	}
}
