'use strict';

const NAME_HEADER = '^(full ?name|name|nome|client|cliente|customer|user|usu[aá]rio|person|pessoa|contact|contato|associad[oa]|owner|respons[aá]vel)$';
const USER_SELECTORS = ['[data-user]', '[class*=user-name]', '[class*=username]', '[class*=userName]', 'header [class*=user]', 'nav [class*=user]', '[role=banner] [class*=user]', '[aria-label*="account" i]'];
const PII_TYPES = ['email', 'cpf', 'cnpj', 'phone', 'card', 'iban', 'ssn', 'dni', 'nino', 'rut', 'curp', 'cf', 'cuit', 'nit', 'aadhaar', 'postal', 'name'];

const PATTERNS = [
  ['email', /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g],
  ['iban', /(?<![\w-])[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?(?![\w-])/g],
  ['ssn', /(?<![\w.\/-])\d{3}-\d{2}-\d{4}(?![\w\/-])/g],
  ['nino', /(?<![\w-])[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z] ?\d{2} ?\d{2} ?\d{2} ?[A-D](?![\w-])/g],
  ['postal', /(?<![\w.\/-])(?:\d{5}-\d{3}|[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z] \d[ABCEGHJ-NPRSTV-Z]\d|[A-PR-UWYZ][A-HK-Y]?\d[A-HJKPSTUW\d]? \d[ABD-HJLNP-UW-Z]{2})(?![\w\/-]|\.\d)/g],
  ['dni', /(?<![\w.\/-])[XYZ]?\d{7,8}-?[A-Z](?![\w\/-])/g],
  ['curp', /(?<![\w-])[A-Z][AEIOUX][A-Z]{2}\d{6}[HMX][A-Z]{2}[B-DF-HJ-NP-TV-Z]{3}[A-Z\d]\d(?![\w-])/g],
  ['cf', /(?<![\w-])[A-Z]{6}[\dLMNP-V]{2}[A-EHLMPR-T][\dLMNP-V]{2}[A-Z][\dLMNP-V]{3}[A-Z](?![\w-])/g],
  ['aadhaar', /(?<![\w.\/-]|\d )[2-9]\d{3} \d{4} \d{4}(?![\w\/-]| \d)/g],
  ['nit', /(?<![\w.\/-])\d{3}\.\d{3}\.\d{3}-\d(?![\w\/-])/g],
  ['cuit', /(?<![\w.\/-])(?:20|23|24|27|30|33|34)-\d{8}-\d(?![\w\/-])/g],
  ['rut', /(?<![\w.\/-])\d{1,2}(?:\.\d{3}){2}-[\dK](?![\w\/-])|(?<![\w.\/-])\d{7,8}-[\dK](?![\w\/-])/g],
  ['cnpj', /(?<![\w.\/-])\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}(?![\w\/-])/g],
  ['cpf', /(?<![\w.\/-])\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?![\w\/-])/g],
  ['card', /(?<![\w.-])\d(?:[ -]?\d){12,18}(?![\w-])/g],
  ['phone', /(?<![\w+.\/])(?:\+\d{1,3}[\s-]?)?\(?\d{2}\)?[\s-]?9?\d{4}[\s-]?\d{4}(?![\w\/])/g],
];

/** Returns the digits of `s` as a string. */
const digits = (s) => String(s).replace(/\D/g, '');

/** True when a digit string passes the Luhn check. */
function luhn(d) {
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
  }
  return d.length > 0 && sum % 10 === 0;
}

/** Computes the two CPF check digits for the first nine digits. */
function cpfCheck(nine) {
  const dv = (base) => {
    let s = 0;
    for (let i = 0; i < base.length; i++) s += Number(base[i]) * (base.length + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  const d1 = dv(nine);
  return `${d1}${dv(nine + d1)}`;
}

/** Computes the two CNPJ check digits for the first twelve digits. */
function cnpjCheck(twelve) {
  const dv = (base) => {
    const w = base.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let s = 0;
    for (let i = 0; i < base.length; i++) s += Number(base[i]) * w[i];
    const r = s % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = dv(twelve);
  return `${d1}${dv(twelve + d1)}`;
}

/** True when `s` holds a CPF with valid check digits. */
const validCpf = (s) => { const d = digits(s); return d.length === 11 && !/^(\d)\1+$/.test(d) && cpfCheck(d.slice(0, 9)) === d.slice(9); };

/** True when `s` holds a CNPJ with valid check digits. */
const validCnpj = (s) => { const d = digits(s); return d.length === 14 && !/^(\d)\1+$/.test(d) && cnpjCheck(d.slice(0, 12)) === d.slice(12); };

/**
 * Returns the two check digits of an IBAN made of `country` and `bban` (ISO 13616, mod 97).
 * @param {string} country two capital letters
 * @param {string} bban account part, capital letters and digits
 * @returns {string}
 */
function ibanCheck(country, bban) {
  const num = (bban + country + '00').replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let r = 0;
  for (const ch of num) r = (r * 10 + Number(ch)) % 97;
  return String(98 - r).padStart(2, '0');
}

/** True when `s`, without spaces, is 15 to 34 characters long and its check digits match. */
const validIban = (s) => { const t = String(s).replace(/ /g, ''); return t.length >= 15 && t.length <= 34 && ibanCheck(t.slice(0, 2), t.slice(4)) === t.slice(2, 4); };

const DNI_LETTERS = 'TRWAGMYFPDXBNJZSQVHLCKE';

/**
 * Returns the check letter of a Spanish DNI (8 digits) or NIE (X, Y or Z then 7 digits).
 * @param {string} body the number without its letter
 * @returns {string}
 */
const dniLetter = (body) => DNI_LETTERS[Number(body.replace(/^[XYZ]/, (c) => 'XYZ'.indexOf(c))) % 23];

/** True when `s` is a DNI or NIE whose check letter matches. */
const validDni = (s) => { const t = String(s).replace('-', ''); const body = t.slice(0, -1); return (/^\d{8}$/.test(body) || /^[XYZ]\d{7}$/.test(body)) && dniLetter(body) === t.slice(-1); };

/**
 * Returns the check character of a Chilean RUT body (digits only): mod 11 of the digits weighted 2 to 7 from the right, as
 * '0'-'9' or 'K'.
 * @param {string} body
 * @returns {string}
 */
function rutCheck(body) {
  let sum = 0;
  for (let i = 0; i < body.length; i++) sum += Number(body[body.length - 1 - i]) * (2 + (i % 6));
  const v = 11 - (sum % 11);
  return v === 11 ? '0' : v === 10 ? 'K' : String(v);
}

/** True when `s` is a Chilean RUT (with or without dots, with its dash) whose check character matches. */
const validRut = (s) => { const [body, dv] = String(s).replace(/\./g, '').split('-'); return rutCheck(body) === dv; };

const CURP_CHARS = '0123456789ABCDEFGHIJKLMNÑOPQRSTUVWXYZ';

/**
 * Returns the check digit of the first 17 characters of a Mexican CURP: each character's value in 0-9, A-N, Ñ, O-Z weighted
 * 18 down to 2, then (10 - sum mod 10) mod 10.
 * @param {string} head
 * @returns {string}
 */
function curpCheck(head) {
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += CURP_CHARS.indexOf(head[i]) * (18 - i);
  return String((10 - (sum % 10)) % 10);
}

/** True when `s` is a Mexican CURP whose check digit matches. */
const validCurp = (s) => curpCheck(s) === String(s)[17];

const CF_ODD = [1, 0, 5, 7, 9, 13, 15, 17, 19, 21, 2, 4, 18, 20, 11, 3, 6, 8, 12, 14, 16, 10, 22, 25, 24, 23];

/**
 * Returns the check letter of the first 15 characters of an Italian codice fiscale: characters in odd places count by the
 * official odd table, those in even places by their value (digits 0-9, letters A=0 to Z=25), and the sum mod 26 is a letter.
 * @param {string} head
 * @returns {string}
 */
function cfCheck(head) {
  let sum = 0;
  for (let i = 0; i < 15; i++) {
    const c = head[i], v = /\d/.test(c) ? Number(c) : c.charCodeAt(0) - 65;
    sum += i % 2 === 0 ? CF_ODD[v] : v;
  }
  return String.fromCharCode(65 + (sum % 26));
}

/** True when `s` is an Italian codice fiscale whose check letter matches. */
const validCf = (s) => cfCheck(s) === String(s)[15];

/**
 * Returns the check digit of the first 10 digits of an Argentine CUIT or CUIL: 11 minus the sum of the digits weighted
 * 5, 4, 3, 2, 7, 6, 5, 4, 3, 2 mod 11, with 11 as 0 and 10 as 9.
 * @param {string} head
 * @returns {string}
 */
function cuitCheck(head) {
  let sum = 0;
  for (let i = 0; i < 10; i++) sum += Number(head[i]) * [5, 4, 3, 2, 7, 6, 5, 4, 3, 2][i];
  const v = 11 - (sum % 11);
  return String(v === 11 ? 0 : v === 10 ? 9 : v);
}

/** True when `s` is a dashed Argentine CUIT or CUIL whose check digit matches. */
const validCuit = (s) => { const d = digits(s); return cuitCheck(d) === d[10]; };

/**
 * Returns the check digit of a Colombian NIT body (digits only): the digits weighted 3, 7, 13, 17, 19, 23, 29, 37, 41, 43,
 * 47, 53, 59, 67, 71 from the right, then 11 minus the sum mod 11 when that rest is above 1, else the rest.
 * @param {string} body
 * @returns {string}
 */
function nitCheck(body) {
  const w = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];
  let sum = 0;
  for (let i = 0; i < body.length; i++) sum += Number(body[body.length - 1 - i]) * w[i];
  const rest = sum % 11;
  return String(rest > 1 ? 11 - rest : rest);
}

/** True when `s` is a Colombian NIT written 000.000.000-0 whose check digit matches. */
const validNit = (s) => { const d = digits(s); return nitCheck(d.slice(0, -1)) === d.slice(-1); };

const VD = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6], [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1], [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4], [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]];
const VP = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2], [8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1], [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8]];
const VINV = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9];

/**
 * Returns the Verhoeff check digit of a digit string, as used by India's Aadhaar number.
 * @param {string} body
 * @returns {string}
 */
function verhoeffCheck(body) {
  let c = 0;
  for (let i = 0; i < body.length; i++) c = VD[c][VP[(i + 1) % 8][Number(body[body.length - 1 - i])]];
  return String(VINV[c]);
}

/** True when `s` is an Aadhaar number (12 digits, first 2-9) whose Verhoeff check digit matches. */
const validAadhaar = (s) => { const d = digits(s); return /^[2-9]\d{11}$/.test(d) && verhoeffCheck(d.slice(0, -1)) === d[11]; };

/** True when `s` is a US Social Security number of an issued shape: area not 000, 666 or 900-999, group not 00, serial not 0000. */
const validSsn = (s) => { const [a, g, n] = String(s).split('-'); return a !== '000' && a !== '666' && a[0] !== '9' && g !== '00' && n !== '0000'; };

/** Decides whether a regex hit of `type` is personal data, and which type it really is. */
function classify(type, value) {
  const masked = /\D/.test(value);
  if (type === 'cnpj') return masked || validCnpj(value) ? 'cnpj' : null;
  if (type === 'cpf') return masked || validCpf(value) ? 'cpf' : null;
  if (type === 'ssn') return validSsn(value) ? 'ssn' : null;
  if (type === 'nino') return /^(BG|GB|NK|KN|TN|NT|ZZ)/.test(value) ? null : 'nino';
  if (type === 'dni') return validDni(value) ? 'dni' : null;
  if (type === 'rut') return validRut(value) ? 'rut' : null;
  if (type === 'curp') return validCurp(value) ? 'curp' : null;
  if (type === 'cf') return validCf(value) ? 'cf' : null;
  if (type === 'cuit') return validCuit(value) ? 'cuit' : null;
  if (type === 'nit') return validNit(value) ? 'nit' : null;
  if (type === 'aadhaar') return validAadhaar(value) ? 'aadhaar' : null;
  if (type === 'iban') return validIban(value) ? 'iban' : null;
  if (type === 'card') { const d = digits(value); return d.length >= 13 && d.length <= 19 && luhn(d) ? 'card' : null; }
  return type;
}

/**
 * Finds personal data in a text: e-mail, IBAN (check digits), US SSN (dashed), Spanish DNI/NIE (check letter), UK National Insurance number, Chilean RUT, Mexican CURP, Italian codice fiscale, Argentine CUIT/CUIL, Colombian NIT and Indian Aadhaar written 0000 0000 0000 (check character), Brazilian CEP (00000-000) and Canadian postal code (A1A 1A1), UK postcode with its space (SW1A 1AA), CPF, CNPJ, card (Luhn) and phone, without overlaps.
 * @param {string} text
 * @returns {{type: string, start: number, end: number, value: string}[]}
 */
function findPii(text) {
  const hits = [];
  const free = (s, e) => hits.every((h) => e <= h.start || s >= h.end);
  for (const [type, re] of PATTERNS) {
    for (const m of String(text).matchAll(re)) {
      const start = m.index, end = start + m[0].length;
      const real = classify(type, m[0]);
      if (real && free(start, end)) hits.push({ type: real, start, end, value: m[0] });
    }
  }
  return hits.sort((a, b) => a.start - b.start);
}

/**
 * True when a table header names a column of person names.
 * @param {string} header
 * @returns {boolean}
 */
const isNameHeader = (header) => new RegExp(NAME_HEADER, 'i').test(String(header).trim());

module.exports = { NAME_HEADER, USER_SELECTORS, PII_TYPES, findPii, isNameHeader, luhn, cpfCheck, cnpjCheck, ibanCheck, dniLetter, rutCheck, curpCheck, cfCheck, cuitCheck, nitCheck, verhoeffCheck, validCpf, validCnpj, validIban, validDni, validRut, validCurp, validCf, validCuit, validNit, validAadhaar, validSsn, digits };
