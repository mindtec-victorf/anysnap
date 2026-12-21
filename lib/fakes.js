'use strict';
const crypto = require('crypto');
const { cpfCheck, cnpjCheck, ibanCheck, dniLetter, rutCheck, curpCheck, cfCheck, cuitCheck, nitCheck, verhoeffCheck, luhn, digits } = require('./detect');

const FIRST = ['Ana', 'Bia', 'Caio', 'Davi', 'Enzo', 'Igor', 'Ivo', 'Luan', 'Lara', 'Rui', 'Nina', 'Otto', 'Alice', 'Bruno', 'Carla', 'Diego', 'Elisa', 'Fábio', 'Gabriel', 'Helena', 'Heitor', 'Isabel', 'Joana', 'Júlia', 'Lucas', 'Marta', 'Mateus', 'Paulo', 'Renata', 'Sofia', 'Tiago', 'Valéria', 'Vinícius', 'Beatriz', 'Leonardo', 'Fernanda', 'Rodrigo', 'Gustavo', 'Patrícia', 'Cristiano', 'Alessandra', 'Guilherme', 'Valentina', 'Bernardo', 'Rafaela', 'Murilo', 'Daniela', 'Henrique', 'Larissa', 'Marcelo'];
const LAST = ['Sá', 'Luz', 'Dias', 'Melo', 'Reis', 'Lima', 'Rocha', 'Costa', 'Souza', 'Pires', 'Nunes', 'Moura', 'Alves', 'Gomes', 'Braga', 'Duarte', 'Barros', 'Campos', 'Cardoso', 'Freitas', 'Martins', 'Pereira', 'Ribeiro', 'Teixeira', 'Monteiro', 'Carvalho', 'Oliveira', 'Fernandes', 'Rodrigues', 'Albuquerque', 'Nascimento', 'Cavalcanti', 'Vasconcelos', 'Figueiredo', 'Magalhães'];
const CONS = 'bcdfglmnprstv';
const VOW = 'aeiou';

/**
 * Builds a deterministic random source for one real value: HMAC-SHA256 of the seed over the type and value.
 * @param {string} seed
 * @param {string} type
 * @param {string} value
 * @returns {(n: number) => number} returns an integer in [0, n)
 */
function stream(seed, type, value) {
  let block = 0, buf = Buffer.alloc(0), pos = 0;
  return (n) => {
    if (pos + 4 > buf.length) {
      buf = crypto.createHmac('sha256', String(seed)).update(`${type}\0${value}\0${block++}`).digest();
      pos = 0;
    }
    const x = buf.readUInt32BE(pos);
    pos += 4;
    return x % n;
  };
}

/** Writes `ds` into the digit positions of `template`, keeping every other character. */
function intoMask(template, ds) {
  let i = 0;
  return template.replace(/\d/g, () => ds[i++]);
}

/** Returns `n` random digits, the first one non-zero. */
function randomDigits(rnd, n) {
  let s = String(1 + rnd(9));
  while (s.length < n) s += rnd(10);
  return s.slice(0, n);
}

/**
 * A CPF with valid check digits in the same mask as `original` (masked or bare).
 * @param {string} original
 * @param {(n: number) => number} rnd
 * @returns {string}
 */
function fakeCpf(original, rnd) {
  let nine;
  do nine = randomDigits(rnd, 9); while (/^(\d)\1+$/.test(nine));
  return intoMask(original, nine + cpfCheck(nine));
}

/**
 * A CNPJ with valid check digits in the same mask as `original`; keeps the branch number 0001 when present.
 * @param {string} original
 * @param {(n: number) => number} rnd
 * @returns {string}
 */
function fakeCnpj(original, rnd) {
  const branch = digits(original).slice(8, 12) === '0001' ? '0001' : randomDigits(rnd, 4);
  const twelve = randomDigits(rnd, 8) + branch;
  return intoMask(original, twelve + cnpjCheck(twelve));
}

/**
 * An IBAN with valid check digits, the same country, length and spacing as `original`; each digit of the account part
 * becomes a random digit and each letter a random capital letter.
 * @param {string} original
 * @param {(n: number) => number} rnd
 * @returns {string}
 */
function fakeIban(original, rnd) {
  const country = original.slice(0, 2);
  const bban = original.replace(/ /g, '').slice(4).replace(/[A-Z0-9]/g, (c) => (/\d/.test(c) ? String(rnd(10)) : String.fromCharCode(65 + rnd(26))));
  const plain = country + ibanCheck(country, bban) + bban;
  let i = 0;
  return original.replace(/[A-Z0-9]/g, () => plain[i++]);
}

/**
 * A US Social Security number in the dashed form, with an area of 001 to 665 or 667 to 899, a group of 01 to 99 and a
 * serial of 0001 to 9999.
 * @param {string} original
 * @param {(n: number) => number} rnd
 * @returns {string}
 */
function fakeSsn(original, rnd) {
  let area;
  do area = 1 + rnd(899); while (area === 666);
  return `${String(area).padStart(3, '0')}-${String(1 + rnd(99)).padStart(2, '0')}-${String(1 + rnd(9999)).padStart(4, '0')}`;
}

/**
 * A Spanish DNI or NIE of the same kind and spacing as `original` (same NIE letter), with a matching check letter.
 * @param {string} original
 * @param {(n: number) => number} rnd
 * @returns {string}
 */
function fakeDni(original, rnd) {
  const lead = /^[XYZ]/.test(original) ? original[0] : '';
  let body = lead;
  while (body.length < 8) body += rnd(10);
  return body + (original.includes('-') ? '-' : '') + dniLetter(body);
}

/**
 * A Chilean RUT with as many digits and the same dots as `original`, its first digit non-zero, with a matching check character.
 * @param {string} original
 * @param {(n: number) => number} rnd
 * @returns {string}
 */
function fakeRut(original, rnd) {
  const [mask] = original.split('-');
  const body = randomDigits(rnd, digits(mask).length);
  return intoMask(mask, body) + '-' + rutCheck(body);
}

/**
 * An Argentine CUIT or CUIL with the same type prefix as `original` (20, 27, 30...) and eight random digits, with a
 * matching check digit.
 * @param {string} original
 * @param {(n: number) => number} rnd
 * @returns {string}
 */
function fakeCuit(original, rnd) {
  const head = original.slice(0, 2) + randomDigits(rnd, 8);
  return `${head.slice(0, 2)}-${head.slice(2)}-${cuitCheck(head)}`;
}

/**
 * A Colombian NIT written 000.000.000-0 like `original`, keeping its first digit (the kind of taxpayer), with a matching
 * check digit.
 * @param {string} original
 * @param {(n: number) => number} rnd
 * @returns {string}
 */
function fakeNit(original, rnd) {
  let body = original[0];
  while (body.length < 9) body += rnd(10);
  return `${body.slice(0, 3)}.${body.slice(3, 6)}.${body.slice(6)}-${nitCheck(body)}`;
}

/**
 * An Indian Aadhaar number written 0000 0000 0000 like `original`: eleven random digits, the first 2-9, and a matching
 * Verhoeff check digit.
 * @param {string} original
 * @param {(n: number) => number} rnd
 * @returns {string}
 */
function fakeAadhaar(original, rnd) {
  let body = String(2 + rnd(8));
  while (body.length < 11) body += rnd(10);
  const d = body + verhoeffCheck(body);
  return `${d.slice(0, 4)} ${d.slice(4, 8)} ${d.slice(8)}`;
}

const UP = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const pick = (rnd, set) => set[rnd(set.length)];

/** Returns a random day of month 01-28 and month 01-12 as [day, month] strings. */
const dayMonth = (rnd) => [String(1 + rnd(28)).padStart(2, '0'), String(1 + rnd(12)).padStart(2, '0')];

/**
 * A Mexican CURP of the same sex, state and century mark as `original`: random name letters (a vowel second), a random birth
 * date and random inner consonants, with a matching check digit.
 * @param {string} original
 * @param {(n: number) => number} rnd
 * @returns {string}
 */
function fakeCurp(original, rnd) {
  const [d, m] = dayMonth(rnd);
  const head = pick(rnd, UP) + pick(rnd, 'AEIOU') + pick(rnd, UP) + pick(rnd, UP) + String(rnd(100)).padStart(2, '0') + m + d
    + original.slice(10, 13) + pick(rnd, 'BCDFGHJKLMNPQRSTVWXZ') + pick(rnd, 'BCDFGHJKLMNPQRSTVWXZ') + pick(rnd, 'BCDFGHJKLMNPQRSTVWXZ') + original[16];
  return head + curpCheck(head);
}

/**
 * An Italian codice fiscale of the same sex (day above 40 for women) and birthplace letter as `original`: random name letters,
 * year, month, day and town digits, with a matching check letter.
 * @param {string} original
 * @param {(n: number) => number} rnd
 * @returns {string}
 */
function fakeCf(original, rnd) {
  const real = (c) => 'LMNPQRSTUV'.indexOf(c) >= 0 ? String('LMNPQRSTUV'.indexOf(c)) : c;
  const woman = Number(real(original[9]) + real(original[10])) > 40;
  let name = '';
  while (name.length < 6) name += pick(rnd, UP);
  const [d] = dayMonth(rnd);
  const head = name + String(rnd(100)).padStart(2, '0') + pick(rnd, 'ABCDEHLMPRST') + (woman ? String(Number(d) + 40) : d)
    + original[11] + String(rnd(1000)).padStart(3, '0');
  return head + cfCheck(head);
}

/**
 * A UK National Insurance number with the same spacing as `original`: prefix AB, CE or WP, six random digits and the same
 * final letter.
 * @param {string} original
 * @param {(n: number) => number} rnd
 * @returns {string}
 */
function fakeNino(original, rnd) {
  const body = ['AB', 'CE', 'WP'][rnd(3)] + randomDigits(rnd, 6);
  let i = 0;
  return original.slice(0, -1).replace(/[A-Z0-9]/g, () => body[i++]) + original.slice(-1);
}

/**
 * A postal code of the same kind as `original`: a CEP keeps its first digit (the region), a Canadian code its first letter
 * (the province) and a UK postcode its outward part (before the space); every other letter and digit is random, letters
 * staying letters and digits staying digits.
 * @param {string} original
 * @param {(n: number) => number} rnd
 * @returns {string}
 */
function fakePostal(original, rnd) {
  const L = 'ABCEGHJKLMNPRSTVWXYZ';
  const keep = /^[A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2}$/.test(original) && !/^[A-Z]\d[A-Z] \d[A-Z]\d$/.test(original) ? original.indexOf(' ') : 1;
  const U = 'ABDEFGHJLNPQRSTUWXYZ';
  return original.replace(/[A-Z0-9]/g, (c, i) => (i < keep ? c : /\d/.test(c) ? String(rnd(10)) : (keep > 1 ? U : L)[rnd((keep > 1 ? U : L).length)]));
}

/**
 * A card number passing Luhn, with the same first digit, length and grouping as `original`.
 * @param {string} original
 * @param {(n: number) => number} rnd
 * @returns {string}
 */
function fakeCard(original, rnd) {
  const d = digits(original);
  let body = d[0];
  while (body.length < d.length - 1) body += rnd(10);
  for (let c = 0; c < 10; c++) if (luhn(body + c)) return intoMask(original, body + c);
  return intoMask(original, body + '0');
}

/**
 * A phone with the same pattern: country code kept, each digit group starting non-zero, a leading mobile 9 kept, and never
 * the digits of a valid card number (13 to 19 digits that pass Luhn).
 * @param {string} original
 * @param {(n: number) => number} rnd
 * @returns {string}
 */
function fakePhone(original, rnd) {
  const cc = (original.match(/^\+\d{1,3}/) || [''])[0];
  const rest = original.slice(cc.length);
  const total = digits(rest).length;
  let made;
  do {
    let k = 0;
    made = cc + rest.replace(/\d/g, (c, at) => {
      const i = k++;
      if (i === total - 9 && c === '9') return '9';
      const groupStart = at === 0 || /\D/.test(rest[at - 1]);
      return String(groupStart ? 1 + rnd(9) : rnd(10));
    });
  } while (digits(made).length >= 13 && luhn(digits(made)));
  return made;
}

/** Strips accents and lowercases a name for an e-mail address. */
const ascii = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * An e-mail like `<name>.<surname>@example.com`.
 * @param {string} _original
 * @param {(n: number) => number} rnd
 * @returns {string}
 */
function fakeEmail(_original, rnd) {
  return `${ascii(FIRST[rnd(FIRST.length)])}.${ascii(LAST[rnd(LAST.length)])}@example.com`;
}

/** Picks the name of `list` closest in length to `len`, varying among the closest ones. */
function closest(list, len, rnd) {
  const best = Math.min(...list.map((w) => Math.abs(w.length - len)));
  const pool = list.filter((w) => Math.abs(w.length - len) <= best + 1);
  return pool[rnd(pool.length)];
}

/** Applies the capitalization style of `model` (UPPER, lower or Title) to `word`. */
function caseLike(model, word) {
  if (model.length > 1 && model === model.toUpperCase() && model !== model.toLowerCase()) return word.toUpperCase();
  if (model === model.toLowerCase() && model !== model.toUpperCase()) return word.toLowerCase();
  return word;
}

/**
 * A Brazilian person name with the same number of words, each of similar length and capitalization.
 * @param {string} original
 * @param {(n: number) => number} rnd
 * @returns {string}
 */
function fakeName(original, rnd) {
  const words = original.trim().split(/\s+/);
  if (words.length === 1 && words[0].length <= 3 && /^[A-ZÀ-Ý]+$/.test(words[0])) return shapeWord(words[0], rnd);
  const used = new Set();
  return words.map((w, i) => {
    if (/^(da|de|do|das|dos|e)$/i.test(w)) return w;
    const list = (i === 0 ? FIRST : LAST).filter((x) => !used.has(x));
    const pick = closest(list, w.length, rnd);
    used.add(pick);
    return caseLike(w, pick);
  }).join(' ');
}

/** A pronounceable word with the same length and per-letter case as `word`. */
function shapeWord(word, rnd) {
  let out = '';
  for (let i = 0; i < word.length; i++) {
    const c = i % 2 === 0 ? CONS[rnd(CONS.length)] : VOW[rnd(VOW.length)];
    out += word[i] === word[i].toUpperCase() && word[i] !== word[i].toLowerCase() ? c.toUpperCase() : c;
  }
  return out;
}

/** Replaces every digit run keeping its length; a run that started non-zero stays non-zero. */
function shapeDigits(s, rnd) {
  return s.replace(/\d+/g, (run) => [...run].map((c, i) => (i === 0 && c !== '0' ? 1 + rnd(9) : rnd(10))).join(''));
}

const DATE = /\b(\d{1,2})([\/.-])(\d{1,2})\2(\d{4}|\d{2})\b|\b(\d{4})-(\d{2})-(\d{2})\b/g;
const TIME = /\b([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?\b/g;

/** Pads `n` to the width of `model`, keeping the model's zero padding. */
const pad = (n, model) => (model.length === 2 ? String(n).padStart(2, '0') : String(n));

/**
 * A valid date in the same format as `original` (dd/mm/yyyy, mm/dd/yyyy, yyyy-mm-dd, two-digit years), within three years.
 * @param {string} original
 * @param {(n: number) => number} rnd
 * @returns {string}
 */
function fakeDate(original, rnd) {
  DATE.lastIndex = 0;
  const m = DATE.exec(original);
  if (!m) return shapeDigits(original, rnd);
  const day = 1 + rnd(28), month = 1 + rnd(12);
  if (m[5]) {
    const y = Number(m[5]) - 3 + rnd(7);
    return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  const [, a, sep, b, yy] = m;
  const dayFirst = Number(b) <= 12 || Number(a) > 12;
  const year = yy.length === 4 ? String(Number(yy) - 3 + rnd(7)) : String((Number(yy) + 97 + rnd(7)) % 100).padStart(2, '0');
  const first = dayFirst ? day : month, second = dayFirst ? month : day;
  return `${pad(first, a)}${sep}${pad(second, b)}${sep}${year}`;
}

/** A valid time in the same format as `original`. */
function fakeTime(original, rnd) {
  TIME.lastIndex = 0;
  const m = TIME.exec(original);
  const h = rnd(24), mi = rnd(60), s = rnd(60);
  return `${pad(h, m[1])}:${String(mi).padStart(2, '0')}${m[3] ? ':' + String(s).padStart(2, '0') : ''}`;
}

/**
 * Same-shape fake of any data text: dates and times stay valid, digits keep their count, words stay pronounceable with the same length and case.
 * @param {string} original
 * @param {(n: number) => number} rnd
 * @param {{words?: boolean}} [opts] words: also replace words of three or more letters (default true)
 * @returns {string}
 */
function fakeShape(original, rnd, { words = true } = {}) {
  const parts = [];
  const re = new RegExp(`${DATE.source}|${TIME.source}`, 'g');
  const plain = (s) => {
    const d = shapeDigits(s, rnd);
    return words ? d.replace(/\p{L}{3,}/gu, (w) => shapeWord(w, rnd)) : d;
  };
  let last = 0;
  for (const m of original.matchAll(re)) {
    parts.push(plain(original.slice(last, m.index)));
    parts.push(/:/.test(m[0]) ? fakeTime(m[0], rnd) : fakeDate(m[0], rnd));
    last = m.index + m[0].length;
  }
  parts.push(plain(original.slice(last)));
  return parts.join('');
}

const MAKERS = { email: fakeEmail, cpf: fakeCpf, cnpj: fakeCnpj, phone: fakePhone, card: fakeCard, iban: fakeIban, ssn: fakeSsn, dni: fakeDni, nino: fakeNino, rut: fakeRut, curp: fakeCurp, cf: fakeCf, cuit: fakeCuit, nit: fakeNit, aadhaar: fakeAadhaar, postal: fakePostal, name: fakeName, data: fakeShape };

/**
 * Deterministic fake for a real value: same seed, type and value always give the same fake.
 * @param {'email'|'cpf'|'cnpj'|'phone'|'card'|'iban'|'ssn'|'dni'|'nino'|'rut'|'curp'|'cf'|'cuit'|'nit'|'aadhaar'|'postal'|'name'|'data'|'number'} type number: only digits, dates and times change
 * @param {string} value
 * @param {string} seed
 * @returns {string}
 */
function fake(type, value, seed) {
  const rnd = stream(seed, type, value);
  if (type === 'number') return fakeShape(value, rnd, { words: false });
  return MAKERS[type](value, rnd);
}

module.exports = { fake, stream, fakeCpf, fakeCnpj, fakeCard, fakeIban, fakeSsn, fakeDni, fakeNino, fakeRut, fakeCurp, fakeCf, fakeCuit, fakeNit, fakeAadhaar, fakePostal, fakePhone, fakeEmail, fakeName, fakeShape, fakeDate, DATE, TIME };
