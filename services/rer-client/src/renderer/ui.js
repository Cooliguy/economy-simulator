// Tiny DOM helpers. All text goes in with textContent / text nodes, never innerHTML, so names and chat from other
// players can never inject markup.

export function el(tag, attrs = {}, ...children) {
	const node = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs || {})) {
		if (v === undefined || v === null || v === false) continue;
		if (k.startsWith('on')) {
			if (typeof v === 'function') node.addEventListener(k.slice(2), v); // never inline handler text
		} else if (k === 'href' || k === 'src') {
			if (/^(https?:|[\w./-]+$)/i.test(String(v))) node.setAttribute(k, String(v)); // no javascript: or data: links
		} else if (k === 'value') node.value = v;
		else if (k === 'checked') node.checked = !!v;
		else node.setAttribute(k, v === true ? '' : String(v));
	}
	for (const c of children.flat()) {
		if (c === null || c === undefined || c === false) continue;
		node.append(c instanceof Node ? c : document.createTextNode(String(c)));
	}
	return node;
}

/** A simple modal: resolves with the clicked button's value. */
export function modal({ title, body, buttons = [{ label: 'OK', value: true }] }) {
	return new Promise((resolve) => {
		const box = el('div', { class: 'overlay' },
			el('div', { class: 'overlay-box' },
				title ? el('h2', {}, title) : null,
				typeof body === 'string' ? el('p', { class: 'pre' }, body) : body,
				el('div', { class: 'row end' }, ...buttons.map((b) => el('button', { class: 'btn ' + (b.class || ''), onclick: () => { box.remove(); resolve(b.value); } }, b.label))),
			),
		);
		document.body.append(box);
	});
}

export function toast(text, kind = '') {
	const t = el('div', { class: 'toast ' + kind }, text);
	document.body.append(t);
	setTimeout(() => t.classList.add('fade'), 2500);
	setTimeout(() => t.remove(), 3200);
}
