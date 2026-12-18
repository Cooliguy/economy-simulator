// The RE:R character: a round-headed toy figure with capsule limbs. 5 studs tall (the collision box is 2 x 5 x 2,
// feet at the object's origin). Body colours come from the player's avatar on the website.
import * as THREE from 'three';

const DEFAULT_COLORS = {
	head: '#f2c79b',
	torso: '#3d7fd9',
	leftArm: '#f2c79b',
	rightArm: '#f2c79b',
	leftLeg: '#33415c',
	rightLeg: '#33415c',
};

const mat = (color) => new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness: 0.6 });

function limb(radius, length, color) {
	// pivot at the top so it swings from the shoulder / hip
	const pivot = new THREE.Group();
	const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(radius, length - radius * 2, 6, 12), mat(color));
	mesh.position.y = -length / 2;
	mesh.castShadow = true;
	pivot.add(mesh);
	return pivot;
}

function nameTag(text) {
	const canvas = document.createElement('canvas');
	const g = canvas.getContext('2d');
	const font = 'bold 40px "Segoe UI", Arial, sans-serif';
	g.font = font;
	const w = Math.ceil(g.measureText(text).width) + 24;
	canvas.width = w;
	canvas.height = 56;
	g.font = font;
	g.fillStyle = 'rgba(0,0,0,0.35)';
	g.beginPath();
	g.roundRect(0, 4, w, 48, 12);
	g.fill();
	g.fillStyle = '#ffffff';
	g.textAlign = 'center';
	g.textBaseline = 'middle';
	g.fillText(text, w / 2, 29);
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
	sprite.scale.set((w / 56) * 0.55, 0.55, 1);
	sprite.renderOrder = 10;
	return sprite;
}

export class Character {
	constructor({ name, appearance, showName = true }) {
		const c = { ...DEFAULT_COLORS, ...(appearance || {}) };
		this.root = new THREE.Group();
		this.body = new THREE.Group(); // tilts when dead
		this.root.add(this.body);

		const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.75, 0.5, 6, 16), mat(c.torso));
		torso.scale.set(1.05, 1, 0.7);
		torso.position.y = 2.75;
		torso.castShadow = true;
		this.body.add(torso);

		const head = new THREE.Group();
		const skull = new THREE.Mesh(new THREE.SphereGeometry(0.72, 24, 18), mat(c.head));
		skull.castShadow = true;
		head.add(skull);
		const eyeMat = new THREE.MeshStandardMaterial({ color: 0x1b1b24, roughness: 0.3 });
		for (const x of [-0.24, 0.24]) {
			const eye = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), eyeMat);
			eye.scale.set(1, 1.5, 0.6);
			eye.position.set(x, 0.08, -0.66);
			head.add(eye);
		}
		head.position.y = 4.25;
		this.body.add(head);
		this.head = head;

		this.leftArm = limb(0.26, 1.7, c.leftArm);
		this.leftArm.position.set(-1.0, 3.45, 0);
		this.rightArm = limb(0.26, 1.7, c.rightArm);
		this.rightArm.position.set(1.0, 3.45, 0);
		this.leftLeg = limb(0.33, 1.95, c.leftLeg);
		this.leftLeg.position.set(-0.4, 1.9, 0);
		this.rightLeg = limb(0.33, 1.95, c.rightLeg);
		this.rightLeg.position.set(0.4, 1.9, 0);
		this.body.add(this.leftArm, this.rightArm, this.leftLeg, this.rightLeg);

		if (showName && name) {
			this.tag = nameTag(name);
			this.tag.position.y = 5.6;
			this.root.add(this.tag);
		}
		this.phase = 0;
		this.state = 'idle';
		this.deadFor = 0;
	}

	setVisible(v) {
		this.body.visible = v;
	}

	/** Animate one frame. state: idle | walk | jump | fall | dead */
	animate(state, dt) {
		this.state = state;
		const swing = (target, k = 12) => (cur) => cur + (target - cur) * Math.min(1, dt * k);
		if (state === 'dead') {
			this.deadFor += dt;
			this.body.rotation.x = swing(-Math.PI / 2, 6)(this.body.rotation.x);
			this.body.position.y = swing(0.6, 6)(this.body.position.y);
			return;
		}
		this.deadFor = 0;
		this.body.rotation.x = swing(0)(this.body.rotation.x);
		this.body.position.y = swing(0)(this.body.position.y);
		let arm = 0;
		let leg = 0;
		let lift = 0;
		if (state === 'walk') {
			this.phase += dt * 9;
			arm = Math.sin(this.phase) * 0.8;
			leg = Math.sin(this.phase) * 0.7;
		} else if (state === 'jump' || state === 'fall') {
			lift = state === 'jump' ? -2.6 : -2.2;
			leg = 0.25;
		} else {
			this.phase += dt * 2;
			arm = Math.sin(this.phase) * 0.05;
		}
		this.leftArm.rotation.x = swing(lift ? lift : arm)(this.leftArm.rotation.x);
		this.rightArm.rotation.x = swing(lift ? lift : -arm)(this.rightArm.rotation.x);
		this.leftLeg.rotation.x = swing(-leg)(this.leftLeg.rotation.x);
		this.rightLeg.rotation.x = swing(state === 'walk' ? leg : -leg)(this.rightLeg.rotation.x);
	}

	dispose() {
		this.root.traverse((o) => {
			if (o.geometry) o.geometry.dispose();
			if (o.material) {
				if (o.material.map) o.material.map.dispose();
				o.material.dispose();
			}
		});
	}
}
