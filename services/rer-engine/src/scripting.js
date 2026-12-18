'use strict';
// Lua scripting for RE:R places.
//
// Scripts are Lua 5.3 run by fengari (a Lua VM written in JavaScript), so no native code is involved. All scripts
// of one place share one Lua state that lives inside that game's instance process. The sandbox:
//   * only the base, string, table, math, utf8 and coroutine libraries, plus os.time/os.clock/os.difftime;
//     no io, debug, package/require, load/dofile/loadfile or collectgarbage;
//   * scripts load as text only (never precompiled bytecode);
//   * a script that runs for more than `sliceMs` without calling wait() is stopped;
//   * string.rep is capped, and the host stops every script when the process heap passes `maxHeapMB`.
//
// The world (parts, players, chat, saved data) belongs to the caller. ScriptHost only talks to it through the
// `world` object passed to the constructor; see the README in this package for the contract.

const fengari = require('fengari');
const { lua, lauxlib, lualib, to_luastring } = fengari;
const placeLib = require('./place');

const YIELD = Symbol('yield');

class ScriptError extends Error {}

/** Lua code run before any place script: vectors and small helpers written in Lua itself. */
const PRELUDE = `
local setmetatable, type, error, sqrt, format = setmetatable, type, error, math.sqrt, string.format
local Vec = {}
Vec.__index = Vec
local function vec(x, y, z)
  if x ~= nil and type(x) ~= "number" then error("vec(x, y, z) takes numbers", 2) end
  return setmetatable({ x = x or 0, y = y or 0, z = z or 0 }, Vec)
end
local function isvec(v) return type(v) == "table" and getmetatable(v) == "vec" end
Vec.__add = function(a, b) return vec(a.x + b.x, a.y + b.y, a.z + b.z) end
Vec.__sub = function(a, b) return vec(a.x - b.x, a.y - b.y, a.z - b.z) end
Vec.__mul = function(a, b)
  if type(a) == "number" then return vec(a * b.x, a * b.y, a * b.z) end
  if type(b) == "number" then return vec(a.x * b, a.y * b, a.z * b) end
  return vec(a.x * b.x, a.y * b.y, a.z * b.z)
end
Vec.__div = function(a, b)
  if type(b) == "number" then return vec(a.x / b, a.y / b, a.z / b) end
  return vec(a.x / b.x, a.y / b.y, a.z / b.z)
end
Vec.__unm = function(a) return vec(-a.x, -a.y, -a.z) end
Vec.__eq = function(a, b) return a.x == b.x and a.y == b.y and a.z == b.z end
Vec.__tostring = function(v) return format("(%g, %g, %g)", v.x, v.y, v.z) end
function Vec.length(v) return sqrt(v.x * v.x + v.y * v.y + v.z * v.z) end
function Vec.unit(v) local l = Vec.length(v); if l == 0 then return vec() end return v / l end
function Vec.dot(a, b) return a.x * b.x + a.y * b.y + a.z * b.z end
function Vec.cross(a, b) return vec(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x) end
function Vec.lerp(a, b, t) return a + (b - a) * t end
function Vec.distance(a, b) return Vec.length(a - b) end
Vec.__metatable = "vec"
__rer_register_vec(Vec)
__rer_register_vec = nil
_G.vec = vec

local rep = string.rep
string.rep = function(s, n, sep)
  if type(n) == "number" and n > 0 and (#tostring(s) + #(sep or "")) * n > 1000000 then
    error("string.rep result would be too long (limit 1,000,000 characters)", 2)
  end
  return rep(s, n, sep)
end

-- world:find(x) and world.find(x) both work
for _, lib in ipairs({ world, players, game, chat, store }) do
  for k, f in pairs(lib) do
    if type(f) == "function" then
      lib[k] = function(first, ...)
        if first == lib then return f(...) end
        return f(first, ...)
      end
    end
  end
end
-- saved data calls answer (ok, value); raise on failure in the caller's line
for _, name in ipairs({ "get", "set", "increment" }) do
  local f = store[name]
  store[name] = function(...)
    local ok, v = f(...)
    if not ok then error(v, 2) end
    return v
  end
end

function rgb(r, g, b)
  local function c(v) v = math.floor(math.max(0, math.min(255, tonumber(v) or 0)) + 0.5) return v end
  return format("#%02x%02x%02x", c(r), c(g), c(b))
end

local rawtype = type
function typeof(v)
  if rawtype(v) == "table" and getmetatable(v) == "vec" then return "vec" end
  if rawtype(v) == "userdata" then return __rer_kind(v) end
  return rawtype(v)
end
`;

const nowMs = () => Number(process.hrtime.bigint() / 1000000n);

class ScriptHost {
	/**
	 * @param {object} opts
	 * @param {object} opts.place      normalized place (from place.parsePlace)
	 * @param {object} opts.world      the world this host scripts (see README)
	 * @param {function} [opts.log]    (level: 'info'|'warn'|'error', source: string, text: string) => void
	 * @param {number} [opts.sliceMs]  longest a script may run without waiting
	 * @param {number} [opts.maxHeapMB]
	 * @param {function} [opts.clock]  milliseconds for wait()/delay() (the time limit always uses real time)
	 */
	constructor(opts) {
		this.place = opts.place;
		this.world = opts.world;
		this.log = opts.log || ((level, source, text) => console.log(`[${level}] ${source}: ${text}`));
		this.sliceMs = opts.sliceMs ?? 100;
		this.maxHeapMB = opts.maxHeapMB ?? 256;
		this.clock = opts.clock || nowMs;
		this.startedAt = this.clock();
		this.threads = new Map(); // lua_State -> { ref, source, wakeAt, startedWait, pending }
		this.ready = []; // [{ rec, values }] resumes waiting for the next tick
		this.events = []; // [[key, args]] events waiting for the next tick
		this.handlers = new Map(); // event key -> Set of handler { ref, source, key }
		this.objects = new Map(); // "part:<id>" | "player:<id>" -> proxy object (stable identity for ==)
		this.stopped = false;
		this.lastHeapCheck = 0;
		this._initLua();
	}

	// ---------------------------------------------------------------- Lua state

	_initLua() {
		const L = (this.L = lauxlib.luaL_newstate());
		const open = (name, fn) => {
			lauxlib.luaL_requiref(L, to_luastring(name), fn, 1);
			lua.lua_pop(L, 1);
		};
		open('_G', lualib.luaopen_base);
		open('string', lualib.luaopen_string);
		open('table', lualib.luaopen_table);
		open('math', lualib.luaopen_math);
		open('utf8', lualib.luaopen_utf8);
		open('coroutine', lualib.luaopen_coroutine);
		for (const name of ['dofile', 'loadfile', 'load', 'collectgarbage', 'require', 'module']) {
			lua.lua_pushnil(L);
			lua.lua_setglobal(L, to_luastring(name));
		}
		// a JS exception thrown inside a Lua call becomes a normal Lua error instead of escaping the VM
		lua.lua_atnativeerror(L, (L2) => {
			const e = lua.lua_touserdata(L2, -1);
			const msg = e instanceof ScriptError ? e.message : 'internal error';
			if (!(e instanceof ScriptError)) this.log('error', 'engine', `native error in script call: ${e && e.stack ? e.stack : e}`);
			lua.lua_pushstring(L2, to_luastring(msg));
			return 1;
		});

		// os: only the clock functions
		lua.lua_newtable(L);
		this._setField(L, 'time', () => Math.floor(Date.now() / 1000));
		this._setField(L, 'clock', () => (this.clock() - this.startedAt) / 1000);
		this._setField(L, 'difftime', (a) => (a.number(0) || 0) - (a.number(1) || 0));
		lua.lua_setglobal(L, to_luastring('os'));

		// one metatable for every engine object; objects are light userdata pointing at JS proxies
		lua.lua_pushlightuserdata(L, null);
		lua.lua_newtable(L);
		this._rawFn(L, '__index', (L2) => {
			const obj = lua.lua_touserdata(L2, 1);
			const key = lua.lua_type(L2, 2) === lua.LUA_TSTRING ? lua.lua_tojsstring(L2, 2) : null;
			return this._guard(L2, () => {
				this._push(L2, this._index(obj, key));
				return 1;
			});
		});
		this._rawFn(L, '__newindex', (L2) => {
			const obj = lua.lua_touserdata(L2, 1);
			const key = lua.lua_type(L2, 2) === lua.LUA_TSTRING ? lua.lua_tojsstring(L2, 2) : null;
			return this._guard(L2, () => {
				this._newindex(obj, key, this._toJS(L2, 3), L2, 3);
				return 0;
			});
		});
		this._rawFn(L, '__tostring', (L2) => {
			const obj = lua.lua_touserdata(L2, 1);
			lua.lua_pushstring(L2, to_luastring(obj && obj.toString ? obj.toString() : 'object'));
			return 1;
		});
		lua.lua_pushstring(L, to_luastring('locked'));
		lua.lua_setfield(L, -2, to_luastring('__metatable'));
		lua.lua_setmetatable(L, -2);
		lua.lua_pop(L, 1);

		lua.lua_pushjsfunction(L, (L2) => {
			lua.lua_pushvalue(L2, 1);
			this.vecRef = lauxlib.luaL_ref(L2, lua.LUA_REGISTRYINDEX);
			return 0;
		});
		lua.lua_setglobal(L, to_luastring('__rer_register_vec'));
		lua.lua_pushjsfunction(L, (L2) => {
			const obj = lua.lua_touserdata(L2, 1);
			lua.lua_pushstring(L2, to_luastring((obj && obj.kind) || 'userdata'));
			return 1;
		});
		lua.lua_setglobal(L, to_luastring('__rer_kind'));

		this._installApi(L);
		this._run(this._load(PRELUDE, 'engine'), [], 'engine', { sliceMs: 1000 });

		// the time limit: checked every 1000 VM instructions
		lua.lua_sethook(L, (L2) => this._hook(L2), lua.LUA_MASKCOUNT, 1000);
	}

	_hook(L) {
		if (nowMs() <= this.deadline) return;
		const rec = this.threads.get(L);
		if (rec) rec.timedOut = true;
		if (lua.lua_isyieldable(L)) {
			lua.lua_yield(L, 0);
			return;
		}
		lauxlib.luaL_error(L, to_luastring('script timed out'));
	}

	/** Run fn; turn ScriptErrors into Lua errors. Every JS function exposed to Lua goes through here. */
	_guard(L, fn) {
		let result;
		let message = null;
		try {
			result = fn();
		} catch (e) {
			if (e instanceof ScriptError) message = e.message;
			else {
				this.log('error', 'engine', `bug in script API: ${e && e.stack ? e.stack : e}`);
				message = 'internal error';
			}
		}
		if (message !== null) return lauxlib.luaL_error(L, to_luastring(message.replace(/%/g, '%%')));
		return result;
	}

	_rawFn(L, name, fn) {
		lua.lua_pushjsfunction(L, fn);
		lua.lua_setfield(L, -2, to_luastring(name));
	}

	/** Make a JS function callable from Lua. impl(args) returns a value, an array via multi(), or YIELD. */
	_fn(name, impl, self) {
		return (L) => {
			const n = this._guard(L, () => {
				const a = new Args(this, L, name, self);
				const r = impl(a);
				if (r === YIELD) return YIELD;
				if (r instanceof Multi) {
					for (const v of r.values) this._push(L, v);
					return r.values.length;
				}
				if (r === undefined) return 0;
				this._push(L, r);
				return 1;
			});
			// lua_yield unwinds by throwing, so it must run outside _guard's try/catch
			return n === YIELD ? lua.lua_yield(L, 0) : n;
		};
	}

	_setField(L, name, impl, self) {
		lua.lua_pushjsfunction(L, this._fn(name, impl, self));
		lua.lua_setfield(L, -2, to_luastring(name));
	}

	_setGlobal(name, impl) {
		lua.lua_pushjsfunction(this.L, this._fn(name, impl));
		lua.lua_setglobal(this.L, to_luastring(name));
	}

	_load(source, name) {
		const L = this.L;
		const code = to_luastring(source);
		const status = lauxlib.luaL_loadbufferx(L, code, code.length, to_luastring('=' + name), to_luastring('t'));
		if (status !== lua.LUA_OK) {
			const msg = lua.lua_tojsstring(L, -1);
			lua.lua_pop(L, 1);
			throw new ScriptError(msg);
		}
		return lauxlib.luaL_ref(L, lua.LUA_REGISTRYINDEX);
	}

	// ---------------------------------------------------------------- values

	_push(L, v) {
		if (v === undefined || v === null) lua.lua_pushnil(L);
		else if (typeof v === 'boolean') lua.lua_pushboolean(L, v);
		else if (typeof v === 'number') {
			if (Number.isInteger(v) && Math.abs(v) < 2 ** 31) lua.lua_pushinteger(L, v);
			else lua.lua_pushnumber(L, v);
		} else if (typeof v === 'string') lua.lua_pushstring(L, to_luastring(v));
		else if (v instanceof LuaRef) lua.lua_rawgeti(L, lua.LUA_REGISTRYINDEX, v.ref);
		else if (v instanceof Connection) {
			// { disconnect = function, connected = function }
			const h = v.h;
			lua.lua_createtable(L, 0, 2);
			lua.lua_pushjsfunction(L, this._fn('disconnect', () => this._off(h)));
			lua.lua_setfield(L, -2, to_luastring('disconnect'));
			lua.lua_pushjsfunction(L, this._fn('connected', () => !!(this.handlers.get(h.key) && this.handlers.get(h.key).has(h))));
			lua.lua_setfield(L, -2, to_luastring('connected'));
		}
		else if (v instanceof Vec) {
			lua.lua_createtable(L, 0, 3);
			for (const [k, n] of [['x', v.x], ['y', v.y], ['z', v.z]]) {
				lua.lua_pushnumber(L, n);
				lua.lua_setfield(L, -2, to_luastring(k));
			}
			lua.lua_rawgeti(L, lua.LUA_REGISTRYINDEX, this.vecRef);
			lua.lua_setmetatable(L, -2);
		} else if (typeof v === 'function') lua.lua_pushjsfunction(L, v);
		else if (v instanceof Proxy_) lua.lua_pushlightuserdata(L, v);
		else if (Array.isArray(v)) {
			lua.lua_createtable(L, v.length, 0);
			v.forEach((item, i) => {
				this._push(L, item);
				lua.lua_rawseti(L, -2, i + 1);
			});
		} else if (typeof v === 'object') {
			lua.lua_newtable(L);
			for (const [k, item] of Object.entries(v)) {
				this._push(L, item);
				lua.lua_setfield(L, -2, to_luastring(k));
			}
		} else lua.lua_pushnil(L);
	}

	/** Convert a Lua value to plain JS. Tables become arrays (1..n) or objects. Functions become null. */
	_toJS(L, idx, depth = 0, budget = { n: 0 }) {
		switch (lua.lua_type(L, idx)) {
			case lua.LUA_TNIL:
			case lua.LUA_TNONE:
				return null;
			case lua.LUA_TBOOLEAN:
				return lua.lua_toboolean(L, idx);
			case lua.LUA_TNUMBER:
				return lua.lua_tonumber(L, idx);
			case lua.LUA_TSTRING:
				return lua.lua_tojsstring(L, idx);
			case lua.LUA_TLIGHTUSERDATA:
				return lua.lua_touserdata(L, idx);
			case lua.LUA_TTABLE: {
				if (depth > 10) throw new ScriptError('table is nested too deeply (limit 10 levels)');
				idx = lua.lua_absindex(L, idx);
				const entries = [];
				lua.lua_pushnil(L);
				while (lua.lua_next(L, idx) !== 0) {
					if (++budget.n > 10000) {
						lua.lua_pop(L, 2);
						throw new ScriptError('table is too large (limit 10,000 entries)');
					}
					const kt = lua.lua_type(L, -2);
					if (kt === lua.LUA_TSTRING || kt === lua.LUA_TNUMBER) {
						const key = kt === lua.LUA_TNUMBER ? lua.lua_tonumber(L, -2) : lua.lua_tojsstring(L, -2);
						let value;
						try {
							value = this._toJS(L, -1, depth + 1, budget);
						} catch (e) {
							lua.lua_pop(L, 2);
							throw e;
						}
						entries.push([key, value]);
					}
					lua.lua_pop(L, 1);
				}
				const n = entries.length;
				const isArray = n > 0 && entries.every(([k]) => typeof k === 'number' && Number.isInteger(k) && k >= 1 && k <= n);
				if (isArray) {
					const out = new Array(n);
					for (const [k, v] of entries) out[k - 1] = v;
					return out;
				}
				const out = {};
				for (const [k, v] of entries) out[String(k)] = v;
				return out;
			}
			default:
				return null;
		}
	}

	_ref(L, idx) {
		lua.lua_pushvalue(L, idx);
		return new LuaRef(lauxlib.luaL_ref(L, lua.LUA_REGISTRYINDEX));
	}

	_unref(ref) {
		if (ref && this.L) lauxlib.luaL_unref(this.L, lua.LUA_REGISTRYINDEX, ref instanceof LuaRef ? ref.ref : ref);
	}

	// ---------------------------------------------------------------- threads & scheduling

	/** Start `fnRef` (registry ref number or LuaRef) in a new coroutine with JS args. */
	_run(fnRef, args, source, opts = {}) {
		if (this.stopped) return;
		const L = this.L;
		const T = lua.lua_newthread(L);
		const ref = lauxlib.luaL_ref(L, lua.LUA_REGISTRYINDEX);
		lua.lua_rawgeti(T, lua.LUA_REGISTRYINDEX, fnRef instanceof LuaRef ? fnRef.ref : fnRef);
		for (const a of args) this._push(T, a);
		const rec = { ref, source, thread: T };
		this.threads.set(T, rec);
		this._resume(rec, args.length, opts);
	}

	_resume(rec, nargs, opts = {}) {
		const T = rec.thread;
		this.deadline = nowMs() + (opts.sliceMs ?? this.sliceMs); // always real time, even when tests fake the clock
		rec.timedOut = false;
		let status;
		try {
			status = lua.lua_resume(T, null, nargs);
		} catch (e) {
			this.log('error', rec.source, `script crashed the VM: ${e && e.message}`);
			status = lua.LUA_ERRRUN;
			lua.lua_pushstring(T, to_luastring('internal error'));
		}
		if (status === lua.LUA_YIELD) {
			if (rec.timedOut) {
				this.log('error', rec.source, `stopped: ran for more than ${opts.sliceMs ?? this.sliceMs} ms without wait(). Add wait() inside long loops.`);
				this._endThread(rec);
			} else if (!rec.waiting) {
				// yielded by coroutine.yield at top level: treat like wait()
				rec.waiting = true;
				rec.wakeAt = this.clock();
				rec.waitStart = this.clock();
			}
			return;
		}
		if (status !== lua.LUA_OK) {
			const msg = lua.lua_type(T, -1) === lua.LUA_TSTRING ? lua.lua_tojsstring(T, -1) : 'error';
			this.log('error', rec.source, rec.timedOut ? `stopped: ran for more than ${opts.sliceMs ?? this.sliceMs} ms without wait()` : msg);
		}
		this._endThread(rec);
	}

	_endThread(rec) {
		this.threads.delete(rec.thread);
		this._unref(rec.ref);
	}

	_sleep(L, seconds) {
		const rec = this.threads.get(L);
		if (!rec) throw new ScriptError('wait() cannot be used inside coroutine.wrap/coroutine.create; use spawn() instead');
		rec.waiting = true;
		rec.waitStart = this.clock();
		rec.wakeAt = this.clock() + Math.max(seconds, 0) * 1000;
		return YIELD;
	}

	/** Yield the calling script until promise settles; resumes with its value or raises its error. */
	_await(L, promise, label) {
		const rec = this.threads.get(L);
		if (!rec) throw new ScriptError(`${label} cannot be used inside coroutine.wrap/coroutine.create; use spawn() instead`);
		rec.waiting = true;
		rec.wakeAt = Infinity;
		Promise.resolve(promise).then(
			(value) => this.ready.push({ rec, values: [true, value] }),
			(err) => this.ready.push({ rec, values: [false, `${label} failed: ${err && err.message ? err.message : err}`] }),
		);
		return YIELD;
	}

	/** Advance timers. Call often (every server tick). */
	tick() {
		if (this.stopped) return;
		const now = this.clock();
		if (now - this.lastHeapCheck > 2000) {
			this.lastHeapCheck = now;
			const mb = process.memoryUsage().heapUsed / 1024 / 1024;
			if (mb > this.maxHeapMB) {
				this.log('error', 'engine', `scripts stopped: memory use reached ${Math.round(mb)} MB (limit ${this.maxHeapMB} MB)`);
				this.stop();
				return;
			}
		}
		const due = [];
		for (const rec of this.threads.values()) if (rec.waiting && rec.wakeAt <= now) due.push(rec);
		due.sort((a, b) => a.wakeAt - b.wakeAt);
		for (const rec of due) {
			if (this.stopped || !this.threads.has(rec.thread)) continue;
			rec.waiting = false;
			if (rec.start) {
				// spawn()/delay(): first run, its arguments are already on the thread's stack
				rec.start = false;
				this._resume(rec, rec.firstArgs);
				continue;
			}
			this._push(rec.thread, (now - rec.waitStart) / 1000);
			this._resume(rec, 1);
		}
		const events = this.events;
		this.events = [];
		for (const [key, args] of events) {
			const set = this.handlers.get(key);
			if (!set || this.stopped) continue;
			for (const h of [...set]) this._run(h.ref, args, h.source);
		}
		const ready = this.ready;
		this.ready = [];
		for (const item of ready) {
			const rec = item.rec;
			if (this.stopped || !this.threads.has(rec.thread)) continue;
			rec.waiting = false;
			for (const v of item.values) this._push(rec.thread, v);
			this._resume(rec, item.values.length);
		}
	}

	// ---------------------------------------------------------------- events

	_on(key, fnRef, source) {
		let set = this.handlers.get(key);
		if (!set) this.handlers.set(key, (set = new Set()));
		const total = [...this.handlers.values()].reduce((n, s) => n + s.size, 0);
		if (total >= 5000) {
			this._unref(fnRef);
			throw new ScriptError('too many event handlers (limit 5000); disconnect old ones');
		}
		const h = { ref: fnRef, source, key };
		set.add(h);
		return new Connection(this, h);
	}

	_off(h) {
		const set = this.handlers.get(h.key);
		if (set && set.delete(h)) {
			this._unref(h.ref);
			if (!set.size) this.handlers.delete(h.key);
		}
	}

	/** Queue an event; handlers run on the next tick (never inside another script's call). */
	_emit(key, args) {
		if (this.stopped || !this.handlers.has(key)) return;
		if (this.events.length >= 10000) return; // a flood of events: drop rather than grow forever
		this.events.push([key, args]);
	}

	/** Drop handlers bound to an object that no longer exists. */
	_forget(prefix) {
		for (const key of [...this.handlers.keys()]) {
			if (key.startsWith(prefix)) for (const h of [...this.handlers.get(key)]) this._off(h);
		}
	}

	// ---------------------------------------------------------------- objects

	part(id) {
		const key = 'part:' + id;
		let p = this.objects.get(key);
		if (!p) this.objects.set(key, (p = new PartProxy(id)));
		return p;
	}

	player(id) {
		const key = 'player:' + id;
		let p = this.objects.get(key);
		if (!p) this.objects.set(key, (p = new PlayerProxy(id)));
		return p;
	}

	_index(obj, key) {
		if (!(obj instanceof Proxy_)) throw new ScriptError('bad object');
		return obj.get(this, key);
	}

	_newindex(obj, key, value, L, idx) {
		if (!(obj instanceof Proxy_)) throw new ScriptError('bad object');
		obj.set(this, key, value, L, idx);
	}

	// ---------------------------------------------------------------- API

	_installApi(L) {
		const w = () => this.world;

		this._setGlobal('print', (a) => {
			this.log('info', a.source(), a.all().map((v, i) => a.tostring(i)).join('\t'));
		});
		this._setGlobal('warn', (a) => {
			this.log('warn', a.source(), a.all().map((v, i) => a.tostring(i)).join('\t'));
		});
		this._setGlobal('wait', (a) => this._sleep(a.L, Math.max(a.optNumber(0, 0), 1 / 30)));
		this._setGlobal('spawn', (a) => {
			const fn = a.func(0);
			const args = a.all().slice(1);
			this._runLater(fn, args, a.source(), 0);
		});
		this._setGlobal('delay', (a) => {
			const secs = a.number(0);
			const fn = a.func(1);
			this._runLater(fn, a.all().slice(2), a.source(), secs);
		});
		this._setGlobal('time', () => (this.clock() - this.startedAt) / 1000);

		// world
		lua.lua_newtable(L);
		const worldObj = 'world';
		this._setField(L, 'get', (a) => (w().getPart(a.string(0)) ? this.part(a.string(0)) : null));
		this._setField(L, 'find', (a) => {
			const name = a.string(0);
			const p = w().allParts().find((x) => x.name === name);
			return p ? this.part(p.id) : null;
		});
		this._setField(L, 'findAll', (a) => {
			const name = a.string(0);
			return w().allParts().filter((x) => x.name === name).map((p) => this.part(p.id));
		});
		this._setField(L, 'withTag', (a) => {
			const tag = a.string(0);
			return w().allParts().filter((x) => x.tags.includes(tag)).map((p) => this.part(p.id));
		});
		this._setField(L, 'all', () => w().allParts().map((p) => this.part(p.id)));
		this._setField(L, 'create', (a) => {
			const props = a.optTable(0) || {};
			const part = w().createPart(this._partProps(props, null));
			return this.part(part.id);
		});
		lua.lua_setglobal(L, to_luastring(worldObj));

		// players
		lua.lua_newtable(L);
		this._setField(L, 'all', () => w().players().map((p) => this.player(p.id)));
		this._setField(L, 'get', (a) => {
			const id = a.number(0);
			return w().getPlayer(id) ? this.player(id) : null;
		});
		this._setField(L, 'find', (a) => {
			const name = a.string(0).toLowerCase();
			const p = w().players().find((x) => x.name.toLowerCase() === name);
			return p ? this.player(p.id) : null;
		});
		this._setField(L, 'count', () => w().players().length);
		lua.lua_setglobal(L, to_luastring('players'));

		// game
		lua.lua_newtable(L);
		this._setField(L, 'onPlayerJoin', (a) => this._on('game:join', a.func(0), a.source()));
		this._setField(L, 'onPlayerLeave', (a) => this._on('game:leave', a.func(0), a.source()));
		this._setField(L, 'getSetting', (a) => {
			const k = a.string(0);
			if (!(k in placeLib.DEFAULT_SETTINGS)) throw new ScriptError(`unknown setting "${k}"`);
			return this.place.settings[k];
		});
		this._setField(L, 'setSetting', (a) => {
			const k = a.string(0);
			if (!(k in placeLib.DEFAULT_SETTINGS)) throw new ScriptError(`unknown setting "${k}"`);
			const merged = { ...this.place.settings, [k]: a.any(1) };
			const r = placeLib.validatePlace({ format: placeLib.FORMAT, version: placeLib.VERSION, settings: merged });
			if (!r.ok) throw new ScriptError(r.errors[0]);
			w().setSettings({ [k]: r.place.settings[k] });
		});
		lua.lua_pushstring(L, to_luastring(String(this.world.placeId ?? 0)));
		lua.lua_setfield(L, -2, to_luastring('placeId'));
		lua.lua_setglobal(L, to_luastring('game'));

		// chat
		lua.lua_newtable(L);
		this._setField(L, 'system', (a) => {
			w().systemChat(a.tostring(0).slice(0, 200));
		});
		this._setField(L, 'onMessage', (a) => this._on('chat', a.func(0), a.source()));
		lua.lua_setglobal(L, to_luastring('chat'));

		// store (saved data, per place)
		lua.lua_newtable(L);
		const key = (a) => {
			const k = a.string(0);
			if (!/^[\w .:-]{1,100}$/.test(k)) throw new ScriptError('store keys are 1-100 letters, digits, spaces, _ . : or -');
			return k;
		};
		this._setField(L, 'get', (a) => this._await(a.L, w().store.get(key(a)), 'store.get'));
		this._setField(L, 'set', (a) => {
			const k = key(a);
			const value = a.any(1);
			const json = JSON.stringify(value ?? null);
			if (json.length > 64 * 1024) throw new ScriptError('store value is too large (limit 64 KB as JSON)');
			return this._await(a.L, w().store.set(k, value ?? null), 'store.set');
		});
		this._setField(L, 'increment', (a) => {
			const k = key(a);
			const by = a.optNumber(1, 1);
			return this._await(a.L, w().store.increment(k, by), 'store.increment');
		});
		lua.lua_setglobal(L, to_luastring('store'));
			}

	_runLater(fnRef, args, source, seconds) {
		// a thread that waits first, then calls the function
		if (this.stopped) return;
		const L = this.L;
		const T = lua.lua_newthread(L);
		const ref = lauxlib.luaL_ref(L, lua.LUA_REGISTRYINDEX);
		lua.lua_rawgeti(T, lua.LUA_REGISTRYINDEX, fnRef.ref);
		this._unref(fnRef);
		for (const a of args) this._push(T, a);
		const rec = { ref, source, thread: T, waiting: true, waitStart: this.clock(), wakeAt: this.clock() + seconds * 1000, firstArgs: args.length };
		this.threads.set(T, rec);
		// first resume of a fresh thread passes its arguments; handled in tick via firstArgs
		rec.start = true;
	}

	/** Validate part property changes. Returns the full normalized part. */
	_partProps(changes, current) {
		const base = current ? { ...current } : { id: this.world.newPartId() };
		for (const [k, v] of Object.entries(changes)) {
			if (!PART_WRITABLE.has(k)) throw new ScriptError(`part property "${k}" cannot be set`);
			base[k] = v instanceof Vec ? [v.x, v.y, v.z] : vecLike(v) ? [v.x, v.y, v.z] : v;
		}
		const errors = [];
		const part = placeLib.normalizePart(base, errors);
		if (errors.length) throw new ScriptError(errors[0].replace(/^parts\[0\]\./, ''));
		return part;
	}

	// ---------------------------------------------------------------- public entry points

	/** Run every enabled script in the place. Returns the number started. */
	start() {
		let n = 0;
		for (const s of this.place.scripts) {
			if (!s.enabled) continue;
			let ref;
			try {
				ref = this._load(s.source, s.name);
			} catch (e) {
				this.log('error', s.name, e.message);
				continue;
			}
			this._run(ref, [], s.name);
			this._unref(ref);
			n++;
		}
		return n;
	}

	playerJoined(id) {
		this._emit('game:join', [this.player(id)]);
	}

	playerLeft(id) {
		this._emit('game:leave', [this.player(id)]);
		this._forget(`player:${id}:`);
		this.objects.delete('player:' + id);
	}

	playerDied(id) {
		this._emit(`player:${id}:died`, []);
	}

	playerRespawned(id) {
		this._emit(`player:${id}:respawn`, []);
	}

	playerChatted(id, text) {
		this._emit(`player:${id}:chat`, [text]);
		this._emit('chat', [this.player(id), text]);
	}

	/** The player started touching the part. */
	touched(partId, playerId) {
		this._emit(`part:${partId}:touch`, [this.player(playerId), this.part(partId)]);
	}

	partRemoved(id) {
		this._forget(`part:${id}:`);
		this.objects.delete('part:' + id);
	}

	stop() {
		this.stopped = true;
		this.threads.clear();
		this.handlers.clear();
		this.ready = [];
		this.L = null;
	}

	/** Count of live script threads (for status). */
	get activeThreads() {
		return this.threads.size;
	}
}

const PART_WRITABLE = new Set(['name', 'kind', 'shape', 'position', 'size', 'rotation', 'color', 'transparency', 'material', 'anchored', 'canCollide', 'tags']);
const vecLike = (v) => v && typeof v === 'object' && !Array.isArray(v) && typeof v.x === 'number' && typeof v.y === 'number' && typeof v.z === 'number';

class Multi {
	constructor(values) {
		this.values = values;
	}
}
class LuaRef {
	constructor(ref) {
		this.ref = ref;
	}
}
class Vec {
	constructor(a) {
		[this.x, this.y, this.z] = a;
	}
}

/** Helper for reading arguments; skips `self` for method-style calls (obj:method()). */
class Args {
	constructor(host, L, name, self) {
		this.host = host;
		this.L = L;
		this.name = name;
		this.base = 1;
		const top = lua.lua_gettop(L);
		// obj:method(x) passes obj first; obj.method(x) does not. Accept both.
		if (self !== undefined && top >= 1 && lua.lua_type(L, 1) === lua.LUA_TLIGHTUSERDATA && lua.lua_touserdata(L, 1) === self) this.base = 2;
		this.count = Math.max(0, top - this.base + 1);
	}
	idx(i) {
		return this.base + i;
	}
	type(i) {
		return lua.lua_type(this.L, this.idx(i));
	}
	fail(i, want) {
		throw new ScriptError(`bad argument #${i + 1} to '${this.name}' (${want} expected, got ${lua.lua_typename(this.L, this.type(i)) ? fengari.to_jsstring(lua.lua_typename(this.L, this.type(i))) : 'nothing'})`);
	}
	string(i) {
		const t = this.type(i);
		if (t !== lua.LUA_TSTRING && t !== lua.LUA_TNUMBER) this.fail(i, 'string');
		return lua.lua_tojsstring(this.L, this.idx(i));
	}
	number(i) {
		if (this.type(i) !== lua.LUA_TNUMBER) this.fail(i, 'number');
		return lua.lua_tonumber(this.L, this.idx(i));
	}
	optNumber(i, def) {
		return this.type(i) === lua.LUA_TNIL || this.type(i) === lua.LUA_TNONE ? def : this.number(i);
	}
	func(i) {
		if (this.type(i) !== lua.LUA_TFUNCTION) this.fail(i, 'function');
		return this.host._ref(this.L, this.idx(i));
	}
	optTable(i) {
		const t = this.type(i);
		if (t === lua.LUA_TNIL || t === lua.LUA_TNONE) return null;
		if (t !== lua.LUA_TTABLE) this.fail(i, 'table');
		return this.host._toJS(this.L, this.idx(i));
	}
	any(i) {
		return this.host._toJS(this.L, this.idx(i));
	}
	all() {
		const out = [];
		for (let i = 0; i < this.count; i++) out.push(this.type(i) === lua.LUA_TFUNCTION ? null : this.host._toJS(this.L, this.idx(i)));
		return out;
	}
	tostring(i) {
		lauxlib.luaL_tolstring(this.L, this.idx(i));
		const s = lua.lua_tojsstring(this.L, -1);
		lua.lua_pop(this.L, 1);
		return s;
	}
	source() {
		const rec = this.host.threads.get(this.L);
		if (rec) return rec.source;
		// called inside a user coroutine: find the script from the call stack
		const ar = new lua.lua_Debug();
		for (let level = 1; lua.lua_getstack(this.L, level, ar); level++) {
			lua.lua_getinfo(this.L, to_luastring('S'), ar);
			if (ar.source) return fengari.to_jsstring(ar.source).replace(/^=/, '');
		}
		return 'script';
	}
}

class Connection {
	constructor(host, h) {
		this.host = host;
		this.h = h;
	}
}

class Proxy_ {}

class PartProxy extends Proxy_ {
	constructor(id) {
		super();
		this.id = id;
		this.kind = 'Part';
	}
	data(host) {
		const p = host.world.getPart(this.id);
		if (!p) throw new ScriptError(`part "${this.id}" was destroyed`);
		return p;
	}
	get(host, key) {
		if (key === 'exists') return !!host.world.getPart(this.id);
		if (key === 'id') return this.id;
		const methods = PART_METHODS[key];
		if (methods) return host._fn(key, (a) => methods(host, this, a), this);
		const p = this.data(host);
		if (!(key in p)) throw new ScriptError(`Part has no property "${key}"`);
		const v = p[key];
		if (key === 'position' || key === 'size' || key === 'rotation') return new Vec(v);
		if (key === 'tags') return v.slice();
		return v;
	}
	set(host, key, value) {
		if (key === 'id') throw new ScriptError('part id cannot be changed');
		const current = this.data(host);
		const next = host._partProps({ [key]: value }, current);
		host.world.updatePart(this.id, next);
	}
	toString() {
		return `Part(${this.id})`;
	}
}

const PART_METHODS = {
	destroy: (host, part) => {
		if (host.world.getPart(part.id)) host.world.destroyPart(part.id);
	},
	clone: (host, part) => {
		const src = part.data(host);
		const copy = host.world.createPart(host._partProps({}, { ...src, id: host.world.newPartId() }));
		return host.part(copy.id);
	},
	hasTag: (host, part, a) => part.data(host).tags.includes(a.string(0)),
	addTag: (host, part, a) => {
		const p = part.data(host);
		if (!p.tags.includes(a.string(0))) host.world.updatePart(part.id, host._partProps({ tags: [...p.tags, a.string(0)] }, p));
	},
	removeTag: (host, part, a) => {
		const p = part.data(host);
		host.world.updatePart(part.id, host._partProps({ tags: p.tags.filter((t) => t !== a.string(0)) }, p));
	},
	onTouch: (host, part, a) => {
		part.data(host);
		return host._on(`part:${part.id}:touch`, a.func(0), a.source());
	},
};

class PlayerProxy extends Proxy_ {
	constructor(id) {
		super();
		this.id = id;
		this.kind = 'Player';
		this.stats = new StatsProxy(id);
	}
	data(host) {
		const p = host.world.getPlayer(this.id);
		if (!p) throw new ScriptError(`player ${this.id} has left the game`);
		return p;
	}
	get(host, key) {
		if (key === 'id') return this.id;
		if (key === 'inGame') return !!host.world.getPlayer(this.id);
		if (key === 'stats') return this.stats;
		const m = PLAYER_METHODS[key];
		if (m) return host._fn(key, (a) => m(host, this, a), this);
		const p = this.data(host);
		switch (key) {
			case 'name':
				return p.name;
			case 'position':
				return new Vec(p.position);
			case 'health':
			case 'maxHealth':
			case 'walkSpeed':
			case 'jumpPower':
				return p[key];
			case 'alive':
				return p.health > 0;
			default:
				throw new ScriptError(`Player has no property "${key}"`);
		}
	}
	set(host, key, value) {
		this.data(host);
		const num = (lo, hi) => {
			if (typeof value !== 'number' || !Number.isFinite(value)) throw new ScriptError(`${key} must be a number`);
			return Math.min(hi, Math.max(lo, value));
		};
		switch (key) {
			case 'position':
				if (!vecLike(value)) throw new ScriptError('position must be a vec');
				return host.world.setPlayer(this.id, { position: [value.x, value.y, value.z] });
			case 'health':
				return host.world.setPlayer(this.id, { health: num(0, 1e6) });
			case 'maxHealth':
				return host.world.setPlayer(this.id, { maxHealth: num(1, 1e6) });
			case 'walkSpeed':
				return host.world.setPlayer(this.id, { walkSpeed: num(0, 200) });
			case 'jumpPower':
				return host.world.setPlayer(this.id, { jumpPower: num(0, 500) });
			default:
				throw new ScriptError(`player property "${key}" cannot be set`);
		}
	}
	toString() {
		return `Player(${this.id})`;
	}
}

const PLAYER_METHODS = {
	kill: (host, p) => host.world.setPlayer(p.id, { health: 0 }),
	respawn: (host, p) => host.world.respawnPlayer(p.id),
	kick: (host, p, a) => host.world.kickPlayer(p.id, a.count > 0 ? a.tostring(0).slice(0, 200) : 'You were removed from the game.'),
	message: (host, p, a) => host.world.messagePlayer(p.id, a.tostring(0).slice(0, 200), Math.min(Math.max(a.optNumber(1, 4), 0.5), 60)),
	onChat: (host, p, a) => host._on(`player:${p.id}:chat`, a.func(0), a.source()),
	onDied: (host, p, a) => host._on(`player:${p.id}:died`, a.func(0), a.source()),
	onRespawn: (host, p, a) => host._on(`player:${p.id}:respawn`, a.func(0), a.source()),
};

class StatsProxy extends Proxy_ {
	constructor(id) {
		super();
		this.id = id;
		this.kind = 'Stats';
	}
	get(host, key) {
		const p = host.world.getPlayer(this.id);
		if (!p) throw new ScriptError(`player ${this.id} has left the game`);
		return p.stats[key] ?? null;
	}
	set(host, key, value) {
		const p = host.world.getPlayer(this.id);
		if (!p) throw new ScriptError(`player ${this.id} has left the game`);
		if (typeof key !== 'string' || !/^[\w ]{1,20}$/.test(key)) throw new ScriptError('stat names are 1-20 letters, digits, spaces or _');
		if (value !== null && typeof value !== 'number' && typeof value !== 'string') throw new ScriptError('stats hold numbers or text');
		if (typeof value === 'string' && value.length > 50) value = value.slice(0, 50);
		if (typeof value === 'number' && !Number.isFinite(value)) throw new ScriptError('stat must be a finite number');
		if (!(key in p.stats) && value !== null && Object.keys(p.stats).length >= 6) throw new ScriptError('a player can show at most 6 stats');
		host.world.setStat(this.id, key, value);
	}
	toString() {
		return `Stats(${this.id})`;
	}
}

module.exports = { ScriptHost, ScriptError, PRELUDE };
