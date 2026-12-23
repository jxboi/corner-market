// What popular electronics really sell for used in Singapore. AI models remember launch-time prices and
// ask too much, so the listing writer is shown this list, and its price is capped by it as a backstop.
// S$, one working item, base storage, seen in December 2026 at a phone shop and on Carousell. A person selling
// to a neighbour gives no warranty, so these sit a little under shop prices. They date quickly: update CHECKED too.
'use strict';

const CHECKED = 'December 2026';
// [what it is, how to spot it, low, high]
const USED = [
  ['iPhone 11', /\biphone 11\b(?! ?pro)/i, 130, 180],
  ['iPhone 12', /\biphone 12\b(?! ?(?:pro|mini))/i, 190, 250],
  ['iPhone 13', /\biphone 13\b(?! ?(?:pro|mini))/i, 260, 320],
  ['iPhone 13 Pro', /\biphone 13 ?pro\b(?! ?max)/i, 320, 380],
  ['iPhone 14', /\biphone 14\b(?! ?(?:pro|plus))/i, 330, 420],
  ['iPhone 15', /\biphone 15\b(?! ?(?:pro|plus))/i, 420, 520],
  ['iPhone 16', /\biphone 16\b(?! ?(?:pro|plus|e))/i, 560, 690],
  ['Samsung Galaxy S22', /\bs22\b(?! ?(?:ultra|plus|\+))/i, 120, 180],
  ['Samsung Galaxy S23', /\bs23\b(?! ?(?:ultra|plus|\+|fe))/i, 210, 290],
  ['Samsung Galaxy S24', /\bs24\b(?! ?(?:ultra|plus|\+|fe))/i, 370, 470],
  ['Nintendo Switch OLED', /\bswitch\b.{0,12}\boled\b|\boled\b.{0,12}\bswitch\b/i, 180, 230],
  ['PlayStation 5', /\b(?:ps ?5|playstation ?5)\b(?! ?pro)/i, 420, 550]
];
// A case for a phone isn't a phone, and a phone that's broken isn't on this list.
const ACCESSORY = /\b(?:case|cover|protector|charger|cable|dock|controller only|game for|strap|holder|stand|box only|(?:games?|case|cover) for)\b/i;

const guide = () => `Used prices in Singapore, ${CHECKED} (S$, one working item, base storage): ${USED.map(([n, , lo, hi]) => `${n} ${lo}-${hi}`).join('; ')}.`;
// The one model a title names, or null. Two models in one title could be either.
function usedPrice(title) {
  const t = String(title || ''), hits = USED.filter(x => x[1].test(t));
  return hits.length === 1 && !(ACCESSORY.test(t) && !/\bwith\b/i.test(t)) ? { name: hits[0][0], low: hits[0][2], high: hits[0][3] } : null;
}
// Games, a box or a spare controller add a little on top, more storage a bit more.
const cap = title => { const u = usedPrice(title); return u ? Math.round(u.high * (/\b(?:256|512|825)\s?gb\b|\b[12]\s?tb\b/i.test(title) ? 1.45 : 1.2)) : Infinity; };

module.exports = { CHECKED, USED, guide, usedPrice, cap };
