// Pure helpers: no DOM, no network. Shared by the app and the tests.

// ECB reference rates. Frankfurter's v1 API is deprecated; docs: https://frankfurter.dev
export const RATES_API = 'https://api.frankfurter.dev/v2/providers/ecb/rate';

// Default exchange rates. DKK is pegged to EUR (ERM II, central rate 7.46038),
// so the EUR rate barely moves; the USD rate is only an approximation.
export const DEFAULT_SETTINGS = {
  eurToDkk: 7.46,
  usdToDkk: 6.9,
  priceSource: 'cm-trend', // see PRICE_SOURCES
  usImportVat: true, // add 25% Danish VAT (moms) when pricing from US (TCGplayer) data
  shopLinks: [
    { name: 'DBA', url: 'https://www.dba.dk/recommerce/forsale/search?q={q}' },
    { name: 'Cardmarket', url: 'https://www.cardmarket.com/en/Pokemon/Products/Search?searchString={q}' },
  ],
};

/** Lookup URL for one currency's rate in DKK. */
export function dkkRateUrl(base) {
  return `${RATES_API}/${base}/DKK`;
}

/**
 * Read the rate from a response like {"date": "…", "base": "EUR", "quote": "DKK", "rate": 7.46}.
 * Rounded to 4 decimals because the settings inputs use step="0.0001" and the
 * form won't submit with a finer value. Throws if the response isn't the pair asked for.
 */
export function parseDkkRate(data, base) {
  const rate = data?.base === base && data?.quote === 'DKK' && typeof data.rate === 'number'
    ? Number(data.rate.toFixed(4)) : NaN;
  if (!(rate > 0 && Number.isFinite(rate))) throw new Error(`Unexpected ${base} rate response`);
  return rate;
}

export const PRICE_SOURCES = {
  'cm-trend': 'Cardmarket trend (EUR)',
  'cm-avg30': 'Cardmarket 30-day average (EUR)',
  'cm-low': 'Cardmarket lowest listing (EUR)',
  'tcp-market': 'TCGplayer market (USD, import from US)',
};

export const VARIANT_LABELS = {
  normal: 'Normal',
  holofoil: 'Holo',
  reverseHolofoil: 'Reverse Holo',
  '1stEditionNormal': '1st Edition',
  '1stEditionHolofoil': '1st Edition Holo',
  unlimitedHolofoil: 'Unlimited Holo',
  unlimited: 'Unlimited',
};

const VARIANT_ORDER = Object.keys(VARIANT_LABELS);

const SPECIAL_WORDS = {
  pokeball: 'Poké Ball', masterball: 'Master Ball', friendball: 'Friend Ball', eb: 'EB', wotc: 'WotC', gamestop: 'GameStop',
  mcdonalds: "McDonald's", pokemon: 'Pokémon',
};

/** The ordinary variant a special print is based on: "holofoil:cosmos-foil" -> "holofoil". */
export const baseVariant = (v) => v.split(':')[0];
const isSpecial = (v) => v.includes(':');

/** Display name, e.g. "reverseHolofoil:masterball-foil" -> "Reverse Holo · Master Ball Foil". */
export function variantLabel(v) {
  const [base, special] = v.split(':');
  const label = VARIANT_LABELS[base] || base;
  if (!special) return label;
  const words = (part) => part.split('-').map((w) => SPECIAL_WORDS[w] || w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  return `${label} · ${special.split('+').map(words).join(', ')}`;
}

export const CONDITIONS = ['', 'MT', 'NM', 'EX', 'GD', 'LP', 'PL', 'PO'];

/**
 * Pick the most common National Pokédex number among cards whose name contains
 * the search term, so "eevee" resolves to 133 rather than an Eeveelution.
 */
export function guessDexNumber(cards, term) {
  const t = term.trim().toLowerCase();
  const counts = new Map();
  for (const c of cards) {
    const nums = c.nationalPokedexNumbers || [];
    // Only count single-Pokémon cards so tag teams don't skew the result.
    if (nums.length !== 1) continue;
    if (!c.name.toLowerCase().includes(t)) continue;
    counts.set(nums[0], (counts.get(nums[0]) || 0) + 1);
  }
  let best = null;
  for (const [n, k] of counts) if (best === null || k > counts.get(best)) best = n;
  return best;
}

/** Which printed variants exist for a card: from the price data, else the card data, else a guess. */
export function variantsOf(card) {
  const tcp = card.tcgplayer?.prices;
  let keys = tcp ? Object.keys(tcp).filter((k) => tcp[k]) : [];
  if (keys.length === 0 && card.variants?.length) keys = [...card.variants];
  if (keys.length === 0) {
    const foil = /holo|ultra|secret|illustration|hyper|rainbow|amazing|radiant|double|shiny|special/i;
    keys = [foil.test(card.rarity || '') ? 'holofoil' : 'normal'];
    const cm = card.cardmarket?.prices;
    // A null low price means nobody lists a reverse holo, so its trend is only noise.
    if (cm && cm.reverseHoloLow !== null && (cm.reverseHoloTrend > 0 || cm.reverseHoloSell > 0) && !keys.includes('reverseHolofoil')) {
      keys.push('reverseHolofoil');
    }
  }
  // TCGplayer sometimes has no price for a reverse holo or 1st Edition that does exist.
  for (const v of card.variants || []) if (printOf(v) !== printOf('normal') && !keys.includes(v)) keys.push(v);
  keys.push(...Object.keys(card.special || {}));
  return keys.sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1));
}

function rank(v) {
  const i = VARIANT_ORDER.indexOf(baseVariant(v));
  return (i === -1 ? 99 : i) + (isSpecial(v) ? 0.5 : 0);
}

/** True if a saved record holds anything the user entered (unticking leaves { owned: false }). */
function hasData(st) {
  return !!st && (st.owned || st.ordered || st.excluded || !!st.condition || !!st.note || st.paid != null || st.manualPrice != null);
}

/** Group the variants that have saved data by card id. Keys are `cardId|variant`. */
function recordedVariants(collection) {
  const byCard = new Map();
  for (const [key, st] of Object.entries(collection)) {
    if (!hasData(st)) continue;
    const i = key.indexOf('|');
    const id = key.slice(0, i);
    if (!byCard.has(id)) byCard.set(id, []);
    byCard.get(id).push(key.slice(i + 1));
  }
  return byCard;
}

// Compare variants by what the name says rather than by exact name, since names
// differ between card sources. Reverse holo and 1st Edition are always separate prints,
// and a special print only ever matches itself.
const printOf = (v) => isSpecial(v) ? v : `${/reverse/i.test(v)}|${/1st|first/i.test(v)}`;
const finishOf = (v) => `${printOf(v)}|${/holo|foil/i.test(v)}`;

/**
 * Expand cards into one entry per variant — the units of a master set.
 *
 * Variants are a guess from price data and can change on a refresh, so a saved
 * record may name a variant the card no longer lists. Such a record is matched to
 * the one current variant it can stand for (the entry then keeps the record's key),
 * or else gets an entry of its own. Saved data is never dropped or rewritten here.
 */
export function expandEntries(cards, collection = {}) {
  const recorded = recordedVariants(collection);
  const out = [];
  for (const card of cards) {
    const current = variantsOf(card);
    const saved = recorded.get(card.id) || [];
    let orphans = saved.filter((v) => !current.includes(v));
    let free = current.filter((v) => !saved.includes(v));
    const savedAs = new Map(); // current variant -> variant name in the saved record

    for (const kind of [finishOf, printOf]) {
      // Never carry an exclusion over: it could hide a card the user still needs.
      const matchable = orphans.filter((v) => !collection[`${card.id}|${v}`].excluded);
      for (const orphan of matchable) {
        const same = (v) => kind(v) === kind(orphan);
        const targets = free.filter(same);
        if (targets.length === 1 && matchable.filter(same).length === 1) savedAs.set(targets[0], orphan);
      }
      free = free.filter((v) => !savedAs.has(v));
      const matched = new Set(savedAs.values());
      orphans = orphans.filter((v) => !matched.has(v));
    }

    for (const variant of current) {
      out.push({ key: `${card.id}|${savedAs.get(variant) ?? variant}`, card, variant });
    }
    for (const variant of orphans) out.push({ key: `${card.id}|${variant}`, card, variant });
  }
  return out.sort(compareEntries);
}

/** A refreshed card list, plus any old cards with saved data that the refresh left out. */
export function keepRecordedCards(newCards, oldCards = [], collection = {}) {
  const ids = new Set(newCards.map((c) => c.id));
  const recorded = recordedVariants(collection);
  return [...newCards, ...oldCards.filter((c) => !ids.has(c.id) && recorded.has(c.id))];
}

function compareEntries(a, b) {
  const da = a.card.set?.releaseDate || '';
  const db = b.card.set?.releaseDate || '';
  if (da !== db) return da < db ? -1 : 1;
  if (a.card.set?.id !== b.card.set?.id) return (a.card.set?.id || '') < (b.card.set?.id || '') ? -1 : 1;
  const na = numberSortKey(a.card.number);
  const nb = numberSortKey(b.card.number);
  if (na !== nb) return na < nb ? -1 : 1;
  return rank(a.variant) - rank(b.variant);
}

function numberSortKey(n) {
  const m = String(n || '').match(/^(\D*)(\d+)(.*)$/);
  if (!m) return String(n || '');
  return `${m[1]}${m[2].padStart(5, '0')}${m[3]}`;
}

/**
 * Market price for one variant in DKK, or null if unknown.
 * Cardmarket only separates reverse holo from "everything else", so all other
 * variants share the base Cardmarket price unless they are sold as their own product.
 */
export function marketPriceDkk(card, variant, settings) {
  const src = settings.priceSource;
  if (src === 'tcp-market') {
    const p = isSpecial(variant) ? card.special?.[variant]?.tcgplayer : card.tcgplayer?.prices?.[variant];
    const usd = p?.market ?? p?.mid ?? null;
    if (!usd) return null;
    return usd * settings.usdToDkk * (settings.usImportVat ? 1.25 : 1);
  }
  // A special print's price is its own or unknown, never the ordinary card's.
  const cm = isSpecial(variant) ? card.special?.[variant]?.cardmarket
    : card.cardmarket?.byVariant?.[variant] || card.cardmarket?.prices;
  if (!cm) return null;
  const rev = variant === 'reverseHolofoil';
  const pick = {
    'cm-trend': rev ? cm.reverseHoloTrend : cm.trendPrice,
    'cm-avg30': rev ? cm.reverseHoloAvg30 : cm.avg30,
    'cm-low': rev ? cm.reverseHoloLow : cm.lowPrice,
  }[src];
  const eur = pick || (rev ? cm.reverseHoloSell : cm.averageSellPrice) || null;
  return eur ? eur * settings.eurToDkk : null;
}

/** Effective price: the user's own Danish price beats the converted market price. */
export function effectivePrice(entry, state, settings) {
  const manual = state?.manualPrice;
  if (manual != null && manual !== '' && !Number.isNaN(Number(manual))) {
    return { value: Number(manual), source: 'manual' };
  }
  const v = marketPriceDkk(entry.card, entry.variant, settings);
  return { value: v, source: v == null ? 'none' : 'market' };
}

/** Collection totals over the entries the user hasn't excluded. */
export function summarize(entries, collection, settings) {
  const s = { total: 0, owned: 0, ownedValue: 0, spent: 0, remainingCost: 0, unpriced: 0, ordered: 0, excluded: 0 };
  for (const e of entries) {
    const st = collection[e.key] || {};
    if (st.excluded) { s.excluded++; continue; }
    s.total++;
    const price = effectivePrice(e, st, settings).value;
    if (st.owned) {
      s.owned++;
      s.ownedValue += price || 0;
      s.spent += Number(st.paid) || 0;
    } else if (st.ordered) {
      s.ordered++;
    } else if (price == null) {
      s.unpriced++;
    } else {
      s.remainingCost += price;
    }
  }
  return s;
}

export function formatDkk(v) {
  if (v == null || Number.isNaN(v)) return '–';
  return new Intl.NumberFormat('da-DK', { style: 'currency', currency: 'DKK' }).format(v);
}

export function shopUrl(template, card) {
  const q = `${card.name} ${card.number}/${card.set?.printedTotal ?? ''} ${card.set?.name ?? ''}`.replace(/\s+/g, ' ').trim();
  return template.replace('{q}', encodeURIComponent(q));
}

/**
 * Cards still to buy, cheapest first: not owned, ordered or excluded.
 * With a spending limit, `list` is what fits in it. Taking the cheapest first gives the
 * most cards for the money. Cards without a known price can't be budgeted, so a limit
 * leaves them out. `missing` and `unpriced` count all cards still to buy, whatever the limit.
 */
export function buyList(entries, collection, settings, limitDkk = null) {
  const missing = entries
    .filter(({ key }) => !collection[key]?.owned && !collection[key]?.ordered && !collection[key]?.excluded)
    .map((e) => ({ ...e, price: effectivePrice(e, collection[e.key], settings).value }));
  const priced = missing.filter((e) => e.price != null).sort((a, b) => a.price - b.price);
  const unpriced = missing.filter((e) => e.price == null);
  const list = [];
  let total = 0;
  for (const e of priced) {
    if (limitDkk != null && total + e.price > limitDkk) break;
    list.push(e);
    total += e.price;
  }
  const next = priced[list.length] || null; // the cheapest card that didn't fit
  if (limitDkk == null) list.push(...unpriced);
  return { list, total, next, missing: missing.length, unpriced: unpriced.length };
}

/** Cardmarket page for exactly this print, showing English copies, or a search if the page isn't known. */
export function cardmarketBuyUrl({ card, variant }) {
  const own = isSpecial(variant) ? card.special?.[variant]?.url : card.cardmarket?.byVariant?.[variant]?.url;
  const page = own || (isSpecial(variant) ? undefined : card.cardmarket?.url);
  if (!page) return shopUrl('https://www.cardmarket.com/en/Pokemon/Products/Search?searchString={q}', card);
  const url = new URL(page);
  url.searchParams.set('language', '1');
  // A reverse holo sold as its own product needs no filter.
  if (variant === 'reverseHolofoil' && !own) url.searchParams.set('isReverseHolo', 'Y');
  return url.href;
}

function csvCell(v) {
  const s = v == null ? '' : String(v);
  return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Semicolon-separated so Danish Excel (comma decimal separator) opens it cleanly. */
export function toCsv(entries, collection, settings) {
  const head = ['Set', 'Release date', 'Number', 'Name', 'Rarity', 'Variant', 'Owned', 'Ordered', 'Condition', 'Paid DKK', 'Price DKK', 'Price source', 'Note', 'Card ID'];
  const rows = [head];
  const num = (v) => (v == null || v === '' ? '' : Number(v).toFixed(2).replace('.', ','));
  for (const e of entries) {
    const st = collection[e.key] || {};
    if (st.excluded) continue;
    const p = effectivePrice(e, st, settings);
    rows.push([
      e.card.set?.name, e.card.set?.releaseDate, `${e.card.number}/${e.card.set?.printedTotal ?? ''}`,
      e.card.name, e.card.rarity, variantLabel(e.variant),
      st.owned ? 'yes' : 'no', st.ordered ? 'yes' : 'no', st.condition || '', num(st.paid), num(p.value), p.source, st.note || '', e.card.id,
    ]);
  }
  return rows.map((r) => r.map(csvCell).join(';')).join('\n');
}
