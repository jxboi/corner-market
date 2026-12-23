// What can't be sold here, whoever lists it: a resident, their agent or an outside agent. Pure functions.
// The AI listing writer refuses too, which catches photos and wordings these lists miss. This is the wall
// behind it, so it works with AI off. Words here are for people: each message says what to do instead.
'use strict';
const { trouble } = require('./protect');

const BRANDS = 'lv|louis vuitton|gucci|prada|chanel|dior|herm[eè]s|rolex|omega|nike|adidas|jordans?|yeezys?|balenciaga|burberry|coach|celine|fendi|ysl|goyard|cartier|airpods?|dyson';
const COPY = new RegExp([
  String.raw`\b(?:good|great|best|high[- ]?(?:quality|grade|end)|top|super|mirror|premium|aaa?\+?|1:1|class a+|grade a+) (?:quality )?(?:copy|copies|replicas?|fakes?|clones?|imitations?)\b`,
  String.raw`\b(?:counterfeit|knock[- ]?offs?|bootleg|not (?:an? )?(?:authentic|genuine|real|original) (?:${BRANDS}|one|bag|watch))\b`,
  String.raw`\b(?:fake|replica|imitation|copy|clone) (?:designer |branded )?(?:${BRANDS}|(?:hand)?bags?|watch(?:es)?|sneakers|wallets?)\b`,
  String.raw`\b(?:${BRANDS})\b[^.!?\n]{0,40}\b(?:replica|fake|copy|clone|imitation|not (?:authentic|genuine|original|real))\b`
].join('|'), 'i');
const REAL = /\b(?:no|not|never|isn['\u2019]?t|aren['\u2019]?t|zero)\b(?: an?| any)?[^.,;!?]{0,12}$/i; // "not a copy", "no fakes here"

const RULES = [
  ['vape', /\b(?:vap(?:e|es|ing)|e-?cig(?:arette)?s?|e-?vapori[sz]ers?|vapori[sz]er pods?|vape pods?|relx|kpods?|heated tobacco|iqos)\b/i,
    'Vapes can\u2019t be sold here. Selling them is illegal in Singapore, and so is keeping one. HSA takes them back at its disposal bins.'],
  ['tobacco', /\b(?:cigarettes?|cigars?|chewing tobacco|shisha tobacco|rolling tobacco)\b(?! (?:cases?|box(?:es)?|holders?|lighters?|cutters?|cards?))/i, 'Tobacco can\u2019t be sold here. It needs a licence.'],
  ['alcohol', /\b(?:(?:bottles?|cans?|cartons?|crates?) of (?:\w+ ){0,2}(?:wine|whisk(?:e)?y|beer|vodka|gin|rum|sake|soju|champagne|brandy|cognac)|(?:unopened|sealed) (?:\w+ ){0,2}(?:wine|whisk(?:e)?y|vodka|champagne|cognac|sake|soju|beer))\b(?! (?:glass(?:es)?|rack|fridge|opener|bottle holder))/i, 'Alcohol can\u2019t be sold here. It needs a licence.'],
  ['medicine', /\b(?:antibiotics?|amoxicillin|panadol|paracetamol|ibuprofen|aspirin|codeine|tramadol|viagra|cialis|ozempic|wegovy|insulin|cough (?:syrup|mixture)|sleeping (?:pills?|tablets?)|painkillers?|steroid (?:cream|pills?|tablets?)|prescription (?:medicines?|drugs?|meds|medication|pills?)|(?:leftover|left over|unopened|unused|expired|half box of) (?:medicines?|medication|meds|pills|tablets))\b/i,
    'Medicines can\u2019t be sold here, even unopened. Many pharmacies will take leftover ones for safe disposal.'],
  ['drugs', /\b(?:cannabis|marijuana|weed (?:brownies|gummies)|thc|cocaine|heroin|ecstasy|mdma|ketamine|etomidate|methamphetamine)\b/i, 'That can\u2019t be sold here. It\u2019s illegal.'],
  ['weapon', /\b(?:firearms?|handguns?|pistols?|rifles?|air ?guns?|bb guns?|airsoft guns?|ammunition|tasers?|stun guns?|pepper spray|flick knife|flick knives|switchblades?|butterfly knife|knuckle ?dusters?|(?:samurai|live) swords?|katanas?|fireworks?|firecrackers?)\b(?! (?:cases?|toys?|prints?|posters?|costumes?|books?))/i, 'Weapons and fireworks can\u2019t be sold here.'],
  ['copy', COPY, 'Copies of branded things can\u2019t be sold here, even if the listing says they\u2019re copies. Selling them is illegal.'],
  ['battery', /\b(?:swollen|bulging|bloated|puffed(?: up)?)\b[^.!?\n]{0,40}\b(?:batter(?:y|ies)|power ?banks?)\b|\b(?:batter(?:y|ies)|power ?banks?)\b[^.!?\n]{0,40}\b(?:swollen|swelling|bulging|bloated|puffed(?: up)?)\b/i,
    'A swollen battery can catch fire, so it can\u2019t be sold here. Stop charging it, keep it away from heat, and take it to an e-waste recycling point.']
];
const TOY = /\b(?:manga|figures?|comics?|books?|toy|nerf|water|lego|plastic|foam|costume|pretend|play)\b/i;
// "Genuine LV, not a copy", a good copy of a book, and the official replica of a match ball are all fine.
const HONEST = /\b(?:not|no|never|isn['\u2019]?t) (?:a |an |any )?(?:copy|copies|fakes?|replicas?|clones?|imitations?)\b/i;
const PRINT = /\b(?:\w*books?|novels?|paperbacks?|hardbacks?|magazines?|comics?|manga|vinyl|cds?|dvds?|box ?sets?|volumes?|official|licensed)\b/i;
const SAFETY = /\b(?:car ?seats?|booster seats?|helmets?)\b/i;
const CRASHED = /\b(?:crash(?:ed|es)?|accidents?|collisions?|bump(?:ed|s)?|knock(?:ed|s)?|hit)\b(?![- ]free)/i;

// Null if it's fine, else { kind, text }: why it can't be listed, in words for the seller.
function banned(text) {
  const t = String(text || '');
  for (const [kind, re, say] of RULES) {
    for (const m of t.matchAll(new RegExp(re.source, 'gi'))) {
      if (REAL.test(t.slice(0, m.index))) continue;
      if (kind === 'copy' && (HONEST.test(m[0]) || PRINT.test(t))) continue;
      if (kind === 'weapon' && TOY.test(t)) continue;
      return { kind, text: say };
    }
  }
  const hurt = SAFETY.test(t) && trouble(t, CRASHED);
  if (hurt) return { kind: 'crashed', text: 'A car seat or helmet that\u2019s been in a crash, even a small one, can\u2019t be sold here. The damage can be hidden and it may not protect anyone again.' };
  return null;
}

module.exports = { banned };
