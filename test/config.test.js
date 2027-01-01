import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsePhones } from '../src/config.js';

test('reads phones from one line', () => {
  assert.deepEqual(parsePhones(''), []);
  assert.deepEqual(parsePhones('anna:test-phone-password-a, Jörg:test:phone=password'), [
    { user: 'anna', name: 'Anna', password: 'test-phone-password-a' },
    { user: 'jörg', name: 'Jörg', password: 'test:phone=password' },
  ]);
});

test('refuses unusable phone lists', () => {
  assert.throws(() => parsePhones('anna'), /must look like/);
  assert.throws(() => parsePhones('anna:1234'), /at least \d+ characters/);
  assert.throws(() => parsePhones('anna:test-phone-password-a,Anna:test-phone-password-b'), /twice/);
});
