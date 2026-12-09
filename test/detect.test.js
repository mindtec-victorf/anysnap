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

test('Chilean RUT, Argentine CUIT, Colombian NIT, Indian Aadhaar, Mexican CURP and Italian codice fiscale with a matching check character', () => {
  const text = 'RUT 12.345.678-5 o 12345678-5, CURP GOMA800101HDFRRN05, CF RSSMRA85T10A562S';
  assert.deepEqual(findPii(text).map((h) => [h.type, h.value]), [['rut', '12.345.678-5'], ['rut', '12345678-5'], ['curp', 'GOMA800101HDFRRN05'], ['cf', 'RSSMRA85T10A562S']]);
  assert.deepEqual(findPii('CUIT 20-12345678-6 e 20-12345678-5').filter((h) => h.type === 'cuit').map((h) => [h.type, h.value]), [['cuit', '20-12345678-6']]);
  assert.deepEqual(findPii('NIT 800.197.268-4 e 800.197.268-5').filter((h) => h.type === 'nit').map((h) => h.value), ['800.197.268-4']);
  assert.deepEqual(findPii('Aadhaar 2345 6789 0124 e 2345 6789 0125').filter((h) => h.type === 'aadhaar').map((h) => h.value), ['2345 6789 0124']);
  assert.deepEqual(findPii('Cartão 4854 2878 3613 0270').map((h) => [h.type, h.value]), [['card', '4854 2878 3613 0270']]);
  assert.deepEqual(findPii('RUT 12.345.678-4, CURP GOMA800101HDFRRN06, CF RSSMRA85T10A562T').map((h) => h.type), []);
});

test('US SSN (dashed, issued shape) and Spanish DNI/NIE (check letter)', () => {
  assert.deepEqual(findPii('SSN 123-45-6789, DNI 12345678Z, NIE X1234567L').map((h) => [h.type, h.value]), [['ssn', '123-45-6789'], ['dni', '12345678Z'], ['dni', 'X1234567L']]);
  assert.deepEqual(findPii('ref 000-12-3456, 666-12-3456, 12345678A, X1234567A'), []);
});

test('UK National Insurance numbers, without the prefixes never issued', () => {
  assert.deepEqual(findPii('NI: JG 12 34 56 C and AB123456D').map((h) => [h.type, h.value]), [['nino', 'JG 12 34 56 C'], ['nino', 'AB123456D']]);
  assert.deepEqual(findPii('GB123456A, DQ123456A'), []);
});

test('Brazilian CEP with its dash and Canadian postal codes', () => {
  assert.deepEqual(findPii('CEP 29050-545, Toronto M5V 3L9').map((h) => [h.type, h.value]), [['postal', '29050-545'], ['postal', 'M5V 3L9']]);
  assert.deepEqual(findPii('pedido 29050545, versão 12345-678.9, código D5V 3L9'), []);
});

test('UK postcodes with their space', () => {
  assert.deepEqual(findPii('London SW1A 1AA, Manchester M1 1AE').map((h) => [h.type, h.value]), [['postal', 'SW1A 1AA'], ['postal', 'M1 1AE']]);
  assert.deepEqual(findPii('SW1A1AA, model QV1 1AA'), []);
});
