'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fake, fakeDate } = require('../lib/fakes');
const { validCpf, validCnpj, validIban, validSsn, validDni, validCuit, validNit, validAadhaar, validRut, validCurp, validCf, luhn, digits, findPii, cpfCheck, cnpjCheck } = require('../lib/detect');

const shape = (s) => s.replace(/\d/g, '9');

test('known check digits', () => {
  assert.equal(cpfCheck('529982247'), '25');
  assert.equal(cnpjCheck('112223330001'), '81');
  assert.ok(luhn('4111111111111111'));
  assert.ok(!luhn('4111111111111112'));
});

test('CPF fakes keep the mask and have valid check digits', () => {
  for (const v of ['529.982.247-25', '52998224725', '390.533.447-05']) {
    for (const seed of ['a', 'b', 'c', 'd']) {
      const f = fake('cpf', v, seed);
      assert.equal(shape(f), shape(v));
      assert.ok(validCpf(f), f);
      assert.notEqual(f, v);
    }
  }
});

test('CNPJ fakes keep the mask, the 0001 branch and valid check digits', () => {
  for (const v of ['11.222.333/0001-81', '11222333000181']) {
    const f = fake('cnpj', v, 's');
    assert.equal(shape(f), shape(v));
    assert.ok(validCnpj(f), f);
    assert.equal(digits(f).slice(8, 12), '0001');
  }
});

test('card fakes pass Luhn with the same grouping and first digit', () => {
  for (const v of ['4111 1111 1111 1111', '5500-0000-0000-0004', '378282246310005']) {
    const f = fake('card', v, 'z');
    assert.equal(shape(f), shape(v));
    assert.ok(luhn(digits(f)), f);
    assert.equal(f[0], v[0]);
  }
});

test('phone fakes keep the pattern, the country code and the mobile 9', () => {
  for (const v of ['(27) 99876-5432', '+55 27 3222-1100', '27 3222 1100']) {
    const f = fake('phone', v, 'q');
    assert.equal(shape(f), shape(v));
  }
  assert.ok(fake('phone', '+55 27 3222-1100', 'q').startsWith('+55 '));
  assert.match(fake('phone', '(27) 99876-5432', 'q'), /^\(\d\d\) 9\d{4}-\d{4}$/);
});

test('e-mail fakes use example.com', () => {
  assert.match(fake('email', 'someone@acme.test', 's'), /^[a-z]+\.[a-z]+@example\.com$/);
});

test('name fakes keep word count, case and roughly the length', () => {
  const f = fake('name', 'Juliana Albuquerque', 's');
  assert.equal(f.split(' ').length, 2);
  assert.ok(Math.abs(f.length - 19) <= 6, f);
  assert.equal(fake('name', 'JOSE DA SILVA', 's'), fake('name', 'JOSE DA SILVA', 's').toUpperCase());
  assert.match(fake('name', 'JOSE DA SILVA', 's'), / DA /);
});

test('same seed and value give the same fake; another seed changes it', () => {
  assert.equal(fake('cpf', '529.982.247-25', 'k'), fake('cpf', '529.982.247-25', 'k'));
  assert.notEqual(fake('cpf', '529.982.247-25', 'k'), fake('cpf', '529.982.247-25', 'other'));
});

test('date fakes stay valid in the same format', () => {
  for (const [v, re] of [['03/11/2024', /^(\d\d)\/(\d\d)\/\d{4}$/], ['2024-02-29', /^\d{4}-(\d\d)-(\d\d)$/], ['15/08/23', /^(\d\d)\/(\d\d)\/\d\d$/]]) {
    for (const seed of ['1', '2', '3', '4', '5']) {
      const f = fakeDate(v, require('../lib/fakes').stream(seed, 'data', v));
      const m = f.match(re);
      assert.ok(m, f);
      const [a, b] = v.includes('-') ? [m[2], m[1]] : [m[1], m[2]];
      assert.ok(Number(a) >= 1 && Number(a) <= 28 && Number(b) >= 1 && Number(b) <= 12, f);
    }
  }
});

test('data fakes keep digit counts, separators and short words', () => {
  const v = 'R$ 1.234,56 on 03/11/2024 Shipped';
  const f = fake('data', v, 's');
  assert.equal(shape(f).replace(/\p{L}/gu, 'x'), shape(v).replace(/\p{L}/gu, 'x'));
  assert.ok(f.startsWith('R$ '));
  assert.notEqual(f, v);
  assert.equal(fake('number', 'Total 42 items', 's').replace(/\d/g, '9'), 'Total 99 items');
});

test('fakes are detected with the type of the original', () => {
  for (const [type, v] of [['cpf', '529.982.247-25'], ['cnpj', '11.222.333/0001-81'], ['card', '4111 1111 1111 1111'], ['phone', '(27) 99876-5432'], ['email', 'a@b.co']]) {
    const hits = findPii(`x ${fake(type, v, 's')} y`);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].type, type);
  }
});

test('IBAN fakes keep the country, the spacing and valid check digits', () => {
  for (const v of ['GB82 WEST 1234 5698 7654 32', 'DE89370400440532013000', 'PT50 0002 0123 1234 5678 9015 4']) {
    const f = fake('iban', v, 'z');
    assert.notEqual(f, v);
    assert.equal(f.slice(0, 2), v.slice(0, 2));
    assert.equal(f.replace(/[A-Z0-9]/g, 'x'), v.replace(/[A-Z0-9]/g, 'x'));
    assert.ok(validIban(f), f);
  }
});

test('SSN and DNI fakes keep the shape and stay valid', () => {
  for (const v of ['123-45-6789', '078-05-1120']) {
    const f = fake('ssn', v, 'z');
    assert.equal(shape(f), shape(v));
    assert.ok(validSsn(f), f);
    assert.notEqual(f, v);
  }
  for (const v of ['12345678Z', 'X1234567L', '12345678-Z']) {
    const f = fake('dni', v, 'z');
    assert.equal(f.length, v.length);
    assert.equal(/^[XYZ]/.test(f) ? f[0] : '', /^[XYZ]/.test(v) ? v[0] : '');
    assert.ok(validDni(f), f);
  }
});

test('RUT, CUIT, NIT, Aadhaar, CURP and codice fiscale fakes keep the shape and the kept parts, and stay valid', () => {
  for (const v of ['12.345.678-5', '12345678-5', '1.234.567-4']) {
    const f = fake('rut', v, 'z');
    assert.equal(f.replace(/\d/g, '0').slice(0, -1), v.replace(/\d/g, '0').slice(0, -1));
    assert.ok(validRut(f), f);
  }
  for (const v of ['20-12345678-6', '30-71234567-1']) {
    const f = fake('cuit', v, 'z');
    assert.match(f, /^\d{2}-\d{8}-\d$/);
    assert.equal(f.slice(0, 2), v.slice(0, 2));
    assert.ok(validCuit(f), f);
  }
  const n = fake('nit', '800.197.268-4', 'z');
  assert.match(n, /^8\d{2}\.\d{3}\.\d{3}-\d$/);
  assert.ok(validNit(n), n);
  const ad = fake('aadhaar', '2345 6789 0124', 'z');
  assert.match(ad, /^[2-9]\d{3} \d{4} \d{4}$/);
  assert.ok(validAadhaar(ad), ad);
  const c = fake('curp', 'GOMA800101HDFRRN05', 'z');
  assert.ok(validCurp(c), c);
  assert.equal(c.slice(10, 13), 'HDF');
  assert.notEqual(c, 'GOMA800101HDFRRN05');
  for (const v of ['RSSMRA85T10A562S', 'BNCLRA80A41F205X']) {
    const f = fake('cf', v, 'z');
    assert.ok(validCf(f), f);
    assert.equal(f[11], v[11]);
    assert.equal(Number(f.slice(9, 11)) > 40, Number(v.slice(9, 11)) > 40);
  }
});

test('NINO fakes keep the spacing and the final letter', () => {
  for (const v of ['JG 12 34 56 C', 'AB123456D']) {
    const f = fake('nino', v, 'z');
    assert.equal(f.replace(/[A-Z0-9]/g, 'x'), v.replace(/[A-Z0-9]/g, 'x'));
    assert.equal(f.slice(-1), v.slice(-1));
    assert.notEqual(f, v);
    assert.deepEqual(findPii(f).map((h) => h.type), ['nino']);
  }
});

test('postal code fakes keep the kind, the spacing and the region', () => {
  for (const v of ['29050-545', 'M5V 3L9']) {
    const f = fake('postal', v, 'z');
    assert.equal(f.replace(/[0-9]/g, '9').replace(/[A-Z]/g, 'A'), v.replace(/[0-9]/g, '9').replace(/[A-Z]/g, 'A'));
    assert.equal(f[0], v[0]);
    assert.notEqual(f, v);
    assert.deepEqual(findPii(f).map((h) => h.type), ['postal']);
  }
});

test('UK postcode fakes keep the outward part', () => {
  for (const v of ['SW1A 1AA', 'M1 1AE']) {
    const f = fake('postal', v, 'z');
    assert.equal(f.split(' ')[0], v.split(' ')[0]);
    assert.notEqual(f, v);
    assert.deepEqual(findPii(f).map((h) => h.type), ['postal']);
  }
});
