'use strict';
// Taps something the way a person has to: if it waits behind "Other options", "More" or a one-line fold, open that first.
module.exports = async function tap(target) {
  const t = target.first(); await t.waitFor({ state: 'attached' });
  for (const box of await t.locator('xpath=ancestor::details').all()) {
    const line = box.locator('> summary');
    // A summary is inside its own details, so don't open the one that's about to be tapped.
    if (await box.evaluate(d => d.open) || await t.evaluate((x, s) => s.contains(x), await line.elementHandle())) continue;
    await line.click();
  }
  await t.click();
};
