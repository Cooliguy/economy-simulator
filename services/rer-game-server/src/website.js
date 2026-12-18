'use strict';
// Calls from a game instance to the website. Every call carries the shared game server authorization.

class WebsiteError extends Error {
	constructor(message, status) {
		super(message);
		this.status = status;
	}
}

class Website {
	constructor(baseUrl, authorization, serverId) {
		this.baseUrl = baseUrl;
		this.authorization = authorization;
		this.serverId = serverId;
	}

	async post(path, body = {}, { timeoutMs = 10000 } = {}) {
		const res = await fetch(this.baseUrl + path, {
			method: 'POST',
			headers: { 'content-type': 'application/json', 'user-agent': 'rer-game-server' },
			body: JSON.stringify({ authorization: this.authorization, serverId: this.serverId, ...body }),
			signal: AbortSignal.timeout(timeoutMs),
			redirect: 'error',
		});
		const text = await res.text();
		let data = null;
		try {
			data = text ? JSON.parse(text) : null;
		} catch {
			data = null;
		}
		if (!res.ok) {
			const msg = (data && (data.error || data.message || (data.errors && data.errors[0] && data.errors[0].message))) || `HTTP ${res.status}`;
			throw new WebsiteError(`${path}: ${msg}`, res.status);
		}
		return data;
	}

	getPlace() {
		return this.post('/gs/v2/place', {}, { timeoutMs: 30000 });
	}

	validateJoin(ticket) {
		return this.post('/gs/v2/validate-join', { ticket });
	}

	reportPlayer(eventType, userId, placeId) {
		return this.post('/gs/players/report', { eventType, userId, placeId });
	}

	ping() {
		return this.post('/gs/ping');
	}

	deleteServer() {
		return this.post('/gs/delete');
	}

	filter(userId, text) {
		return this.post('/gs/v2/filter', { userId, text });
	}

	flag(userId, reason) {
		return this.post('/gs/v2/flag', { userId, reason });
	}

	store(op, key, extra = {}) {
		return this.post('/gs/v2/store/' + op, { key, ...extra });
	}
}

module.exports = { Website, WebsiteError };
