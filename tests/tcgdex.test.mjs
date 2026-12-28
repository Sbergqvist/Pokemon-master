import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, expandEntries, marketPriceDkk } from '../src/lib.js';
import { createClient, savedCardId, toCard } from '../src/tcgdex.js';

const settings = { ...DEFAULT_SETTINGS, eurToDkk: 7.5, usdToDkk: 7 };
const cm = (idProduct, trend, trendHolo = 0) => ({ idProduct, unit: 'EUR', trend, low: trend / 2, avg30: trend, 'trend-holo': trendHolo });
const tcp = (prices) => ({ unit: 'USD', updated: '2026-12-28', ...prices });

const common = {
  id: 'sv08-060', localId: '060', name: 'Umbreon', category: 'Pokemon', rarity: 'Rare', illustrator: 'A. Rtist',
  dexId: [197], image: 'https://assets.tcgdex.net/en/sv/sv08/060',
  set: { id: 'sv08', name: 'Surging Sparks', cardCount: { official: 191, total: 252 } },
  variants_detailed: [
    { type: 'holo', size: 'standard', variantId: 'a', pricing: { cardmarket: cm(1, 4, 9), tcgplayer: tcp({ holofoil: { marketPrice: 5 }, 'reverse-holofoil': { marketPrice: 6 } }) } },
    { type: 'reverse', size: 'standard', variantId: 'b', pricing: { cardmarket: cm(1, 4, 9), tcgplayer: null } },
    { type: 'holo', size: 'standard', foil: 'cosmos', variantId: 'c', pricing: { cardmarket: cm(2, 50) } },
    { type: 'holo', size: 'jumbo', variantId: 'd' },
  ],
  pricing: { cardmarket: cm(1, 4, 9), tcgplayer: null },
};
const setInfo = { id: 'sv08', releaseDate: '2024-11-08', serie: { id: 'sv', name: 'Scarlet & Violet' } };

test('card ids match the ones in saved collections', () => {
  for (const [set, number, saved] of [
    ['base1', '4', 'base1-4'], ['swsh7', '94', 'swsh7-94'], ['swshp', 'SWSH085', 'swshp-SWSH085'],
    ['sv08', '060', 'sv8-60'], ['sv03.5', '003', 'sv3pt5-3'], ['sv10', '001', 'sv10-1'], ['me02.5', '010', 'me2pt5-10'],
    ['swsh12.5gg', 'GG01', 'swsh12pt5gg-GG01'], ['sv10.5w', '100', 'rsv10pt5-100'], ['lc', '18', 'base6-18'],
    ['ecard3', 'H01', 'ecard3-H1'], ['ecard2', '50a', 'ecard2-50'], ['ecard2', '50b', 'ecard2-50b'],
    ['exu', 'A', 'ex10-A'], ['exu', '%3F', 'ex10-?'], ['bwp', 'BW04', 'bwp-BW004'],
    ['cel25cc', 'CC015', 'cel25c-17_A'], ['30th-c', '019', 'me55c-99'], ['tk-xy-sy', '4', 'tk-xy-sy-4'],
  ]) assert.equal(savedCardId(set, number), saved);
});

test('toCard keeps ordinary variants, leaves out special prints, and prices each', () => {
  const card = toCard(common, setInfo);
  assert.equal(card.id, 'sv8-60');
  assert.equal(card.number, '60');
  assert.deepEqual(card.set, { id: 'sv8', name: 'Surging Sparks', series: 'Scarlet & Violet', releaseDate: '2024/11/08', printedTotal: 191 });
  assert.deepEqual(expandEntries([card]).map((e) => e.key), ['sv8-60|holofoil', 'sv8-60|reverseHolofoil']);
  assert.equal(marketPriceDkk(card, 'holofoil', settings), 30);
  assert.equal(marketPriceDkk(card, 'reverseHolofoil', settings), 67.5);
  assert.equal(marketPriceDkk(card, 'holofoil', { ...settings, priceSource: 'tcp-market', usImportVat: false }), 35);
  assert.equal(card.cardmarket.url, 'https://www.cardmarket.com/en/Pokemon/Products?idProduct=1');
});

test('variants come from the card data when there are no TCGplayer prices', () => {
  const variants_detailed = [
    { type: 'holo', variantId: 'a', pricing: { cardmarket: cm(1, 4) } },
    { type: 'normal', variantId: 'b', pricing: { cardmarket: cm(3, 2) } },
    { type: 'holo', stamp: ['1st-edition'], variantId: 'c', pricing: { cardmarket: cm(1, 4) } },
    { type: 'holo', stamp: ['pre-release'], variantId: 'd' },
    { type: 'reverse', variantId: 'e', pricing: { cardmarket: cm(5, 10) } },
  ];
  const card = toCard({ ...common, variants_detailed }, setInfo);
  const priced = expandEntries([card]).map((e) => [e.variant, marketPriceDkk(card, e.variant, settings)]);
  // Normal and reverse holo are separate Cardmarket products here, with their own prices.
  assert.deepEqual(priced, [['normal', 15], ['holofoil', 30], ['reverseHolofoil', 75], ['1stEditionHolofoil', 30]]);
});

test('a card with no recorded variants or prices still gets one sensible entry', () => {
  const bare = { ...common, rarity: 'Ultra Rare', image: undefined, pricing: { cardmarket: null, tcgplayer: null }, variants_detailed: [{ type: 'normal', variantId: 'generated' }] };
  const card = toCard(bare, undefined);
  assert.deepEqual(expandEntries([card]).map((e) => e.variant), ['holofoil']);
  assert.equal(marketPriceDkk(card, 'holofoil', settings), null);
});

test('reverse holo is listed when recorded, but not guessed from a price nobody lists', () => {
  const reverse = { ...common, variants_detailed: [
    { type: 'normal', variantId: 'a', pricing: { cardmarket: cm(1, 4, 9), tcgplayer: tcp({ normal: { marketPrice: 5 } }) } },
    { type: 'reverse', variantId: 'b', pricing: { cardmarket: cm(1, 4, 9), tcgplayer: tcp({ normal: { marketPrice: 5 } }) } },
  ] };
  assert.deepEqual(expandEntries([toCard(reverse, setInfo)]).map((e) => e.variant), ['normal', 'reverseHolofoil']);
  const promo = { ...common, rarity: 'Promo', variants_detailed: [{ type: 'normal', variantId: 'generated' }],
    pricing: { cardmarket: { ...cm(1, 4, 9), 'low-holo': null }, tcgplayer: null } };
  assert.deepEqual(expandEntries([toCard(promo, setInfo)]).map((e) => e.variant), ['normal']);
});

/** Replace fetch with canned answers by path; a list of answers is used up in order. */
function fakeApi(t, answers) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    const path = url.replace('https://api.tcgdex.net/v2/', '');
    calls.push(path);
    const a = Array.isArray(answers[path]) ? answers[path].shift() : answers[path];
    if (typeof a === 'number') return { ok: false, status: a };
    return a ? { ok: true, status: 200, json: async () => a } : { ok: false, status: 404 };
  });
  return calls;
}
const sets = { data: { sets: [setInfo, { id: 'A1', serie: { id: 'tcgp' } }] } };
const brief = ({ id, localId, name }) => ({ id, localId, name });

test('client skips Pocket cards and downloads each card once', async (t) => {
  const pocket = { id: 'A1-1', localId: '1', name: 'Umbreon' };
  const calls = fakeApi(t, {
    graphql: sets,
    'en/cards?name=umbreon': [[pocket, brief(common)]],
    'en/dex-ids/197': { cards: [pocket, brief(common)] },
    'en/cards/sv08-060': common,
  });
  const client = createClient();
  assert.deepEqual((await client.cardsByName('umbreon', 1)).map((c) => c.id), ['sv8-60']);
  assert.deepEqual((await client.cardsByDex(197)).map((c) => c.id), ['sv8-60']);
  assert.deepEqual(calls, ['en/cards?name=umbreon', 'graphql', 'en/cards/sv08-060', 'en/dex-ids/197']);
  assert.deepEqual(await client.cardsByDex(99999), []);
});

test('client retries a busy service, and fails rather than return part of a list', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ticking = setInterval(() => t.mock.timers.tick(5000), 1);
  t.after(() => clearInterval(ticking));
  const answers = { graphql: sets, 'en/dex-ids/197': { cards: [brief(common)] }, 'en/cards/sv08-060': [429, common] };
  fakeApi(t, answers);
  assert.equal((await createClient().cardsByDex(197)).length, 1);
  answers['en/cards/sv08-060'] = 503;
  await assert.rejects(createClient().cardsByDex(197), { status: 503 });
});
