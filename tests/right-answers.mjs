// For tests that play a game to the end: picks the right choice for the open clue. A player who only
// guesses can run out of money, and like on TV that player then sits the Final out.
const letters = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const choiceText = (s) => letters((s || '').replace(/\s*\([^)]*\)/g, ''));

export function rightAnswers() {
  let entries = [];
  const answerTo = (shown) => {
    const t = letters(shown);
    if (!t) return null;
    const hit =
      entries.find((e) => letters(e.clue) === t) ||
      entries.find((e) => e.hints?.length && t.startsWith(letters(e.hints[0]))) ||
      entries.find((e) => letters(e.clue).includes(t) || t.includes(letters(e.clue)));
    return hit ? hit.answer : null;
  };
  return {
    /** Takes the question bank as the page loads it. */
    learn: (bank) => void (entries = bank.categories.flatMap((c) => c.entries)),
    /** Clicks the right choice for the open clue, or the first one when the answer isn't known. False when there are no choices to click. */
    async pick(page) {
      const buttons = page.locator('button[aria-label^="Answer "]:not([disabled])');
      const labels = await buttons.evaluateAll((all) => all.map((b) => b.getAttribute('aria-label') || ''));
      if (!labels.length) return false;
      const clue = await page.locator('.anim-clue-in p').first().innerText({timeout: 1000}).catch(() => '');
      const right = answerTo(clue.replace(/^Hint \d+ of \d+/i, ''));
      const at = right === null ? -1 : labels.findIndex((l) => choiceText(l.replace(/^Answer [A-H]: /, '')) === choiceText(right));
      await buttons.nth(Math.max(0, at)).click({timeout: 2000}).catch(() => {});
      return true;
    },
  };
}
