// Local regression for zero amounts and disabled button explanations. All API calls use fixtures.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const base = process.env.UI_TEST_URL || 'http://localhost:3111';
assert(['localhost', '127.0.0.1'].includes(new URL(base).hostname));
const now = new Date();
const date = [now.getFullYear(), String(now.getMonth()+1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
const categories = [
  { id: 'room', name: 'Ruoom', available: -150 },
  { id: 'insurance', name: 'Insurance', available: 0 },
  { id: 'fees', name: 'Card Fees', available: 30 },
].map(category => ({ ...category, active: true, icon: '', target: 0, allocated: 0, spent: 0 }));
const obligations = [
  { id: 'skip', name: 'Capital One Business Steph', categoryId: 'room', expectedAmount: 0 },
  { id: 'skip-2', name: 'Phone backup', categoryId: 'room', expectedAmount: 0 },
  { id: 'skip-3', name: 'Cloud storage', categoryId: 'room', expectedAmount: 0 },
  { id: 'fund', name: 'Prudential Whole', categoryId: 'insurance', expectedAmount: 105 },
  { id: 'covered', name: 'Citi Balance Steph', categoryId: 'fees', expectedAmount: 25 },
  { id: 'skip-4', name: 'Streaming', categoryId: 'room', expectedAmount: 0 },
  { id: 'skip-5', name: 'Gym', categoryId: 'room', expectedAmount: 0 },
].map(item => ({ ...item, amount: item.expectedAmount, amountSource: 'planned', category: categories.find(c => c.id === item.categoryId).name, account: 'Checking', accountId: 'checking', dueDate: date, nextChargeDate: date, cadence: 'Monthly', active: true, covered: false, coveredBy: null, lastCharge: null, previousCharge: null, suggestion: null, dismissedMatches: [] }));
obligations.find(item => item.id === 'fund').lastCharge = { id: 'last', type: 'transaction', date, amount: 105, description: 'Policy', confidence: 'confirmed', categoryId: 'fees', category: 'Card Fees' };
const fixture = {
  ledgerBalance: 500, providerBalance: null, remainingToBudget: 500, allocationPercent: 0, paymentReviewToken: 'fixture-token',
  availableBreakdown: { income: 500, adjustments: 0, allocations: 0, available: 500 },
  availableAdjustments: [], accounts: [{ id: 'checking', name: 'Checking', institution: 'Fixture', type: 'checking', active: true, ledgerBalance: 500 }], managedAccounts: [{ id: 'checking', name: 'Checking', institution: 'Fixture', type: 'checking', active: true, ledgerBalance: 500 }], categories, managedCategories: categories,
  activity: [], allocations: [], payments: [], reviews: [], categorizationRules: [], obligations,
  trailing30: { income: 500, spending: 0, startDate: date, endDate: date },
};

(async () => {
  fs.mkdirSync('.next/ui-smoke', { recursive: true });
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  try {
    for (const width of [1280, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      const errors = [];
      let saved, reserveSaved, paycheck, matchSaved;
      const activity = [];
      const reviews = [];
      page.on('pageerror', error => { errors.push(error.message); console.error(error.stack); });
      await page.route('**/api/**', route => {
        const pathname = new URL(route.request().url()).pathname;
        if (pathname === '/api/auth/session') return route.fulfill({ json: { user: { displayName: 'Fixture owner' } } });
        if (pathname === '/api/dashboard') return route.fulfill({ json: { ...fixture, paycheck, activity, reviews } });
        if (pathname === '/api/budget/paycheck') {
          const { anchorDate, amountCents } = route.request().postDataJSON();
          paycheck = { anchorDate, nextDate: anchorDate, amount: amountCents / 100 };
          return route.fulfill({ json: { ok: true } });
        }
        if (pathname === '/api/connections') return route.fulfill({ json: { configured: false, connections: [] } });
        if (pathname === '/api/cash-reserves') { reserveSaved = route.request().postDataJSON(); return route.fulfill({ json: { ok: true } }); }
        if (pathname === '/api/obligations/matches') { matchSaved = route.request().postDataJSON(); return route.fulfill({ json: { ok: true } }); }
        assert.equal(pathname, '/api/obligations/fund');
        saved = route.request().postDataJSON();
        return route.fulfill({ json: { ok: true, categoriesFunded: 1, amount: 105 } });
      });
      await page.goto(base + '/#allocations');
      await page.getByRole('button', { name: 'Fund upcoming obligations', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Fund upcoming obligations', exact: true });
      const submit = dialog.locator('.form-footer .primary-button');
      const prudential = dialog.getByRole('spinbutton', { name: 'Amount for Prudential Whole', exact: true });
      const citi = dialog.getByRole('spinbutton', { name: 'Amount for Citi Balance Steph', exact: true });
      await dialog.getByText('Prudential Whole is planned in Insurance, but its last matched expense was categorized as Card Fees. Check the category when the next expense arrives.', { exact: true }).waitFor();
      assert(await submit.isEnabled(), 'A selected zero amount does not block positive obligations');
      assert(await dialog.evaluate(element => element.scrollWidth === element.clientWidth), 'Dialog has no horizontal scrollbar');
      assert.equal(await dialog.locator('.obligation-list').evaluate(list => list.scrollHeight > list.clientHeight), false, 'Obligations do not have a nested scroll area');
      await dialog.getByText('Total allocation $105.00', { exact: true }).waitFor();
      for (const value of ['', '-5', '21474836.48', '1.001']) {
        await prudential.fill(value);
        assert(await submit.isDisabled());
        const reason = dialog.locator('#' + (await submit.getAttribute('aria-describedby')).replaceAll(':', '\\:'));
        assert((await reason.textContent()).includes('Prudential Whole'), 'Reason identifies the invalid obligation');
        assert.equal(await prudential.getAttribute('aria-invalid'), 'true');
      }
      await page.screenshot({ path: `.next/ui-smoke/obligation-disabled-${width}.png`, fullPage: true });
      await prudential.fill('0');
      assert(await submit.isEnabled());
      await dialog.getByRole('button', { name: 'Protect existing money', exact: true }).waitFor();
      await citi.fill('0');
      await dialog.getByText('All selected amounts are $0, so there is nothing to allocate. Enter a positive amount or select another obligation.', { exact: true }).waitFor();
      await prudential.fill('105'); await citi.fill('25');
      await dialog.getByLabel('Allocation date', { exact: true }).fill('');
      assert(await submit.isDisabled());
      await dialog.getByText('Choose today as the allocation date for cash reserves.', { exact: true }).waitFor();
      await dialog.getByLabel('Allocation date', { exact: true }).fill(date);
      await dialog.getByRole('button', { name: 'Clear this window', exact: true }).click();
      assert(await submit.isDisabled());
      await dialog.getByText('Select at least one obligation to allocate money.', { exact: true }).waitFor();
      await dialog.getByRole('button', { name: 'Select all 7', exact: true }).click();
      assert(await submit.isEnabled());
      await submit.click();
      await dialog.waitFor({ state: 'detached' });
      assert.deepEqual(saved, { date, expectedAllocationCents: 10500, obligations: [{ id: 'skip', amountCents: 0 }, { id: 'skip-2', amountCents: 0 }, { id: 'skip-3', amountCents: 0 }, { id: 'fund', amountCents: 10500 }, { id: 'covered', amountCents: 2500 }, { id: 'skip-4', amountCents: 0 }, { id: 'skip-5', amountCents: 0 }] });
      await page.goto(base + '/#categories');
      const feesRow = page.getByRole('row').filter({ hasText: 'Card Fees' });
      await feesRow.getByRole('button', { name: /Cash reserve/ }).click();
      const reserveDialog = page.getByRole('dialog', { name: 'Adjust cash reserve' });
      await reserveDialog.getByRole('spinbutton').fill('25');
      await reserveDialog.getByRole('button', { name: 'Save reserve' }).click();
      await reserveDialog.waitFor({ state: 'detached' });
      assert.deepEqual(reserveSaved, { categoryId: 'fees', targetCents: 2500, reviewToken: 'fixture-token' });
      await page.goto(base + '/#obligations');
      await page.getByText('Set up paycheck planning', { exact: true }).click();
      await page.getByLabel('Next scheduled payday', { exact: true }).fill(date);
      await page.getByLabel('Expected amount every two weeks', { exact: true }).fill('4350');
      await page.getByRole('button', { name: 'Save paycheck schedule', exact: true }).click();
      await page.getByText(`Next paycheck ${date} · about $4,350.00`, { exact: true }).waitFor();
      assert.deepEqual(paycheck, { anchorDate: date, nextDate: date, amount: 4350 });
      const withdrawal = { id: 'withdrawal', description: 'CHASE CREDIT CRD', amount: 185, date, kind: 'expense', status: 'posted', pending: false, accountId: 'checking', account: 'Checking', category: 'Insurance', categoryId: 'insurance', remainingToPay: 0, paymentStatus: 'Not applicable', source: 'plaid' };
      const reviewed = { ...withdrawal, id: 'reviewed', description: 'CHASE IN REVIEW', category: 'Ruoom', categoryId: 'room' };
      reviews.push({ id: 'review', kind: 'bank_transaction', title: 'Review expense', transaction: reviewed, suggestion: null });
      activity.push(withdrawal, reviewed,
        { ...withdrawal, id: 'uncategorized', description: 'CHASE UNCATEGORIZED', category: null, categoryId: null },
        { ...reviewed, id: 'other', description: 'CHASE OTHER CATEGORY' },
        { ...withdrawal, id: 'pending', description: 'CHASE PENDING', status: 'pending', pending: true },
        { ...withdrawal, id: 'transfer', description: 'CHASE TRANSFER', kind: 'transfer_out' });
      await page.reload();
      await page.getByRole('row').filter({ hasText: 'Prudential Whole' }).getByRole('button', { name: /^Match a charge/ }).click();
      const match = page.getByRole('dialog', { name: 'Match a charge', exact: true });
      await match.getByRole('combobox', { name: 'Matching charge' }).fill('CHASE');
      assert.equal(await match.getByRole('option').count(), 3);
      assert.equal(await match.getByRole('option', { name: /OTHER CATEGORY|PENDING|TRANSFER/ }).count(), 0);
      await match.getByRole('option', { name: /\$185\.00.*CHASE CREDIT CRD/ }).click();
      await match.getByRole('button', { name: 'Confirm match', exact: true }).click();
      await match.waitFor({ state: 'detached' });
      assert.deepEqual(matchSaved, { obligationId: 'fund', candidateType: 'transaction', candidateId: 'withdrawal', status: 'confirmed' });
      assert.deepEqual(errors, []);
      await page.close();
      console.log(`Obligation funding zero override and disabled explanations passed at ${width}px`);
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
