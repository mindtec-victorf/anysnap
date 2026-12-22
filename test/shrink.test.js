'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { shrinkImages, AT_ONCE } = require('../lib/shrink');

/**
 * A browser whose pages take 20 ms to shrink an image and count what runs.
 * @returns {object}
 */
function fake() {
  const b = { running: 0, most: 0, calls: 0, opened: 0, closed: 0 };
  b.newPage = async () => {
    b.opened++;
    return {
      evaluate: async (_, { u, side }) => {
        b.calls++;
        b.most = Math.max(b.most, ++b.running);
        await new Promise((ok) => { setTimeout(ok, 20); });
        b.running--;
        if (u.includes('broken')) throw new Error('page crashed');
        return `small ${side} ${u.slice(-3)}`;
      },
      close: async () => { b.closed++; },
    };
  };
  return b;
}

const image = (tail, size = 400001) => `data:image/png;base64,${'A'.repeat(size)}${tail}`;

test('pages frozen at once share one limit, one hidden page and each equal image', async () => {
  const b = fake();
  const done = new Map();
  const lists = Array.from({ length: 4 }, (_, p) => Array.from({ length: 10 }, (_, i) => image(i < 5 ? `x0${i}` : `p${p}${i}`)));
  await Promise.all(lists.map((l) => shrinkImages(b, l, l.map(() => 0), 2880, done)));
  assert.equal(b.calls, 5 + 4 * 5);
  assert.equal(b.most, AT_ONCE);
  assert.deepEqual([b.opened, b.closed], [1, 1]);
  lists.forEach((l, p) => assert.deepEqual(l, Array.from({ length: 10 }, (_, i) => `small 2880 ${i < 5 ? `x0${i}` : `p${p}${i}`}`)));
});

test('only large raster images are shrunk, to twice the side shown, and a failure keeps the image', async () => {
  const b = fake();
  const kept = [null, 'https://a.test/x.png', image('sml', 30000), 'data:image/svg+xml,' + 'A'.repeat(500000), image('broken')];
  const list = [...kept, image('big'), image('ico', 30000)];
  await shrinkImages(b, list, [0, 0, 900, 0, 0, 500, 100], 2880, new Map());
  assert.deepEqual(list, [...kept, 'small 1000 big', 'small 200 ico']);
});
