// Face and clothing pictures from a website, as ImageBitmaps. The main process fetches them (only pictures the
// website's staff approved are served); the page turns the bytes into an image without any URL.
const cache = new Map(); // origin + id -> Promise<ImageBitmap>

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
