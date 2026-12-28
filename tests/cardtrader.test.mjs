import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expansionsFor, productId, sendWishlist } from '../src/cardtrader.js';

const page = (id) => `https://www.cardmarket.com/en/Pokemon/Products?idProduct=${id}`;
const card = {
  id: 'sv8pt5-59', name: 'Umbreon', number: '59', set: { name: 'Prismatic Evolutions' },
  cardmarket: { url: page(1), byVariant: {} },
  special: {
    'reverseHolofoil:masterball-foil': { url: page(2) },
    'holofoil:set-logo-stamp': { url: page(1) },
    'holofoil:cosmos-foil': {},
  },
};
const entry = (variant, c = card) => ({ key: `${c.id}|${variant}`, card: c, variant });
const expansions = [
  { id: 10, game_id: 5, name: 'Prismatic Evolutions' }, { id: 11, game_id: 5, name: 'Fossil' }, { id: 12, game_id: 1, name: 'Fossil' },
  { id: 13, game_id: 5, name: 'Prismatic Evolutions Promos' },
];

function fakeApi(t, answers) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = url.replace('https://api.cardtrader.com/api/v2/', '');
    calls.push({ path, ...options });
    const { status = 200, body } = answers[path] || { status: 404 };
    return new Response(JSON.stringify(body ?? {}), { status });
  });
  return calls;
}

test('productId is the exact print, or null when it cannot be told apart', () => {
  assert.equal(productId(entry('holofoil')), 1);
  assert.equal(productId(entry('reverseHolofoil:masterball-foil')), 2);
  assert.equal(productId(entry('holofoil:set-logo-stamp')), null);
  assert.equal(productId(entry('holofoil:cosmos-foil')), null);
  assert.equal(productId(entry('normal', { ...card, cardmarket: undefined })), null);
});

test('expansionsFor puts the same name first and leaves out other sets', () => {
  const names = (set) => expansionsFor(set, expansions.filter((e) => e.game_id === 5)).map((e) => e.id);
  assert.deepEqual(names('Prismatic Evolutions'), [10, 13]);
  assert.deepEqual(names('Base Set'), []);
  assert.deepEqual(expansionsFor('Pokémon GO', [{ id: 1, name: 'Pokemon Go' }]).map((e) => e.id), [1]);
});

test('sendWishlist creates a private wishlist of exact cards and reports the rest', async (t) => {
  const calls = fakeApi(t, {
    expansions: { body: { array: expansions } },
    'blueprints/export?expansion_id=10': { body: [{ id: 500, card_market_ids: [1, 99], fixed_properties: { collector_number: '059' } }] },
    'blueprints/export?expansion_id=13': { body: [{ id: 501, card_market_ids: [2] }] },
    wishlists: { status: 201 },
  });
  const entries = ['holofoil', 'reverseHolofoil', 'reverseHolofoil:masterball-foil', 'holofoil:cosmos-foil'].map((v) => entry(v));
  const { sent, notFound } = await sendWishlist('secret', 'Umbreon', entries);
  assert.deepEqual(sent.map((e) => e.variant), ['holofoil', 'reverseHolofoil', 'reverseHolofoil:masterball-foil']);
  assert.deepEqual(notFound.map((e) => e.variant), ['holofoil:cosmos-foil']);
  const post = calls.at(-1);
  assert.equal(post.method, 'POST');
  assert.deepEqual(JSON.parse(post.body), { deck: { game_id: 5, name: 'Umbreon', public: false, deck_items_attributes: [
    { blueprint_id: 500, quantity: 1, language: 'en', collector_number: '059', reverse: 'false' },
    { blueprint_id: 500, quantity: 1, language: 'en', collector_number: '059', reverse: 'true' },
    { blueprint_id: 501, quantity: 1, language: 'en' },
  ] } });
  assert.ok(calls.every((c) => c.headers.Authorization === 'Bearer secret'));
  // The only thing it ever changes is the new wishlist.
  assert.deepEqual(calls.filter((c) => c.method !== 'GET').map((c) => c.path), ['wishlists']);
});

test('nothing is created when no card matches, and a bad token is explained', async (t) => {
  const calls = fakeApi(t, { expansions: { body: expansions }, 'blueprints/export?expansion_id=10': { body: [] }, 'blueprints/export?expansion_id=13': { body: [] } });
  const { sent, notFound } = await sendWishlist('secret', 'Umbreon', [entry('holofoil')]);
  assert.deepEqual([sent.length, notFound.length], [0, 1]);
  assert.ok(calls.every((c) => c.path !== 'wishlists'));
  t.mock.restoreAll();
  fakeApi(t, { expansions: { status: 401 } });
  await assert.rejects(sendWishlist('bad', 'Umbreon', [entry('holofoil')]), /did not accept the access token/);
});
