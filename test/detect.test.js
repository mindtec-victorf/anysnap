'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { findPii, isNameHeader } = require('../lib/detect');

const types = (t) => findPii(t).map((h) => h.type);

test('finds e-mail, CPF, CNPJ, phone and card in text', () => {
  const t = 'Mail ana@acme.test, CPF 529.982.247-25, CNPJ 11.222.333/0001-81, phone (27) 99876-5432, card 4111 1111 1111 1111.';
  assert.deepEqual(types(t), ['email', 'cpf', 'cnpj', 'phone', 'card']);
});

test('bare numbers count only when they are valid', () => {
  assert.deepEqual(types('id 52998224725'), ['cpf']);
  assert.deepEqual(types('id 11222333000181'), ['cnpj']);
  assert.deepEqual(types('order 4111111111111112'), []);
  assert.deepEqual(types('total 1234 and 2024-01-31'), []);
});

test('phones with country code and without mask', () => {
  assert.deepEqual(types('+55 27 3222-1100'), ['phone']);
  assert.deepEqual(types('27 3222 1100'), ['phone']);
  assert.deepEqual(types('2799876543'), ['phone']);
});

test('hits do not overlap and keep their positions', () => {
  const t = 'x 529.982.247-25';
  const [h] = findPii(t);
  assert.equal(t.slice(h.start, h.end), '529.982.247-25');
});

test('name headers', () => {
  for (const h of ['Name', 'Full name', 'nome', 'Cliente', 'Usuário', ' Customer ']) assert.ok(isNameHeader(h), h);
  for (const h of ['City', 'Name of product', 'Amount']) assert.ok(!isNameHeader(h), h);
});

test('IBANs count only with valid check digits, and are not taken for cards', () => {
  assert.deepEqual(findPii('Pay to GB82 WEST 1234 5698 7654 32 today').map((h) => [h.type, h.value]), [['iban', 'GB82 WEST 1234 5698 7654 32']]);
  assert.deepEqual(findPii('IBAN DE89370400440532013000.').map((h) => h.type), ['iban']);
  assert.deepEqual(findPii('GB00 WEST 1234 5698 7654 32 and SKU AB12 CDEF GHIJ'), []);
});
