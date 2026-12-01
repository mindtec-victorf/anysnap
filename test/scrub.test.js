'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { plan, residual } = require('../lib/scrub');

const apply = (targets, p) => {
  const out = targets.map((t) => t.text);
  for (const [i, text] of p.edits) out[i] = text;
  return out;
};

test('pii mode replaces personal data and names everywhere, keeps the rest', () => {
  const targets = [
    { text: 'Carlos Pereira', ctx: 'name' },
    { text: 'Edited by Carlos Pereira on 03/11/2024 for 1.234', ctx: 'free' },
    { text: 'mailto:ana@acme.test', ctx: 'attr' },
    { text: 'Shipped', ctx: 'cell' },
  ];
  const p = plan(targets, { mode: 'pii', seed: 's' });
  const out = apply(targets, p);
  assert.notEqual(out[0], 'Carlos Pereira');
  assert.equal(out[1], `Edited by ${out[0]} on 03/11/2024 for 1.234`);
  assert.match(out[2], /^mailto:[a-z]+\.[a-z]+@example\.com$/);
  assert.equal(out[3], 'Shipped');
  assert.equal(p.counts.name, 2);
  assert.equal(p.counts.email, 1);
  assert.deepEqual(residual(out.map((text) => ({ text })), out.join('\n'), p), {});
});

test('all mode replaces cells, inputs and numbers in free text, not labels', () => {
  const targets = [
    { text: 'Shipped', ctx: 'cell' },
    { text: '12345', ctx: 'input' },
    { text: 'Paid 4321 on 15/08/2023', ctx: 'free' },
    { text: 'Orders 2024', ctx: 'label' },
  ];
  const p = plan(targets, { mode: 'all', seed: 's' });
  const out = apply(targets, p);
  assert.match(out[0], /^[A-Z][a-z]{6}$/);
  assert.match(out[1], /^[1-9]\d{4}$/);
  assert.match(out[2], /^Paid \d{4} on \d\d\/\d\d\/\d{4}$/);
  assert.equal(out[3], 'Orders 2024');
  assert.equal(p.counts.data, 3);
});

test('the safety net reports leftovers by type only', () => {
  const targets = [{ text: 'CPF 529.982.247-25', ctx: 'free' }];
  const p = plan(targets, { mode: 'pii', seed: 's' });
  const left = residual(targets, 'CPF 529.982.247-25', p);
  assert.deepEqual(left, { cpf: 2 });
  assert.ok(!JSON.stringify(left).includes('529'));
});

test('a user-menu label that is not a name is left alone', () => {
  const p = plan([{ text: '3 new', ctx: 'user' }], { mode: 'pii', seed: 's' });
  assert.equal(p.edits.length, 0);
});
