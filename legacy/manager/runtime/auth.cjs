'use strict';
const { scrypt, randomBytes, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const derive = (password, salt) => promisify(scrypt)(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
// One-way bootstrap verifier. The initial password is never shipped as plaintext.
const INITIAL = Object.freeze({ salt: 'b4e789afd9c0c0021e879237f126c334', hash: 'f853f68b4e0053c69cd43e0a85f2e755230681ec329381f573df902476638141097817f60435473ce11415a3c14eab059f509f4beb29a5a318a295a1599634dc' });
async function verify(password, record) {
  if (typeof password !== 'string' || password.length > 256) return false;
  const actual = await derive(password, record.salt);
  const expected = Buffer.from(record.hash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
async function hash(password) {
  const salt = randomBytes(16).toString('hex');
  return { salt, hash: (await derive(password, salt)).toString('hex') };
}
module.exports = { INITIAL, verify, hash };
