import {
  DEFAULT_SETTINGS, PRICE_SOURCES, variantLabel, baseVariant, CONDITIONS,
  guessDexNumber, expandEntries, effectivePrice, marketPriceDkk,
  summarize, formatDkk, shopUrl, buyList, cardmarketBuyUrl, toCsv, dkkRateUrl, parseDkkRate, keepRecordedCards,
} from './lib.js';
import { createClient } from './tcgdex.js';
import { sendWishlist } from './cardtrader.js';

const STORAGE_KEY = 'pokemon-master-set:v1';
const CARDTRADER_KEY = 'pokemon-master-set:cardtrader-token'; // on its own so that backups never contain it
const NAME_SAMPLE = 24; // cards to look at when working out which Pokémon a name means

const $ = (sel) => document.querySelector(sel);

// ---------- persistence ----------

function loadStore() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (raw && raw.projects) return { ...raw, settings: { ...DEFAULT_SETTINGS, ...raw.settings } };
  } catch { /* fall through to a fresh store */ }
  return { settings: { ...DEFAULT_SETTINGS }, projects: {}, active: null };
}

let store = loadStore();

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch (err) {
    setStatus(`Could not save to browser storage: ${err.message}. Export a backup!`, true);
  }
}

const ui = { filter: 'all', text: '', sort: 'release', view: 'grid' };

// ---------- API ----------

const newClient = () => createClient((done, total) => setStatus(`Fetching cards… ${done} of ${total}`));

/** Resolve the user's input to a project: every card of that Pokémon. */
async function fetchProject(input) {
  const client = newClient();
  const term = input.trim();
  let dex = /^\d+$/.test(term) ? Number(term) : null;
  if (dex == null) {
    dex = guessDexNumber(await client.cardsByName(term, NAME_SAMPLE), term);
    if (dex == null) {
      const cards = await client.cardsByName(term);
      if (!cards.length) throw new Error(`No cards found for "${term}"`);
      return { id: `name-${term.toLowerCase()}`, label: term, cards };
    }
  }
  const cards = await client.cardsByDex(dex);
  if (!cards.length) throw new Error(`No cards found for Pokédex #${dex}`);
  return { id: `dex-${dex}`, label: labelFor(cards, dex), cards };
}

/** Fetch a saved project's cards again. Its id says what it was a search for. */
async function refetchCards(p) {
  const [, kind, value] = p.id.match(/^(dex|name)-(.*)$/s);
  const cards = await (kind === 'dex' ? newClient().cardsByDex(Number(value)) : newClient().cardsByName(value));
  if (!cards.length) throw new Error(`No cards found for ${p.label}. Your saved list was not changed.`);
  return cards;
}

function labelFor(cards, dex) {
  // Shortest single-Pokémon card name is usually the plain species name.
  const names = cards.filter((c) => c.nationalPokedexNumbers?.length === 1).map((c) => c.name);
  const name = names.sort((a, b) => a.length - b.length)[0] || cards[0]?.name || 'Pokémon';
  return `${name} #${dex}`;
}

// ---------- actions ----------

async function loadProject(input) {
  setStatus(`Searching for ${input}…`);
  setBusy(true);
  try {
    const p = await fetchProject(input);
    const existing = store.projects[p.id];
    const collection = existing?.collection || {};
    const cards = keepRecordedCards(p.cards, existing?.cards, collection);
    store.projects[p.id] = { ...p, cards, fetchedAt: new Date().toISOString(), collection };
    store.active = p.id;
    save();
    setStatus(`Loaded ${cards.length} cards (${expandEntries(cards, collection).length} variants) for ${p.label}.`);
    render();
  } catch (err) {
    setStatus(friendlyError(err), true);
  } finally {
    setBusy(false);
  }
}

async function refreshActive() {
  const p = activeProject();
  if (!p) return;
  setStatus('Refreshing card list and prices…');
  setBusy(true);
  try {
    p.cards = keepRecordedCards(await refetchCards(p), p.cards, p.collection);
    p.fetchedAt = new Date().toISOString();
    save();
    setStatus(`Updated ${p.cards.length} cards.`);
    render();
  } catch (err) {
    setStatus(friendlyError(err), true);
  } finally {
    setBusy(false);
  }
}

function friendlyError(err) {
  if (err instanceof TypeError) return 'Could not reach the card service (TCGdex). Check your connection and try again.';
  if (err.status === 429) return 'The card service (TCGdex) is limiting requests. Wait a minute and try again.';
  return err.message;
}

function activeProject() {
  return store.projects[store.active] || null;
}

// ---------- rendering ----------

function setStatus(msg, isError = false) {
  const el = $('#status');
  el.textContent = msg;
  el.classList.toggle('error', isError);
}

function setBusy(busy) {
  document.querySelectorAll('#search-form button, #refresh-btn').forEach((b) => { b.disabled = busy; });
}

function renderProjectSelect() {
  const sel = $('#project-select');
  const ids = Object.keys(store.projects);
  sel.hidden = ids.length === 0;
  sel.replaceChildren(...ids.map((id) => {
    const o = new Option(store.projects[id].label, id);
    o.selected = id === store.active;
    return o;
  }));
}

function visibleEntries(entries, collection) {
  const text = ui.text.toLowerCase();
  let list = entries.filter((e) => {
    const st = collection[e.key] || {};
    if (ui.filter === 'excluded') { if (!st.excluded) return false; }
    else if (st.excluded) return false;
    if (ui.filter === 'missing' && st.owned) return false;
    if (ui.filter === 'owned' && !st.owned) return false;
    if (!text) return true;
    const hay = `${e.card.name} ${e.card.set?.name} ${e.card.set?.series} ${e.card.rarity} ${variantLabel(e.variant)} ${e.card.number} ${st.note || ''}`;
    return hay.toLowerCase().includes(text);
  });
  if (ui.sort !== 'release') {
    const dir = ui.sort === 'price-desc' ? -1 : 1;
    const price = (e) => effectivePrice(e, collection[e.key], store.settings).value;
    list = [...list].sort((a, b) => {
      const pa = price(a); const pb = price(b);
      if (pa == null) return 1;
      if (pb == null) return -1;
      return (pa - pb) * dir;
    });
  }
  return list;
}

function render() {
  renderProjectSelect();
  const p = activeProject();
  $('#empty').hidden = !!p;
  $('#collection').hidden = !p;
  if (!p) return;

  const entries = expandEntries(p.cards, p.collection);
  const s = summarize(entries, p.collection, store.settings);
  const pct = s.total ? (s.owned / s.total) * 100 : 0;

  $('#project-title').textContent = p.label;
  $('#progress-bar').style.width = `${pct}%`;
  $('#stat-owned').textContent = `${s.owned} / ${s.total} (${pct.toFixed(1)}%)`;
  $('#stat-value').textContent = formatDkk(s.ownedValue);
  $('#stat-spent').textContent = formatDkk(s.spent);
  $('#stat-remaining').textContent = formatDkk(s.remainingCost);
  const notes = [
    `Prices: ${PRICE_SOURCES[store.settings.priceSource]}, updated ${new Date(p.fetchedAt).toLocaleDateString('da-DK')}.`,
  ];
  if (s.unpriced) notes.push(`${s.unpriced} missing card(s) have no price and aren't counted in “Left to buy”.`);
  if (s.ordered) notes.push(`${s.ordered} ordered and on the way, not counted in “Left to buy”.`);
  if (s.excluded) notes.push(`${s.excluded} excluded.`);
  $('#stat-note').textContent = notes.join(' ');

  const list = visibleEntries(entries, p.collection);
  const container = $('#cards');
  container.className = `cards ${ui.view}`;
  if (!list.length) {
    const msg = document.createElement('p');
    msg.className = 'muted';
    msg.textContent = 'Nothing matches this filter.';
    container.replaceChildren(msg);
    return;
  }
  container.replaceChildren(...list.map((e) => cardTile(e, p.collection[e.key] || {})));
}

function cardTile(entry, st) {
  const { card, variant } = entry;
  const price = effectivePrice(entry, st, store.settings);
  const el = document.createElement('article');
  el.className = 'tile';
  el.classList.toggle('owned', !!st.owned);
  el.classList.toggle('excluded', !!st.excluded);
  el.classList.toggle('ordered', !!st.ordered && !st.owned);
  el.dataset.key = entry.key;
  el.innerHTML = `
    <button class="tile-img" type="button" data-action="edit" aria-label="Edit">
      <img loading="lazy" alt="">
      <span class="badge"></span>
    </button>
    <div class="tile-info">
      <div class="tile-name"></div>
      <div class="tile-set muted small"></div>
      <div class="tile-price"></div>
    </div>
    <label class="tile-own"><input type="checkbox" data-action="toggle"> Owned</label>`;
  el.querySelector('img').src = card.images?.small || '';
  el.querySelector('img').alt = `${card.name} ${card.set?.name} ${card.number}`;
  el.querySelector('.badge').textContent = variantLabel(variant);
  el.querySelector('.badge').dataset.variant = baseVariant(variant);
  el.querySelector('.tile-name').textContent = card.name;
  el.querySelector('.tile-set').textContent =
    `${card.set?.name} · ${card.number}/${card.set?.printedTotal ?? '?'} · ${card.rarity || 'No rarity'}`;
  const priceEl = el.querySelector('.tile-price');
  priceEl.textContent = formatDkk(price.value);
  if (price.source === 'manual') priceEl.title = 'Your price';
  priceEl.classList.toggle('manual', price.source === 'manual');
  el.querySelector('input').checked = !!st.owned;
  return el;
}

// ---------- card dialog ----------

let editingKey = null;

function openCardDialog(key) {
  const p = activeProject();
  const entry = expandEntries(p.cards, p.collection).find((e) => e.key === key);
  if (!entry) return;
  editingKey = key;
  const st = p.collection[key] || {};
  const { card, variant } = entry;

  $('#cd-img').src = card.images?.large || card.images?.small || '';
  $('#cd-img').alt = card.name;
  $('#cd-title').textContent = `${card.name} — ${variantLabel(variant)}`;
  $('#cd-meta').textContent =
    `${card.set?.series} · ${card.set?.name} (${card.set?.releaseDate}) · #${card.number}/${card.set?.printedTotal ?? '?'} · ${card.rarity || 'No rarity'}${card.artist ? ` · Illus. ${card.artist}` : ''}`;

  const cmSettings = (src) => ({ ...store.settings, priceSource: src });
  const parts = ['cm-trend', 'cm-avg30', 'cm-low', 'tcp-market']
    .map((src) => [src, marketPriceDkk(card, variant, cmSettings(src))])
    .filter(([, v]) => v != null)
    .map(([src, v]) => `${PRICE_SOURCES[src].replace(/ \(.*\)/, '')}: ${formatDkk(v)}`);
  $('#cd-prices').textContent = parts.length ? parts.join(' · ') : 'No market price available.';

  $('#cd-owned').checked = !!st.owned;
  $('#cd-ordered').checked = !!st.ordered;
  $('#cd-condition').value = st.condition || '';
  $('#cd-paid').value = st.paid ?? '';
  $('#cd-manual').value = st.manualPrice ?? '';
  $('#cd-note').value = st.note || '';
  $('#cd-excluded').checked = !!st.excluded;

  const links = [];
  if (card.cardmarket?.url) links.push(['Cardmarket listing', cardmarketBuyUrl(entry)]);
  for (const s of store.settings.shopLinks) links.push([`Search ${s.name}`, shopUrl(s.url, card)]);
  $('#cd-links').replaceChildren(...links.map(([label, href]) => {
    const a = document.createElement('a');
    a.href = href; a.target = '_blank'; a.rel = 'noopener'; a.textContent = label;
    return a;
  }));

  $('#card-dialog').returnValue = '';
  $('#card-dialog').showModal();
}

function saveCardDialog() {
  const p = activeProject();
  const num = (v) => (v === '' ? null : Number(v));
  const st = {
    owned: $('#cd-owned').checked,
    ordered: $('#cd-ordered').checked && !$('#cd-owned').checked,
    condition: $('#cd-condition').value,
    paid: num($('#cd-paid').value),
    manualPrice: num($('#cd-manual').value),
    note: $('#cd-note').value.trim(),
    excluded: $('#cd-excluded').checked,
  };
  const empty = !st.owned && !st.ordered && !st.condition && st.paid == null && st.manualPrice == null && !st.note && !st.excluded;
  if (empty) delete p.collection[editingKey];
  else p.collection[editingKey] = st;
  save();
  render();
}

// ---------- buy missing dialog ----------

const openedKeys = new Set(); // cards whose shop page was opened since the app loaded

let buyShown = []; // the rows in the dialog; ticking Ordered must not pull more cards into the limit

function openBuyDialog() {
  $('#ct-token').value = localStorage.getItem(CARDTRADER_KEY) || '';
  $('#ct-status').textContent = '';
  renderBuyList();
  $('#buy-dialog').showModal();
}

function renderBuyList() {
  const p = activeProject();
  const entries = expandEntries(p.cards, p.collection);
  const limit = $('#buy-limit').value === '' ? null : Number($('#buy-limit').value);
  const { list, total, next, missing, unpriced } = buyList(entries, p.collection, store.settings, limit);
  buyShown = list;

  const parts = [];
  if (limit == null) {
    parts.push(`${missing} cards to buy, about ${formatDkk(total)} before shipping.`);
  } else {
    const s = summarize(entries, p.collection, store.settings);
    const pct = (n) => `${((n / (s.total || 1)) * 100).toFixed(1)}%`;
    const have = s.owned + s.ordered;
    parts.push(`${formatDkk(limit)} gets you ${list.length} of ${missing} missing cards, for about ${formatDkk(total)} before shipping.`);
    if (list.length) parts.push(`That takes your set from ${pct(have)} to ${pct(have + list.length)}.`);
    if (next) parts.push(`Next cheapest: ${formatDkk(next.price)}`);
  }
  if (unpriced) parts.push(`${unpriced} have no known price${limit == null ? '' : ' and are left out'}.`);
  $('#buy-summary').textContent = parts.join(' ');
  $('#buy-list').replaceChildren(...list.map(buyRow));
  updateNextButton();
}

function buyRow(entry) {
  const { card, variant, key, price } = entry;
  const li = document.createElement('li');
  li.dataset.key = key;
  li.classList.toggle('opened', openedKeys.has(key));
  li.innerHTML = `
    <a target="_blank" rel="noopener"></a>
    <span class="buy-price"></span>
    <label class="check"><input type="checkbox"> Ordered</label>`;
  const a = li.querySelector('a');
  a.href = cardmarketBuyUrl(entry);
  a.textContent = `${card.name} · ${variantLabel(variant)} · ${card.set?.name} ${card.number}`;
  li.querySelector('.buy-price').textContent = formatDkk(price);
  return li;
}

function updateNextButton() {
  const left = buyShown.filter((e) => !openedKeys.has(e.key)).length;
  const btn = $('#buy-next');
  btn.disabled = left === 0;
  btn.textContent = left || !buyShown.length ? `Open next card (${left} left)` : 'All opened';
}

function markOpened(key) {
  openedKeys.add(key);
  const row = [...$('#buy-list').children].find((li) => li.dataset.key === key);
  row?.classList.add('opened');
  row?.scrollIntoView({ block: 'nearest' });
  updateNextButton();
}

function openNextCard() {
  const next = buyShown.find((e) => !openedKeys.has(e.key));
  if (!next) return;
  window.open(cardmarketBuyUrl(next), '_blank', 'noopener');
  markOpened(next.key);
}

function sentMessage(name, sent, check) {
  if (!sent) return 'No wishlist was made, because none of these cards can go on one.';
  if (!check) return `CardTrader accepted ${sent} cards, but the app could not check the result. On CardTrader, open your profile and then Wishlist, and look for “${name}”.`;
  if (!check.onList) {
    const others = check.wishlists.length ? `The Pokémon wishlists it does have: ${check.wishlists.join(', ')}.` : 'It has no Pokémon wishlists.';
    return `Something went wrong: CardTrader accepted ${sent} cards, but your account has no wishlist “${name}” with cards on it. ${others}`;
  }
  const short = check.onList < sent ? ` CardTrader left out ${sent - check.onList} of the ${sent} cards sent.` : '';
  return `Done. CardTrader confirms ${check.onList} cards on the wishlist “${name}”.${short} Before you buy, set a minimum condition there and check the cards.`;
}

async function sendToCardTrader() {
  const status = $('#ct-status');
  const token = $('#ct-token').value.trim();
  if (!token) { status.textContent = 'Paste your access token first.'; return; }
  if (!buyShown.length) { status.textContent = 'There are no cards in the list.'; return; }
  const btn = $('#ct-send');
  btn.disabled = true;
  try {
    localStorage.setItem(CARDTRADER_KEY, token);
    // The time keeps two sends on one day apart.
    const name = `${activeProject().label} ${new Date().toLocaleString('sv-SE').slice(0, 16)}`;
    const { sent, unclear, notFound, check } = await sendWishlist(token, name, buyShown, (msg) => { status.textContent = msg; });
    const names = (list) => list.map((e) => `${e.card.name} ${variantLabel(e.variant)} (${e.card.set?.name} ${e.card.number})`).join(', ');
    status.textContent = [
      sentMessage(name, sent.length, check),
      unclear.length && `Not sent, because a CardTrader wishlist can’t tell them from another version in the same set: ${names(unclear)}. Buy these from the list above.`,
      notFound.length && `Not found there: ${names(notFound)}.`,
    ].filter(Boolean).join(' ');
    if (check?.onList) {
      const a = document.createElement('a');
      a.href = check.url; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Open the wishlist on CardTrader';
      status.append(document.createElement('br'), a);
    }
  } catch (err) {
    status.textContent = err instanceof TypeError ? 'Could not reach CardTrader. Check your connection and try again.' : err.message;
  } finally {
    btn.disabled = false;
    status.scrollIntoView({ block: 'nearest' });
  }
}

function forgetCardTraderToken() {
  localStorage.removeItem(CARDTRADER_KEY);
  $('#ct-token').value = '';
  $('#ct-status').textContent = 'Token removed from this browser.';
}

function setOrdered(key, ordered) {
  const { collection } = activeProject();
  collection[key] = { ...(collection[key] || {}), ordered };
  save();
  render();
  // Keep the row in place so a slip can be undone; it is gone the next time the list opens.
}

// ---------- settings dialog ----------

function openSettings() {
  const s = store.settings;
  $('#st-eur').value = s.eurToDkk;
  $('#st-usd').value = s.usdToDkk;
  $('#st-source').value = s.priceSource;
  $('#st-vat').checked = s.usImportVat;
  $('#st-links').value = s.shopLinks.map((l) => `${l.name} | ${l.url}`).join('\n');
  $('#settings-dialog').returnValue = '';
  $('#settings-dialog').showModal();
}

function saveSettings() {
  const links = $('#st-links').value.split('\n')
    .map((line) => line.split('|').map((x) => x.trim()))
    .filter(([name, url]) => name && url && /^https?:\/\//.test(url))
    .map(([name, url]) => ({ name, url }));
  store.settings = {
    ...store.settings,
    eurToDkk: Number($('#st-eur').value) || DEFAULT_SETTINGS.eurToDkk,
    usdToDkk: Number($('#st-usd').value) || DEFAULT_SETTINGS.usdToDkk,
    priceSource: $('#st-source').value,
    usImportVat: $('#st-vat').checked,
    shopLinks: links,
  };
  save();
  render();
}

async function fetchLiveRates() {
  const btn = $('#st-live');
  btn.disabled = true;
  try {
    const [eur, usd] = await Promise.all(['EUR', 'USD'].map(async (from) => {
      const res = await fetch(dkkRateUrl(from), { signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error(res.status);
      return parseDkkRate(await res.json(), from);
    }));
    $('#st-eur').value = eur;
    $('#st-usd').value = usd;
    btn.textContent = 'Rates updated ✓';
  } catch {
    // The inputs keep their current values, so the rates can still be typed in.
    btn.textContent = 'Could not fetch rates. Enter them above, or try again';
  } finally {
    btn.disabled = false;
  }
}

function download(filename, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportBackup() {
  download(`pokemon-master-set-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(store, null, 2), 'application/json');
}

async function importBackup(file) {
  try {
    const data = JSON.parse(await file.text());
    if (!data.projects) throw new Error('Not a backup file');
    if (!confirm('Replace your current collection with this backup?')) return;
    store = { ...data, settings: { ...DEFAULT_SETTINGS, ...data.settings } };
    save();
    $('#settings-dialog').close();
    render();
    setStatus('Backup imported.');
  } catch (err) {
    alert(`Import failed: ${err.message}`);
  }
}

// ---------- wiring ----------

function init() {
  $('#cd-condition').replaceChildren(...CONDITIONS.map((c) => new Option(c || '—', c)));
  $('#st-source').replaceChildren(...Object.entries(PRICE_SOURCES).map(([v, l]) => new Option(l, v)));

  $('#search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('#search-input').value.trim();
    if (v) loadProject(v);
  });
  $('#project-select').addEventListener('change', (e) => {
    store.active = e.target.value;
    save();
    render();
  });
  $('#refresh-btn').addEventListener('click', refreshActive);
  $('#delete-btn').addEventListener('click', () => {
    const p = activeProject();
    if (!p || !confirm(`Remove ${p.label} and everything you've recorded for it?`)) return;
    delete store.projects[store.active];
    store.active = Object.keys(store.projects)[0] || null;
    save();
    render();
  });
  $('#csv-btn').addEventListener('click', () => {
    const p = activeProject();
    const csv = toCsv(expandEntries(p.cards, p.collection), p.collection, store.settings);
    download(`${p.label.replace(/\W+/g, '-')}.csv`, `﻿${csv}`, 'text/csv');
  });

  document.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => {
    ui.filter = b.dataset.filter;
    document.querySelectorAll('[data-filter]').forEach((x) => x.classList.toggle('on', x === b));
    render();
  }));
  document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => {
    ui.view = b.dataset.view;
    document.querySelectorAll('[data-view]').forEach((x) => x.classList.toggle('on', x === b));
    render();
  }));
  $('#filter-text').addEventListener('input', (e) => { ui.text = e.target.value; render(); });
  $('#sort-select').addEventListener('change', (e) => { ui.sort = e.target.value; render(); });

  $('#cards').addEventListener('click', (e) => {
    const tile = e.target.closest('.tile');
    if (!tile) return;
    if (e.target.closest('[data-action="edit"]')) openCardDialog(tile.dataset.key);
  });
  $('#cards').addEventListener('change', (e) => {
    if (e.target.dataset.action !== 'toggle') return;
    const key = e.target.closest('.tile').dataset.key;
    const p = activeProject();
    const st = { ...(p.collection[key] || {}), owned: e.target.checked };
    if (st.owned) delete st.ordered; // it has arrived
    p.collection[key] = st;
    save();
    render();
  });

  $('#card-dialog').addEventListener('close', () => {
    if ($('#card-dialog').returnValue === 'save') saveCardDialog();
  });
  $('#buy-btn').addEventListener('click', openBuyDialog);
  $('#buy-limit').addEventListener('input', renderBuyList);
  // Enter would press the form's Close button.
  for (const id of ['#buy-limit', '#ct-token']) $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
  $('#ct-send').addEventListener('click', sendToCardTrader);
  $('#ct-forget').addEventListener('click', forgetCardTraderToken);
  $('#buy-next').addEventListener('click', openNextCard);
  $('#buy-list').addEventListener('click', (e) => {
    if (e.target.closest('a')) markOpened(e.target.closest('li').dataset.key);
  });
  $('#buy-list').addEventListener('change', (e) => setOrdered(e.target.closest('li').dataset.key, e.target.checked));
  $('#settings-btn').addEventListener('click', openSettings);
  $('#settings-dialog').addEventListener('close', () => {
    if ($('#settings-dialog').returnValue === 'save') saveSettings();
  });
  $('#st-live').addEventListener('click', fetchLiveRates);
  $('#st-export').addEventListener('click', exportBackup);
  $('#st-import').addEventListener('change', (e) => {
    if (e.target.files[0]) importBackup(e.target.files[0]);
    e.target.value = '';
  });

  render();
}

init();
