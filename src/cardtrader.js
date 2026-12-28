// Sends the buy list to a CardTrader wishlist (https://www.cardtrader.com/docs/api/full/reference).
// The user's own access token is only ever sent to CardTrader. Nothing here buys anything:
// it reads CardTrader's catalogue and creates a private wishlist.

import { baseVariant } from './lib.js';

export const API_BASE = 'https://api.cardtrader.com/api/v2';
const POKEMON = 5; // CardTrader's id for the game
const PARALLEL_REQUESTS = 4;

async function request(token, path, body) {
  const res = await fetch(`${API_BASE}/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body && JSON.stringify(body),
  });
  if (res.status === 401 || res.status === 403) throw new Error('CardTrader did not accept the access token. Copy it again from your CardTrader settings.');
  const text = await res.text();
  if (!res.ok) throw new Error(`CardTrader refused the request (${res.status}): ${text.slice(0, 200) || 'no reason given'}`);
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    // Creating a wishlist may answer with nothing; sendWishlist checks the result itself.
    if (!body) throw new Error('CardTrader sent an answer the app can’t read. It may be down for maintenance.');
  }
  return Array.isArray(data?.array) ? data.array : data; // some lists come wrapped
}

/**
 * The Cardmarket product id of exactly this print, or null. CardTrader lists these ids for its
 * own cards, which is how the two are matched.
 */
export function productId({ card, variant }) {
  const idOf = (url) => (url ? Number(new URL(url).searchParams.get('idProduct')) || null : null);
  const main = idOf(card.cardmarket?.url);
  if (!variant.includes(':')) return idOf(card.cardmarket?.byVariant?.[variant]?.url) ?? main;
  // A special print filed under the ordinary card's product can't be told apart from it.
  const own = idOf(card.special?.[variant]?.url);
  return own === main ? null : own;
}

const words = (name) => String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/&/g, ' and ').match(/[a-z0-9]+/g) || [];

/** Expansions that could hold cards of this set: the same name first, then names that contain it or are contained in it. */
export function expansionsFor(setName, expansions) {
  const want = words(setName);
  const score = (e) => {
    const have = words(e.name);
    if (have.join(' ') === want.join(' ')) return 2;
    const [short, long] = have.length < want.length ? [have, want] : [want, have];
    return short.length && short.every((w) => long.includes(w)) ? 1 : 0;
  };
  return expansions.map((e) => [score(e), e]).filter(([s]) => s).sort((a, b) => b[0] - a[0]).map(([, e]) => e);
}

const numberOf = (b) => parseInt(String(b.fixed_properties?.collector_number ?? '').replace(/^\D+/, ''), 10);

/**
 * A CardTrader wishlist line keeps the card's name and set but not its number, so a full art or
 * alternate art can't be told from the ordinary card of the same name. True for those: only the
 * lowest-numbered card of a name in a set can go on a wishlist.
 */
export function hasPlainerTwin(blueprint, setBlueprints) {
  const number = numberOf(blueprint);
  return setBlueprints.some((b) => b.id !== blueprint.id && b.name === blueprint.name && numberOf(b) < number);
}

/** One wishlist line for an entry and the CardTrader card it matched. */
export function wishlistItem(entry, blueprint) {
  return {
    blueprint_id: blueprint.id,
    quantity: 1,
    language: 'en',
    // These two are only a choice when one CardTrader card covers several prints.
    ...(entry.variant.includes(':') ? {} : { reverse: String(baseVariant(entry.variant) === 'reverseHolofoil') }),
    ...(/^1stEdition/.test(entry.variant) ? { first_edition: true } : {}),
  };
}

/**
 * Look the new wishlist up again, because CardTrader can leave out cards without saying so.
 * Returns { onList, url, wishlists }: how many cards it holds (0 if it isn't there), its page, and
 * the names of the newest wishlists.
 */
async function checkWishlist(token, name) {
  const lists = await request(token, `wishlists?game_id=${POKEMON}&limit=100`);
  const newest = [...lists].sort((a, b) => b.id - a.id);
  const made = newest.find((l) => l.name === name);
  const items = made ? (await request(token, `wishlists/${made.id}`)).items || [] : [];
  return {
    onList: items.reduce((n, i) => n + (Number(i.quantity) || 1), 0),
    url: made && `https://www.cardtrader.com/en-EU/wishlists/${made.id}`,
    wishlists: newest.slice(0, 5).map((l) => l.name),
  };
}

/**
 * Create a private wishlist with the given entries.
 * Returns { sent, unclear, notFound, check }: entries sent, entries a wishlist can't tell from
 * another card, entries CardTrader has no match for, and what
 * CardTrader says is on the wishlist (null if that could not be read).
 */
export async function sendWishlist(token, name, entries, onProgress = () => {}) {
  onProgress('Reading CardTrader’s list of sets…');
  const expansions = (await request(token, 'expansions')).filter((e) => e.game_id === POKEMON);

  const found = new Map(); // Cardmarket product id -> CardTrader card
  const twins = new Set(); // CardTrader ids of cards that a wishlist would mix up with a plainer one
  const bySet = new Map();
  for (const e of entries) {
    if (!productId(e)) continue;
    const set = e.card.set?.name;
    if (!bySet.has(set)) bySet.set(set, []);
    bySet.get(set).push(e);
  }
  const downloads = new Map(); // several of our sets can point at one expansion
  const load = (id) => {
    if (!downloads.has(id)) downloads.set(id, request(token, `blueprints/export?expansion_id=${id}`));
    return downloads.get(id);
  };
  const queue = [...bySet];
  const total = queue.length;
  let done = 0;
  await Promise.all(Array.from({ length: PARALLEL_REQUESTS }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [set, wanted] = next;
      for (const expansion of expansionsFor(set, expansions)) {
        if (wanted.every((e) => found.has(productId(e)))) break;
        try {
          const cards = await load(expansion.id);
          for (const b of cards) for (const id of b.card_market_ids || []) if (!found.has(id)) found.set(id, b);
          for (const e of wanted) {
            const b = found.get(productId(e));
            if (b && cards.includes(b) && hasPlainerTwin(b, cards)) twins.add(b.id);
          }
        } catch (err) {
          queue.length = 0;
          throw err;
        }
      }
      onProgress(`Finding your cards on CardTrader… ${++done} of ${total} sets`);
    }
  }));

  const sent = [];
  const unclear = [];
  const lines = new Set();
  for (const e of entries) {
    const b = found.get(productId(e));
    if (!b) continue;
    // Two of our entries can share one CardTrader card, which would order it twice.
    const line = JSON.stringify(wishlistItem(e, b));
    (twins.has(b.id) || lines.has(line) ? unclear : sent).push(e);
    lines.add(line);
  }
  const notFound = entries.filter((e) => !found.has(productId(e)));
  let check = null;
  if (sent.length) {
    onProgress('Creating the wishlist…');
    await request(token, 'wishlists', {
      deck: {
        game_id: POKEMON,
        name,
        public: false,
        deck_items_attributes: sent.map((e) => wishlistItem(e, found.get(productId(e)))),
      },
    });
    onProgress('Checking the wishlist…');
    check = await checkWishlist(token, name).catch(() => null);
    if (check && check.onList < sent.length) {
      // CardTrader may still be filling it in, so look once more before reporting a problem.
      await new Promise((resolve) => { setTimeout(resolve, 2000); });
      check = await checkWishlist(token, name).catch(() => check);
    }
  }
  return { sent, unclear, notFound, check };
}
