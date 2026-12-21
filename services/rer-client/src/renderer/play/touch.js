// Touch controls for phones and tablets: a thumbstick that appears where the left thumb lands, a jump button on the
// right, one finger anywhere else to turn the camera and two fingers to zoom.
import { el } from '../ui.js';
import { unlockAudio } from '../common/sounds.js';

const STICK_RADIUS = 52; // pixels the knob can move from the middle of the stick

export class TouchControls {
	/**
	 * @param {HTMLElement} root  the game's root element (the controls are added to it)
	 * @param {{ onTurn(dx, dy), onZoom(factor), enabled(): boolean }} handlers  dx/dy in pixels; factor < 1 zooms in
	 */
	constructor(root, handlers) {
		this.handlers = handlers;
		this.move = [0, 0]; // x: right, y: down, each -1..1
		this.jump = false;
		this.stickId = null;
		this.jumpId = null;
		this.cameraTouches = new Map(); // pointerId -> { x, y }
		this.pinchDistance = 0;

		this.layer = el('div', { class: 'touch-layer' });
		this.knob = el('div', { class: 'touch-knob' });
		this.stick = el('div', { class: 'touch-stick' }, this.knob);
		this.jumpButton = el('div', { class: 'touch-jump' }, el('span', {}, 'Jump'));
		root.append(this.layer, this.stick, this.jumpButton);
		this.resetStick();

		this.onDown = (e) => {
			if (e.pointerType === 'mouse' || !this.handlers.enabled()) return;
			e.preventDefault();
			unlockAudio();
			const left = e.clientX < window.innerWidth * 0.45 && e.clientY > window.innerHeight * 0.3;
			if (left && this.stickId === null) {
				this.stickId = e.pointerId;
				this.stickX = e.clientX;
				this.stickY = e.clientY;
				this.stick.classList.add('active');
				this.placeStick(e.clientX, e.clientY);
				this.setKnob(0, 0);
			} else {
				this.cameraTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
				this.pinchDistance = this.distance();
			}
			try {
				this.layer.setPointerCapture(e.pointerId);
			} catch {
				// the pointer is already gone
			}
		};
		this.onMove = (e) => {
			if (e.pointerId === this.stickId) {
				e.preventDefault();
				let dx = e.clientX - this.stickX;
				let dy = e.clientY - this.stickY;
				const len = Math.hypot(dx, dy);
				if (len > STICK_RADIUS) {
					dx = (dx / len) * STICK_RADIUS;
					dy = (dy / len) * STICK_RADIUS;
				}
				this.setKnob(dx, dy);
				// a small dead zone, then full speed a little before the edge
				const k = len < 8 ? 0 : Math.min(1, len / (STICK_RADIUS * 0.85)) / (Math.hypot(dx, dy) || 1);
				this.move = [dx * k, dy * k];
				return;
			}
			const t = this.cameraTouches.get(e.pointerId);
			if (!t) return;
			e.preventDefault();
			if (this.cameraTouches.size >= 2) {
				t.x = e.clientX;
				t.y = e.clientY;
				const d = this.distance();
				if (this.pinchDistance > 0 && d > 0) this.handlers.onZoom(this.pinchDistance / d);
				this.pinchDistance = d;
				return;
			}
			this.handlers.onTurn(e.clientX - t.x, e.clientY - t.y);
			t.x = e.clientX;
			t.y = e.clientY;
		};
		this.onUp = (e) => {
			if (e.pointerId === this.stickId) {
				this.stickId = null;
				this.move = [0, 0];
				this.resetStick();
				return;
			}
			this.cameraTouches.delete(e.pointerId);
			this.pinchDistance = this.distance();
		};
		this.layer.addEventListener('pointerdown', this.onDown);
		this.layer.addEventListener('pointermove', this.onMove);
		this.layer.addEventListener('pointerup', this.onUp);
		this.layer.addEventListener('pointercancel', this.onUp);

		const jumpDown = (e) => {
			e.preventDefault();
			e.stopPropagation();
			if (!this.handlers.enabled()) return;
			unlockAudio();
			this.jumpId = e.pointerId;
			this.jump = true;
			this.jumpButton.classList.add('active');
			try {
				this.jumpButton.setPointerCapture(e.pointerId);
			} catch {
				// the pointer is already gone
			}
		};
		const jumpUp = (e) => {
			if (e.pointerId !== this.jumpId) return;
			this.jumpId = null;
			this.jump = false;
			this.jumpButton.classList.remove('active');
		};
		this.jumpButton.addEventListener('pointerdown', jumpDown);
		this.jumpButton.addEventListener('pointerup', jumpUp);
		this.jumpButton.addEventListener('pointercancel', jumpUp);
		// no long-press menus or text selection on the controls
		for (const node of [this.layer, this.stick, this.jumpButton]) node.addEventListener('contextmenu', (e) => e.preventDefault());
	}

	distance() {
		const pts = [...this.cameraTouches.values()];
		return pts.length >= 2 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0;
	}

	placeStick(x, y) {
		this.stick.style.left = x + 'px';
		this.stick.style.top = y + 'px';
	}

	setKnob(dx, dy) {
		this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
	}

	/** The stick waits, faded, in the bottom left corner. */
	resetStick() {
		this.stick.classList.remove('active');
		this.stick.style.left = '';
		this.stick.style.top = '';
		this.setKnob(0, 0);
	}

	/** Let go of everything (the menu opened, the page lost focus). */
	release() {
		this.stickId = null;
		this.jumpId = null;
		this.move = [0, 0];
		this.jump = false;
		this.cameraTouches.clear();
		this.jumpButton.classList.remove('active');
		this.resetStick();
	}
}

/** True on phones and tablets: the main pointer is a finger. */
export function isTouchDevice() {
	if (typeof window === 'undefined' || !window.matchMedia) return false;
	return window.matchMedia('(pointer: coarse)').matches;
}
