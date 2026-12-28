# Pokémon Master Set tracker (DKK)

A small browser app for collecting a **master set of one Pokémon**: every English card of it, in every printed
variant (normal, holo, reverse holo, 1st edition…) and special print (Poké Ball, Master Ball, stamped…). All prices are shown in **Danish kroner**.

## What it does

- **Finds every card of a Pokémon.** Type a name (`Umbreon`) or a National Pokédex number (`197`). A name is
  resolved to its Pokédex number, so the set also includes cards like *Dark Umbreon*, *Umbreon VMAX* and tag teams
  such as *Umbreon & Darkrai GX*.
- **Splits each card into its variants.** Each variant is a separate checklist entry, because that is what a
  master set counts.
- **Prices in DKK, from the market Danes actually buy on.** By default it uses the **Cardmarket** trend price,
  converted from EUR to DKK. Cardmarket is an EU marketplace, so there is no customs or extra VAT. You can switch to
  the Cardmarket 30-day average or the lowest listing. You can also use TCGplayer (US) prices, with the 25% Danish
  import VAT (moms) added.
- **Your own prices win.** If you find a card cheaper (or only) on DBA, Facebook or in a local shop, enter
  *My price* and the totals use it instead.
- **Tracks your collection:** owned, condition (MT/NM/EX/GD/LP/PL/PO), what you paid and notes. Shows progress,
  the value of what you own, what you have spent and **what is left to buy**.
- **Buy missing:** lists the cards you still need, cheapest first. Set a spending limit to see which
  cards it covers and how far it takes your set. Each card opens on Cardmarket at the exact print. Add them to one Wants list there, then let Cardmarket's Shopping Wizard pick the
  sellers. Cards you mark as ordered leave the list and *Left to buy* until you mark them owned.
- **Send to CardTrader:** turns the same list into a private wishlist in your CardTrader account, using an access token from
  your CardTrader settings. The token stays in your browser and out of backups. Alternate arts that share a
  name with a plainer card in the same set are left out, because CardTrader wishlists can't tell them apart.
- **Exclude cards** you don't count toward your set, for example certain promos or Japanese-only prints.
- **Quick search links** for each card: the exact Cardmarket listing, DBA and Cardmarket search. You can add
  more shops in Settings using a `{q}` placeholder, e.g. `My shop | https://shop.dk/search?q={q}`.
- **Export:** a CSV file (semicolon-separated, so Danish Excel opens it correctly) and a JSON backup with restore.

Your collection is saved in your browser's `localStorage`. Nothing is sent anywhere except requests to the card API,
the exchange rate service and, if you use it, CardTrader.
Export a backup now and then.

## Running it

It is plain HTML, CSS and JavaScript, so there is nothing to build. Because it uses ES modules, you need to
serve it over HTTP rather than open the file directly:

```sh
npm start            # or: python3 -m http.server 8000
# open http://localhost:8000
```

To get it on your phone, enable **GitHub Pages** for the repository (Settings → Pages → deploy from branch,
root folder).

## Data sources

- Card data and prices: [TCGdex](https://tcgdex.dev), a free, open-source card database. It needs no key and passes on
  Cardmarket (EUR) and TCGplayer (USD) prices. It replaces the Pokémon TCG API, which
  [goes offline on March 1, 2027](https://github.com/PokemonTCG/pokemon-tcg-data).
- Exchange rates: defaults are EUR→DKK 7.46 (the krone is pegged to the euro) and an approximate USD rate.
  *Fetch today's rates* in Settings pulls ECB rates from [Frankfurter](https://frankfurter.dev)
  (API v2). If that fails, the current rates stay in place and you can type your own.

### Known limitations

- The API covers **English** cards only. Japanese prints aren't listed.
- Special prints are the ones TCGdex records. Jumbo cards are left out. A special print without a price of its own shows
  no price, rather than the ordinary card's. Exclude any you don't count, such as error cards or tournament prizes.
- Variant detection is based on which variants have price data. Very new or obscure cards may be missing a
  variant. Older sets sometimes list one that wasn't actually printed; mark those as excluded.
- If a refresh changes a card's variants, your saved records stay visible. A record is shown under the matching new
  variant (e.g. Normal becomes Holo), or as its own entry when there is no single clear match.
- TCGdex has no entry for a few alternate-art promos (e.g. *Guardians Rising 19a*). Ones you have already recorded
  stay in your list with their last known price.
- Cardmarket gives one price for "non-reverse" and one for reverse holo. So 1st Edition and Unlimited prints of
  the same card show the same Cardmarket price. Use *My price* for those, or switch the price source to TCGplayer.

## Development

```sh
npm test   # unit tests for the pricing / variant / summary logic (Node 18+)
```

- `src/lib.js`: pure logic (variants, pricing, totals, CSV)
- `src/tcgdex.js`: card source: requests, and conversion of card ids, variants and prices
- `src/cardtrader.js`: matches the buy list to CardTrader's cards and creates the wishlist
- `src/app.js`: UI and storage
