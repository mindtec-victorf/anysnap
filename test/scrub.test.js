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

test('the fake of a phone with its country code is never taken for a card, whatever the seed', () => {
  const targets = [{ text: 'Call +55 27 99876-5432', ctx: 'free' }, { text: 'tel:+5527998765432', ctx: 'attr' }];
  for (let i = 0; i < 500; i++) {
    const p = plan(targets, { mode: 'pii', seed: `s${i}` });
    const out = apply(targets, p);
    assert.deepEqual(residual(out.map((text) => ({ text })), out.join('\n'), p), {}, `seed s${i}`);
  }
});

test('in the user area only digits change in a label that is not a name', () => {
  const targets = [{ text: '3 new', ctx: 'user' }, { text: '0001', ctx: 'user' }];
  const out = apply(targets, plan(targets, { mode: 'pii', seed: 's' }));
  assert.match(out[0], /^\d new$/);
  assert.match(out[1], /^\d{4}$/);
  assert.notEqual(out[1], '0001');
});

test('avatar initials follow the fake name, in text and attributes, anywhere on the page', () => {
  const targets = [{ text: 'Fernanda Lima', ctx: 'user' }, { text: ' FL ', ctx: 'free' }, { text: 'FL', ctx: 'attr' }, { text: 'Carlos Alberto Pereira', ctx: 'name' }, { text: 'CAP', ctx: 'cell' }, { text: 'CP', ctx: 'attr' }, { text: 'MA', ctx: 'free' }];
  const p = plan(targets, { mode: 'pii', seed: 's' });
  const out = apply(targets, p);
  const ini = (n, three) => { const w = n.split(' ').filter((x) => !/^(da|de|do|das|dos|e)$/i.test(x)); return (w[0][0] + (three ? w[1][0] : '') + w[w.length - 1][0]).toUpperCase(); };
  assert.equal(out[1], ` ${ini(out[0])} `);
  assert.equal(out[2], ini(out[0]));
  assert.equal(out[4], ini(out[3], true));
  assert.equal(out[5], ini(out[3]));
  assert.equal(out[6], 'MA');
});
