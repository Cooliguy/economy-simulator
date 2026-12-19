'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { protocol } = require('..');

test('parses good client frames and drops bad ones', () => {
	assert.deepEqual(protocol.parseClientMessage('{"t":"input","p":[1,2,3],"r":0.5,"s":"walk","seq":4}'), { t: 'input', p: [1, 2, 3], r: 0.5, s: 'walk', seq: 4 });
	assert.equal(protocol.parseClientMessage('{"t":"input","p":[1,2],"r":0}'), null);
	assert.equal(protocol.parseClientMessage('{"t":"input","p":[1,2,"x"],"r":0}'), null);
	assert.equal(protocol.parseClientMessage('not json'), null);
	assert.equal(protocol.parseClientMessage('{"t":"nuke"}'), null);
	assert.equal(protocol.parseClientMessage('x'.repeat(5000)), null);
	assert.equal(protocol.parseClientMessage('{"t":"chat","text":"' + 'a'.repeat(300) + '"}').text.length, 200);
	assert.equal(protocol.parseClientMessage('{"t":"input","p":[1,2,3],"r":0,"s":"fly"}').s, 'idle');
});
