// RE:R Studio's Toolbox: ready-made models built from ordinary parts. Inserting one adds its parts to the place
// (each part can then be moved and changed like any other). Positions are relative to the model's floor centre.

const wood = '#7c5a3a';
const leaves = '#4b9a3c';
const stone = '#8a8d91';

/** @type {{ id: string, name: string, about: string, icon: string, parts: object[] }[]} */
export const TOOLBOX = [
	{
		id: 'tree',
		name: 'Tree',
		about: 'A round tree',
		icon: '#4b9a3c',
		parts: [
			{ name: 'Trunk', shape: 'cylinder', size: [2, 10, 2], position: [0, 5, 0], color: wood, material: 'wood' },
			{ name: 'Leaves', shape: 'ball', size: [9, 9, 9], position: [0, 12, 0], color: leaves, material: 'grass' },
			{ name: 'Leaves', shape: 'ball', size: [6, 6, 6], position: [2.5, 10, 1.5], color: '#5aa846', material: 'grass' },
		],
	},
	{
		id: 'pine',
		name: 'Pine tree',
		about: 'A tall tree in layers',
		icon: '#2f6b35',
		parts: [
			{ name: 'Trunk', shape: 'cylinder', size: [1.6, 6, 1.6], position: [0, 3, 0], color: wood, material: 'wood' },
			{ name: 'Leaves', shape: 'block', size: [8, 3, 8], position: [0, 6.5, 0], color: '#2f6b35', material: 'grass' },
			{ name: 'Leaves', shape: 'block', size: [6, 3, 6], position: [0, 9.5, 0], color: '#2f6b35', material: 'grass' },
			{ name: 'Leaves', shape: 'block', size: [4, 3, 4], position: [0, 12.5, 0], color: '#2f6b35', material: 'grass' },
			{ name: 'Top', shape: 'block', size: [2, 2, 2], position: [0, 15, 0], color: '#2f6b35', material: 'grass' },
		],
	},
	{
		id: 'bench',
		name: 'Bench',
		about: 'A wooden bench',
		icon: wood,
		parts: [
			{ name: 'Seat', shape: 'block', size: [8, 0.6, 2.4], position: [0, 2.3, 0], color: wood, material: 'wood' },
			{ name: 'Back', shape: 'block', size: [8, 2.4, 0.5], position: [0, 3.8, 1], color: wood, material: 'wood' },
			{ name: 'Leg', shape: 'block', size: [0.6, 2, 2], position: [-3.4, 1, 0], color: '#3b3b3b', material: 'metal' },
			{ name: 'Leg', shape: 'block', size: [0.6, 2, 2], position: [3.4, 1, 0], color: '#3b3b3b', material: 'metal' },
		],
	},
	{
		id: 'lamp',
		name: 'Lamp post',
		about: 'A street lamp with a glowing top',
		icon: '#f2d16b',
		parts: [
			{ name: 'Base', shape: 'cylinder', size: [2, 1, 2], position: [0, 0.5, 0], color: '#3b3b3b', material: 'metal' },
			{ name: 'Pole', shape: 'cylinder', size: [0.6, 12, 0.6], position: [0, 7, 0], color: '#3b3b3b', material: 'metal' },
			{ name: 'Light', shape: 'ball', size: [2, 2, 2], position: [0, 14, 0], color: '#fff1b8', material: 'neon' },
		],
	},
	{
		id: 'house',
		name: 'Small house',
		about: 'Four brick walls, a door gap and a roof',
		icon: '#a8553f',
		parts: [
			{ name: 'Floor', shape: 'block', size: [20, 1, 16], position: [0, 0.5, 0], color: '#c9b48a', material: 'wood' },
			{ name: 'Back wall', shape: 'block', size: [20, 10, 1], position: [0, 6, 7.5], color: '#a8553f', material: 'brick' },
			{ name: 'Left wall', shape: 'block', size: [1, 10, 14], position: [-9.5, 6, 0], color: '#a8553f', material: 'brick' },
			{ name: 'Right wall', shape: 'block', size: [1, 10, 14], position: [9.5, 6, 0], color: '#a8553f', material: 'brick' },
			{ name: 'Front wall', shape: 'block', size: [7, 10, 1], position: [-6.5, 6, -7.5], color: '#a8553f', material: 'brick' },
			{ name: 'Front wall', shape: 'block', size: [7, 10, 1], position: [6.5, 6, -7.5], color: '#a8553f', material: 'brick' },
			{ name: 'Above door', shape: 'block', size: [6, 3, 1], position: [0, 9.5, -7.5], color: '#a8553f', material: 'brick' },
			{ name: 'Roof', shape: 'block', size: [22, 1, 18], position: [0, 11.5, 0], color: '#4a4f57', material: 'slate' },
		],
	},
	{
		id: 'stairs',
		name: 'Stairs',
		about: 'Eight steps up',
		icon: stone,
		parts: Array.from({ length: 8 }, (_, i) => ({
			name: 'Step', shape: 'block', size: [6, 1, 2], position: [0, 0.5 + i, -i * 2], color: stone, material: 'slate',
		})),
	},
	{
		id: 'wall',
		name: 'Brick wall',
		about: 'A long low wall',
		icon: '#a8553f',
		parts: [
			{ name: 'Wall', shape: 'block', size: [24, 4, 1], position: [0, 2, 0], color: '#a8553f', material: 'brick' },
			{ name: 'Cap', shape: 'block', size: [24.4, 0.4, 1.4], position: [0, 4.2, 0], color: stone, material: 'slate' },
		],
	},
	{
		id: 'jumps',
		name: 'Obby jumps',
		about: 'Coloured platforms to jump across',
		icon: '#e0453a',
		parts: ['#e0453a', '#f29a2e', '#f2d13a', '#4cbb4f', '#3a8de0', '#8e4fd6'].map((color, i) => ({
			name: 'Platform', shape: 'block', size: [4, 1, 4], position: [0, 3 + i * 1.5, -i * 7], color, material: 'plastic',
		})),
	},
	{
		id: 'tower',
		name: 'Watch tower',
		about: 'Four legs and a lookout floor',
		icon: wood,
		parts: [
			...[[-3, -3], [3, -3], [-3, 3], [3, 3]].map(([x, z]) => ({ name: 'Leg', shape: 'block', size: [1, 14, 1], position: [x, 7, z], color: wood, material: 'wood' })),
			{ name: 'Floor', shape: 'block', size: [8, 1, 8], position: [0, 14.5, 0], color: wood, material: 'wood' },
			{ name: 'Rail', shape: 'block', size: [8, 2, 0.4], position: [0, 16, -3.8], color: wood, material: 'wood' },
			{ name: 'Rail', shape: 'block', size: [8, 2, 0.4], position: [0, 16, 3.8], color: wood, material: 'wood' },
			{ name: 'Rail', shape: 'block', size: [0.4, 2, 8], position: [-3.8, 16, 0], color: wood, material: 'wood' },
			{ name: 'Rail', shape: 'block', size: [0.4, 2, 8], position: [3.8, 16, 0], color: wood, material: 'wood' },
		],
	},
	{
		id: 'fountain',
		name: 'Fountain',
		about: 'A stone ring with water',
		icon: '#5aa9e6',
		parts: [
			{ name: 'Ring', shape: 'cylinder', size: [12, 2, 12], position: [0, 1, 0], color: stone, material: 'slate' },
			{ name: 'Water', shape: 'cylinder', size: [10.4, 0.4, 10.4], position: [0, 2, 0], color: '#5aa9e6', material: 'glass', transparency: 0.3, canCollide: false },
			{ name: 'Column', shape: 'cylinder', size: [1.6, 5, 1.6], position: [0, 4.5, 0], color: stone, material: 'slate' },
			{ name: 'Bowl', shape: 'cylinder', size: [4, 0.6, 4], position: [0, 7.2, 0], color: stone, material: 'slate' },
		],
	},
];

/** A palette for the Color button: classic bright brick colours (plain hex values). */
export const PALETTE = [
	'#f2f3f3', '#e5e4df', '#a3a2a5', '#6d6e6c', '#635f62', '#1b2a35',
	'#c4281c', '#da8541', '#f5cd30', '#4b974b', '#287f47', '#0d69ac',
	'#6e99ca', '#b4d2e4', '#8a4fb0', '#e8bac8', '#7c5c46', '#cc8e69',
	'#a34b4b', '#ffb000', '#00ff00', '#00a2ff', '#ff66cc', '#111111',
];
