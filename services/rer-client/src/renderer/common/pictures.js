// Face and clothing pictures from a website, as ImageBitmaps. The main process fetches them (only pictures the
// website's staff approved are served); the page turns the bytes into an image without any URL.
const cache = new Map(); // origin + id -> Promise<ImageBitmap>

/** A loader for one website's accessory models (hats and the like), or null when there is no website. */
const accessories = new Map(); // origin + id -> Promise<object>
export function accessoryLoader(origin) {
	if (!origin || !window.rer || !window.rer.accessory) return null;
	return (id) => {
		const key = origin + ' ' + id;
		if (!accessories.has(key)) {
			if (accessories.size >= 100) accessories.delete(accessories.keys().next().value);
			const p = window.rer.accessory(origin, id).then((r) => {
				if (!r || !r.ok) throw new Error((r && r.message) || 'no accessory');
				return r.model;
			});
			p.catch(() => accessories.delete(key));
			accessories.set(key, p);
		}
		return accessories.get(key);
	};
}

/** A loader for one website's pictures, or null when there is no website (local play-tests). */
export function pictureLoader(origin) {
	if (!origin || !window.rer || !window.rer.texture) return null;
	return (id) => {
		const key = origin + ' ' + id;
		if (!cache.has(key)) {
			if (cache.size >= 200) cache.delete(cache.keys().next().value);
			const p = window.rer.texture(origin, id).then((r) => {
				if (!r || !r.ok) throw new Error((r && r.message) || 'no picture');
				return createImageBitmap(new Blob([r.bytes], { type: r.type }));
			});
			p.catch(() => cache.delete(key)); // try again next time
			cache.set(key, p);
		}
		return cache.get(key);
	};
}
