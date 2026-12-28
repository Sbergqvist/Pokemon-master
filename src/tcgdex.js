// Card source: the TCGdex API (https://tcgdex.dev). Free, no key, open to browser apps.
// This module turns its cards into the shape the rest of the app uses, including the
// card ids of the retired Pokémon TCG API: saved collections are keyed by those ids.

import { variantsOf } from './lib.js';

export const API_BASE = 'https://api.tcgdex.net/v2';

const PARALLEL_REQUESTS = 8;
const RETRY_DELAYS_MS = [1000, 4000];

// ---------- card ids ----------

/** TCGdex set id -> the set id used in saved collections, where no rule covers it. */
const SET_IDS = {
  lc: 'base6', bog: 'bp', exu: 'ex10', hgssp: 'hsp', fut2020: 'fut20',
  'tk-ex-latia': 'tk1a', 'tk-ex-latio': 'tk1b', 'tk-ex-p': 'tk2a', 'tk-ex-m': 'tk2b',
  '2011bw': 'mcd11', '2012bw': 'mcd12', '2014xy': 'mcd14', '2015xy': 'mcd15', '2016xy': 'mcd16',
  '2017sm': 'mcd17', '2018sm': 'mcd18', '2019sm': 'mcd19', '2021swsh': 'mcd21', '2022swsh': 'mcd22',
  'sm3.5': 'sm35', 'sm7.5': 'sm75', 'swsh3.5': 'swsh35', 'swsh4.5': 'swsh45', 'swsh4.5sv': 'swsh45sv',
  cel25cc: 'cel25c', 'swsh10.5': 'pgo', 'swsh12.5': 'swsh12pt5', 'swsh12.5gg': 'swsh12pt5gg',
  'sv10.5b': 'zsv10pt5', 'sv10.5w': 'rsv10pt5', '30th': 'me55', '30th-c': 'me55c',
};

/** Reprint sets that TCGdex renumbers from 1; the saved ids use the original card's number. */
const RENUMBERED = {
  cel25cc: ['2_A', '4_A', '15_A1', '73_A', '8_A', '15_A2', '15_A3', '24_A', '20_A', '66_A', '9_A', '86_A', '88_A',
    '93_A', '17_A', '15_A4', '109_A', '145_A', '107_A', '113_A', '114_A', '54_A', '97_A', '76_A', '60_A'],
  '30th-c': ['4', '5', '11', '11g', '18', '19', '25', '33', '41', '43', '47', '50', '57', '58', '69', '85', '89', '94',
    '99', '100', '101', '106p', '106m', '106', '108', '114', '123', '138', '149', '203'],
};

/** Single cards numbered differently in the two sources. */
const CARD_IDS = {
  'exu-%3F': 'ex10-?',
  'bwp-BW04': 'bwp-BW004',
  'bwp-BW05': 'bwp-BW005',
  // TCGdex lists two prints of these; the saved id stands for the first.
  'ecard2-50a': 'ecard2-50',
  'ecard2-74a': 'ecard2-74',
  'ecard2-95a': 'ecard2-95',
  'ecard2-103a': 'ecard2-103',
};

/** Convert a TCGdex card id to the id used in saved collections, e.g. "sv03.5-003" -> "sv3pt5-3". */
export function savedCardId(setId, localId) {
  const special = CARD_IDS[`${setId}-${localId}`];
  if (special) return special;
  const modern = setId.match(/^(sv|me)0?(\d+)(\.5)?$/);
  const set = SET_IDS[setId] || (modern ? `${modern[1]}${modern[2]}${modern[3] ? 'pt5' : ''}` : setId);
  const reprint = RENUMBERED[setId]?.[Number(localId.replace(/\D/g, '')) - 1];
  return `${set}-${reprint || cardNumber(setId, localId)}`;
}

/** The number without zero padding. Aquapolis and Skyridge also pad their holo numbers (H01). */
function cardNumber(setId, localId) {
  if (localId === '%3F') return '?';
  if (setId === 'ecard2' || setId === 'ecard3') return localId.replace(/^H0+/, 'H');
  return localId.replace(/^0+(?=\d)/, '');
}

// ---------- variants and prices ----------

const TCGPLAYER_VARIANTS = {
  normal: 'normal',
  holofoil: 'holofoil',
  'reverse-holofoil': 'reverseHolofoil',
  '1st-edition': '1stEditionNormal',
  '1st-edition-normal': '1stEditionNormal',
  '1st-edition-holofoil': '1stEditionHolofoil',
  unlimited: 'unlimited',
  'unlimited-holofoil': 'unlimitedHolofoil',
};

const FINISHES = { normal: 'normal', holo: 'holofoil', reverse: 'reverseHolofoil' };
const FIRST_EDITIONS = { normal: '1stEditionNormal', holo: '1stEditionHolofoil' };

/**
 * The app's name for a TCGdex variant: an ordinary variant ("reverseHolofoil") or a special
 * print of one ("reverseHolofoil:masterball-foil"). Null for prints that aren't regular card
 * size, such as jumbo cards. Records are saved under these names, so they must not change.
 */
function variantName({ type, subtype, size, stamp, foil }) {
  if (size && size !== 'standard') return null;
  const stamps = stamp || [];
  const first = stamps.includes('1st-edition');
  const base = (first ? FIRST_EDITIONS : FINISHES)[type];
  if (!base) return null;
  // Every 1st Edition Base Set card is shadowless, and unlimited is the ordinary print.
  const ordinary = !subtype || subtype === 'unlimited' || (first && subtype === 'shadowless');
  const extras = [
    ...(ordinary ? [] : [subtype]),
    ...stamps.filter((x) => x !== '1st-edition').map((x) => `${x}-stamp`),
    ...(foil ? [`${foil}-foil`] : []),
  ];
  return extras.length ? `${base}:${extras.join('+')}` : base;
}

function cardmarketPrices(p) {
  return {
    trendPrice: p.trend,
    avg30: p.avg30,
    lowPrice: p.low,
    averageSellPrice: p.avg,
    // Cardmarket's price guide calls the reverse holo columns "holo".
    reverseHoloTrend: p['trend-holo'],
    reverseHoloAvg30: p['avg30-holo'],
    reverseHoloLow: p['low-holo'],
    reverseHoloSell: p['avg-holo'],
  };
}

/** A reverse holo sold as its own Cardmarket product is priced in the ordinary columns. */
function ownReversePrices(p) {
  return {
    reverseHoloTrend: p['trend-holo'] || p.trend,
    reverseHoloAvg30: p['avg30-holo'] || p.avg30,
    reverseHoloLow: p['low-holo'] || p.low,
    reverseHoloSell: p['avg-holo'] || p.avg,
  };
}

const productUrl = (id) => (id ? `https://www.cardmarket.com/en/Pokemon/Products?idProduct=${id}` : undefined);

function cardmarketOf(card, detailed) {
  const priced = detailed.filter((d) => d.pricing?.cardmarket);
  const base = (priced.find((d) => d.name !== 'reverseHolofoil') || priced[0])?.pricing.cardmarket
    || card.pricing?.cardmarket;
  if (!base) return undefined;
  const byVariant = {};
  for (const { name, pricing: { cardmarket: own } } of priced) {
    if (own.idProduct === base.idProduct) continue;
    byVariant[name] = {
      url: productUrl(own.idProduct),
      ...(name === 'reverseHolofoil' ? ownReversePrices(own) : cardmarketPrices(own)),
    };
  }
  return {
    idProduct: base.idProduct,
    url: productUrl(base.idProduct),
    prices: cardmarketPrices(base),
    ...(Object.keys(byVariant).length ? { byVariant } : {}),
  };
}

function tcgplayerOf(card, detailed) {
  let sources = detailed.map((d) => d.pricing?.tcgplayer).filter(Boolean);
  if (!sources.length && card.pricing?.tcgplayer) sources = [card.pricing.tcgplayer];
  const prices = {};
  for (const source of sources) {
    for (const [key, p] of Object.entries(source)) {
      const name = TCGPLAYER_VARIANTS[key];
      if (name && p && !prices[name]) prices[name] = { market: p.marketPrice, mid: p.midPrice };
    }
  }
  return Object.keys(prices).length ? { prices } : undefined;
}

/** Prices for a special print, which Cardmarket may list in either its ordinary or its "holo" columns. */
function specialPrices(p, reverse) {
  const pick = (key) => (reverse ? p[`${key}-holo`] || p[key] : p[key] || p[`${key}-holo`]);
  return { trendPrice: pick('trend'), avg30: pick('avg30'), lowPrice: pick('low'), averageSellPrice: pick('avg') };
}

/**
 * Special prints (stamps, patterned foils and so on) that need an entry besides the ordinary ones.
 * Some cards only exist as a special print, e.g. a promo with cosmos foil. The price data then
 * lists it as plain "holofoil", so that entry already stands for one of the special prints.
 */
function specialsOf(card, ordinary, specials) {
  const baseOf = (d) => d.name.slice(0, d.name.indexOf(':'));
  const recorded = new Set(ordinary.map((d) => d.name));
  const mainProduct = card.cardmarket?.idProduct;
  const covered = new Set();
  for (const listed of variantsOf(card)) {
    if (recorded.has(listed)) continue;
    let same = specials.filter((d) => baseOf(d) === listed);
    // The two sources can disagree on the finish of a card that only has special prints.
    if (!same.length && !ordinary.length) same = specials.filter((d) => !covered.has(d.name));
    const stand = same.find((d) => d.pricing?.cardmarket?.idProduct === mainProduct) || same[0];
    if (stand) covered.add(stand.name);
  }

  const out = {};
  for (const d of specials) {
    if (covered.has(d.name) || out[d.name]) continue;
    const cm = d.pricing?.cardmarket;
    const tcp = d.pricing?.tcgplayer;
    // Sharing the ordinary card's product means the price is for that card, not this print.
    const ownCm = cm?.idProduct && cm.idProduct !== mainProduct;
    const reverse = baseOf(d) === 'reverseHolofoil';
    const usd = Object.entries(tcp || {}).filter(([key, p]) => TCGPLAYER_VARIANTS[key] && p);
    const price = (usd.find(([key]) => TCGPLAYER_VARIANTS[key] === baseOf(d)) || usd[0])?.[1];
    const ownTcp = price && !ordinary.some((o) => tcgplayerProduct(o) === price.productId);
    out[d.name] = {
      url: productUrl(cm?.idProduct),
      cardmarket: ownCm ? specialPrices(cm, reverse) : undefined,
      tcgplayer: ownTcp ? { market: price.marketPrice, mid: price.midPrice } : undefined,
    };
  }
  return Object.keys(out).length ? out : undefined;
}

const tcgplayerProduct = (d) => Object.values(d.pricing?.tcgplayer || {}).find((p) => p?.productId)?.productId;

/** TCGdex lacks pictures of some cards. The old source's picture host still has many of those. */
function imagesOf(card, id) {
  if (card.image) return { small: `${card.image}/low.webp`, large: `${card.image}/high.webp` };
  const old = `https://images.pokemontcg.io/${id.replace('-', '/')}`;
  return { small: `${old}.png`, large: `${old}_hires.png` };
}

/** Turn a full TCGdex card into the app's card shape. `setInfo` comes from the set list. */
export function toCard(card, setInfo) {
  const named = (card.variants_detailed || [])
    // "generated" marks a guess made for cards with no recorded variants.
    .filter((d) => d.variantId !== 'generated')
    .map((d) => ({ ...d, name: variantName(d) }))
    .filter((d) => d.name);
  const detailed = named.filter((d) => !d.name.includes(':'));
  const id = savedCardId(card.set.id, card.localId);
  const variants = [...new Set(detailed.map((d) => d.name))];
  const out = {
    id,
    name: card.name,
    number: RENUMBERED[card.set.id] ? id.slice(id.indexOf('-') + 1).replace(/_.*$|[a-z]$/, '') : cardNumber(card.set.id, card.localId),
    rarity: card.rarity === 'None' ? undefined : card.rarity,
    artist: card.illustrator,
    nationalPokedexNumbers: card.dexId,
    set: {
      id: id.slice(0, id.indexOf('-')),
      name: card.set.name,
      series: setInfo?.serie?.name,
      releaseDate: setInfo?.releaseDate?.replaceAll('-', '/'),
      printedTotal: card.set.cardCount?.official || undefined,
    },
    images: imagesOf(card, id),
    variants: variants.length ? variants : undefined,
    cardmarket: cardmarketOf(card, detailed),
    tcgplayer: tcgplayerOf(card, detailed),
  };
  out.special = specialsOf(out, detailed, named.filter((d) => d.name.includes(':')));
  return out;
}

// ---------- requests ----------

async function request(path, options) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${API_BASE}/${path}`, options);
    if (res.ok) return res.json();
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= RETRY_DELAYS_MS.length) {
      throw Object.assign(new Error(`The card service (TCGdex) responded ${res.status}`), { status: res.status });
    }
    await new Promise((done) => { setTimeout(done, RETRY_DELAYS_MS[attempt]); });
  }
}

/** Release dates and series of every set. Card responses don't include them. */
async function fetchSets() {
  const { data } = await request('graphql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: '{ sets { id releaseDate serie { id name } } }' }),
  });
  if (!data?.sets) throw new Error('The card service (TCGdex) returned no sets');
  return new Map(data.sets.map((s) => [s.id, s]));
}

/** One lookup session: remembers cards already downloaded so a search doesn't fetch them twice. */
export function createClient(onProgress = () => {}) {
  const downloaded = new Map();
  let sets;

  /** Download full cards for a list of search results, leaving out the Pocket phone game's cards. */
  async function details(briefs, limit = Infinity) {
    sets ??= await fetchSets();
    const wanted = briefs.filter((b) => sets.get(b.id.slice(0, -(b.localId.length + 1)))?.serie?.id !== 'tcgp')
      .slice(0, limit);
    const queue = wanted.filter((b) => !downloaded.has(b.id));
    const total = queue.length;
    let done = 0;
    await Promise.all(Array.from({ length: PARALLEL_REQUESTS }, async () => {
      for (let b = queue.shift(); b; b = queue.shift()) {
        try {
          downloaded.set(b.id, await request(`en/cards/${encodeURIComponent(b.id)}`));
        } catch (err) {
          queue.length = 0; // a partial list would look like missing cards, so give up
          throw err;
        }
        onProgress(++done, total);
      }
    }));
    return wanted.map((b) => downloaded.get(b.id)).filter((c) => c.category === 'Pokemon');
  }

  const convert = (cards) => cards.map((c) => toCard(c, sets.get(c.set.id)));

  return {
    async cardsByDex(dex) {
      let found;
      try {
        found = await request(`en/dex-ids/${dex}`);
      } catch (err) {
        if (err.status === 404) return [];
        throw err;
      }
      return convert(await details(found.cards));
    },
    /** Pokémon cards whose name contains the term; `sample` limits it to the shortest names. */
    async cardsByName(term, sample = Infinity) {
      const found = await request(`en/cards?name=${encodeURIComponent(term)}`);
      const shortestFirst = [...found].sort((a, b) => a.name.length - b.name.length);
      return convert(await details(shortestFirst, sample));
    },
  };
}
