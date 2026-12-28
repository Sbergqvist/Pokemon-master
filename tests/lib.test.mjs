import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS, guessDexNumber, variantsOf, expandEntries,
  marketPriceDkk, effectivePrice, summarize, shopUrl, toCsv, keepRecordedCards,
  buyList, cardmarketBuyUrl,
  dkkRateUrl, parseDkkRate,
} from '../src/lib.js';

const settings = { ...DEFAULT_SETTINGS, eurToDkk: 7.5, usdToDkk: 7 };

const umbreonV = {
  id: 'swsh7-94', name: 'Umbreon V', number: '94', rarity: 'Rare Holo V', nationalPokedexNumbers: [197],
  set: { id: 'swsh7', name: 'Evolving Skies', releaseDate: '2021/08/27', printedTotal: 203 },
  cardmarket: { prices: { trendPrice: 4, avg30: 3, lowPrice: 2 } },
  tcgplayer: { prices: { holofoil: { market: 5 } } },
};
const umbreonCommon = {
  id: 'sv8-60', name: 'Umbreon', number: '60', rarity: 'Rare', nationalPokedexNumbers: [197],
  set: { id: 'sv8', name: 'Surging Sparks', releaseDate: '2024/11/08', printedTotal: 191 },
  cardmarket: { prices: { trendPrice: 0.5, reverseHoloTrend: 1.2 } },
  tcgplayer: { prices: { holofoil: { market: 0.4 }, reverseHolofoil: { market: 1 } } },
};
const noTcp = {
  id: 'x-1', name: 'Umbreon', number: '10', rarity: 'Uncommon', nationalPokedexNumbers: [197],
  set: { id: 'x', name: 'X', releaseDate: '2003/01/01', printedTotal: 100 },
  cardmarket: { prices: { trendPrice: 1, reverseHoloTrend: 3 } },
};

test('guessDexNumber prefers the species whose name was searched', () => {
  const cards = [
    { name: 'Eevee', nationalPokedexNumbers: [133] },
    { name: 'Eevee ex', nationalPokedexNumbers: [133] },
    { name: 'Eevee & Snorlax GX', nationalPokedexNumbers: [133, 143] },
    { name: 'Flareon', nationalPokedexNumbers: [136] },
  ];
  assert.equal(guessDexNumber(cards, 'eevee'), 133);
  assert.equal(guessDexNumber([], 'eevee'), null);
});

test('variantsOf uses TCGplayer keys, falls back to Cardmarket', () => {
  assert.deepEqual(variantsOf(umbreonCommon), ['holofoil', 'reverseHolofoil']);
  assert.deepEqual(variantsOf(noTcp), ['normal', 'reverseHolofoil']);
  assert.deepEqual(variantsOf({ rarity: 'Rare Holo' }), ['holofoil']);
});

test('expandEntries sorts by release date then number', () => {
  const keys = expandEntries([umbreonCommon, umbreonV, noTcp]).map((e) => e.key);
  assert.deepEqual(keys, ['x-1|normal', 'x-1|reverseHolofoil', 'swsh7-94|holofoil', 'sv8-60|holofoil', 'sv8-60|reverseHolofoil']);
});

test('marketPriceDkk', () => {
  assert.equal(marketPriceDkk(umbreonV, 'holofoil', settings), 30);
  assert.equal(marketPriceDkk(umbreonV, 'holofoil', { ...settings, priceSource: 'cm-low' }), 15);
  assert.equal(marketPriceDkk(umbreonCommon, 'reverseHolofoil', settings), 9);
  // US import: 5 USD * 7 * 1.25 VAT
  assert.equal(marketPriceDkk(umbreonV, 'holofoil', { ...settings, priceSource: 'tcp-market' }), 43.75);
  assert.equal(marketPriceDkk(umbreonV, 'holofoil', { ...settings, priceSource: 'tcp-market', usImportVat: false }), 35);
  assert.equal(marketPriceDkk({ ...umbreonV, cardmarket: undefined }, 'holofoil', settings), null);
});

test('manual price overrides market price', () => {
  const [e] = expandEntries([umbreonV]);
  assert.deepEqual(effectivePrice(e, { manualPrice: 25 }, settings), { value: 25, source: 'manual' });
  assert.deepEqual(effectivePrice(e, { manualPrice: null }, settings), { value: 30, source: 'market' });
  assert.deepEqual(effectivePrice(e, {}, settings), { value: 30, source: 'market' });
});

test('summarize', () => {
  const entries = expandEntries([umbreonV, umbreonCommon]);
  const collection = {
    'swsh7-94|holofoil': { owned: true, paid: 20 },
    'sv8-60|holofoil': { excluded: true },
  };
  const s = summarize(entries, collection, settings);
  assert.deepEqual(s, { total: 2, owned: 1, ownedValue: 30, spent: 20, remainingCost: 9, unpriced: 0, ordered: 0, excluded: 1 });
});

test('shopUrl and CSV', () => {
  assert.equal(shopUrl('https://x.dk/?q={q}', umbreonV), 'https://x.dk/?q=Umbreon%20V%2094%2F203%20Evolving%20Skies');
  const csv = toCsv(expandEntries([umbreonV]), { 'swsh7-94|holofoil': { owned: true, paid: 12.5, note: 'DBA; Odense' } }, settings);
  const [, row] = csv.split('\n');
  assert.equal(row, 'Evolving Skies;2021/08/27;94/203;Umbreon V;Rare Holo V;Holo;yes;no;;12,50;30,00;market;"DBA; Odense";swsh7-94');
});

test('dkkRateUrl points at the Frankfurter v2 ECB pair endpoint', () => {
  assert.equal(dkkRateUrl('EUR'), 'https://api.frankfurter.dev/v2/providers/ecb/rate/EUR/DKK');
});

test('parseDkkRate reads a v2 rate and rounds it to what the inputs accept', () => {
  assert.equal(parseDkkRate({ date: '2026-12-23', base: 'EUR', quote: 'DKK', rate: 7.4604 }, 'EUR'), 7.4604);
  assert.equal(parseDkkRate({ date: '2026-12-23', base: 'USD', quote: 'DKK', rate: 6.381234 }, 'USD'), 6.3812);
});

test('parseDkkRate rejects anything but the requested pair with a usable rate', () => {
  const ok = { date: '2026-12-23', base: 'EUR', quote: 'DKK', rate: 7.46 };
  for (const bad of [
    null, {}, { message: 'not found' }, { rates: { DKK: 7.46 } }, [ok],
    { ...ok, base: 'USD' }, { ...ok, quote: 'SEK' }, { ...ok, rate: '7.46' }, { ...ok, rate: 0 }, { ...ok, rate: undefined },
  ]) assert.throws(() => parseDkkRate(bad, 'EUR'), /Unexpected EUR rate response/);
});

// ---------- saved records must survive a refresh ----------

const withPrices = (...variants) => ({
  ...umbreonV, id: 'a-1', tcgplayer: { prices: Object.fromEntries(variants.map((v) => [v, { market: 5 }])) },
});
/** [key, variant, owned] for each entry shown after a refresh. */
const shown = (card, collection) => expandEntries([card], collection)
  .map((e) => [e.key, e.variant, !!collection[e.key]?.owned]);

test('an owned card stays owned when its variant changes from normal to holo', () => {
  const collection = { 'a-1|normal': { owned: true, paid: 20 } };
  assert.deepEqual(shown(withPrices('normal'), collection), [['a-1|normal', 'normal', true]]);

  const entries = expandEntries([withPrices('holofoil')], collection);
  assert.deepEqual(entries.map((e) => [e.key, e.variant]), [['a-1|normal', 'holofoil']]);
  const s = summarize(entries, collection, settings);
  assert.deepEqual([s.total, s.owned, s.spent, s.remainingCost], [1, 1, 20, 0]);
  assert.match(toCsv(entries, collection, settings), /;Holo;yes;/);
  // The saved data is only read, so the record lines up again if the source reverts.
  assert.deepEqual(collection, { 'a-1|normal': { owned: true, paid: 20 } });
});

test('owned variants survive the card source renaming its variants', () => {
  const card = withPrices('regular', 'holo', 'reverse-holo', 'first-edition-holo');
  assert.deepEqual(shown(card, {
    'a-1|holofoil': { owned: true }, 'a-1|reverseHolofoil': { owned: true },
  }).sort(), [
    ['a-1|first-edition-holo', 'first-edition-holo', false],
    ['a-1|holofoil', 'holo', true],
    ['a-1|regular', 'regular', false],
    ['a-1|reverseHolofoil', 'reverse-holo', true],
  ]);
});

test('an owned variant with no clear match is kept as its own entry', () => {
  // A reverse holo is a different print, so owning the normal card must not tick it.
  assert.deepEqual(shown(withPrices('reverseHolofoil'), { 'a-1|normal': { owned: true } }), [
    ['a-1|normal', 'normal', true], ['a-1|reverseHolofoil', 'reverseHolofoil', false],
  ]);
  // Both current variants already have their own record.
  assert.deepEqual(shown(withPrices('holofoil'), { 'a-1|normal': { owned: true }, 'a-1|holofoil': { owned: true } }), [
    ['a-1|normal', 'normal', true], ['a-1|holofoil', 'holofoil', true],
  ]);
});

test('leftover records do not hide or invent cards', () => {
  // Unticking a card leaves { owned: false } behind.
  assert.deepEqual(shown(withPrices('holofoil'), { 'a-1|normal': { owned: false } }), [['a-1|holofoil', 'holofoil', false]]);
  // Excluding one variant must not exclude another.
  const collection = { 'a-1|normal': { excluded: true } };
  const s = summarize(expandEntries([withPrices('holofoil')], collection), collection, settings);
  assert.deepEqual([s.total, s.excluded], [1, 1]);
});

test('keepRecordedCards keeps cards with records that a refresh no longer returns', () => {
  const old = [umbreonV, umbreonCommon, noTcp];
  const collection = { 'swsh7-94|holofoil': { owned: true }, 'x-1|normal': { owned: false } };
  assert.deepEqual(keepRecordedCards([umbreonCommon], old, collection).map((c) => c.id), ['sv8-60', 'swsh7-94']);
  assert.deepEqual(keepRecordedCards([umbreonV], undefined, {}), [umbreonV]);
});

// ---------- buying missing cards ----------

test('buyList has what is still needed, cheapest first, within the spending limit', () => {
  const unpriced = { ...noTcp, id: 'y-1', cardmarket: undefined };
  const entries = expandEntries([umbreonV, umbreonCommon, noTcp, unpriced]);
  const collection = { 'x-1|normal': { owned: true }, 'x-1|reverseHolofoil': { ordered: true }, 'sv8-60|holofoil': { excluded: true } };
  const buy = (limit) => {
    const r = buyList(entries, collection, settings, limit);
    return [r.list.map((e) => e.key), r.total, r.next?.key, r.missing, r.unpriced];
  };
  assert.deepEqual(buy(), [['sv8-60|reverseHolofoil', 'swsh7-94|holofoil', 'y-1|normal'], 39, undefined, 3, 1]);
  assert.deepEqual(buy(39), [['sv8-60|reverseHolofoil', 'swsh7-94|holofoil'], 39, undefined, 3, 1]);
  assert.deepEqual(buy(38), [['sv8-60|reverseHolofoil'], 9, 'swsh7-94|holofoil', 3, 1]);
  assert.deepEqual(buy(0), [[], 0, 'sv8-60|reverseHolofoil', 3, 1]);
});

test('ordered cards are not left to buy and survive a refresh', () => {
  const collection = { 'a-1|normal': { ordered: true } };
  const entries = expandEntries([withPrices('holofoil')], collection);
  assert.deepEqual(entries.map((e) => e.key), ['a-1|normal']);
  const s = summarize(entries, collection, settings);
  assert.deepEqual([s.total, s.owned, s.ordered, s.remainingCost], [1, 0, 1, 0]);
});

test('cardmarketBuyUrl opens the exact print', () => {
  const page = 'https://www.cardmarket.com/en/Pokemon/Products?idProduct=';
  const card = { ...umbreonCommon, cardmarket: { url: `${page}1` } };
  assert.equal(cardmarketBuyUrl({ card, variant: 'holofoil' }), `${page}1&language=1`);
  assert.equal(cardmarketBuyUrl({ card, variant: 'reverseHolofoil' }), `${page}1&language=1&isReverseHolo=Y`);
  card.cardmarket.byVariant = { reverseHolofoil: { url: `${page}2` } };
  assert.equal(cardmarketBuyUrl({ card, variant: 'reverseHolofoil' }), `${page}2&language=1`);
  assert.match(cardmarketBuyUrl({ card: noTcp, variant: 'normal' }), /Search\?searchString=Umbreon%2010/);
});
