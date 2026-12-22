'use strict';
// Small vector / rotation helpers shared by the game server and the client. Plain arrays [x, y, z] are used
// everywhere so values can go straight into JSON. Rotations are Euler angles in degrees, applied in X, then Y,
// then Z order as one matrix M = Rx * Ry * Rz (the same convention as three.js's default 'XYZ' order).

const DEG = Math.PI / 180;

const v3 = {
	add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
	sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
	scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
	dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
	cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
	len: (a) => Math.hypot(a[0], a[1], a[2]),
	normalize: (a) => {
		const l = Math.hypot(a[0], a[1], a[2]);
		return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
	},
	dist: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
	lerp: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
	clone: (a) => [a[0], a[1], a[2]],
};

/** 3x3 rotation matrix (row-major array of 9) from Euler degrees, M = Rx * Ry * Rz. */
function rotationMatrix(rot) {
	const [x, y, z] = rot || [0, 0, 0];
	const a = Math.cos(x * DEG), b = Math.sin(x * DEG);
	const c = Math.cos(y * DEG), d = Math.sin(y * DEG);
	const e = Math.cos(z * DEG), f = Math.sin(z * DEG);
	const ae = a * e, af = a * f, be = b * e, bf = b * f;
	return [
		c * e, -c * f, d,
		af + be * d, ae - bf * d, -b * c,
		bf - ae * d, be + af * d, a * c,
	];
}

/** Multiply matrix (row-major 3x3) by a vector. */
function mulMat(m, v) {
	return [
		m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
		m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
		m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
	];
}

/** Columns of a rotation matrix = the rotated local X, Y and Z axes. */
function matAxes(m) {
	return [[m[0], m[3], m[6]], [m[1], m[4], m[7]], [m[2], m[5], m[8]]];
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

module.exports = { v3, rotationMatrix, mulMat, matAxes, clamp, DEG };
