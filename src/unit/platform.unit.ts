import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { usesCefPlayer } from '../platform';

test('tags from v0.9.0 on use the CEF player', () => {
	for (const tag of ['v0.9.0', '0.9.0', 'v0.9.1', 'v0.10.0', 'v1.0.0', 'v0.9.0-rc.1']) {
		assert.equal(usesCefPlayer(tag), true, tag);
	}
});

test('older or unparseable tags keep the Servo shell', () => {
	for (const tag of ['v0.7.15', 'v0.8.99', 'v0.4.6', 'v0.1.0', 'nightly', '']) {
		assert.equal(usesCefPlayer(tag), false, tag);
	}
});
