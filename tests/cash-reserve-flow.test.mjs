import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import * as schema from "../lib/schema.ts";
import { budgetToday } from "../lib/budget-date.ts";
import { loadPaymentWorkspace } from "../lib/payment-workspace.ts";
import { cardPaymentPreview } from "../lib/card-payment-suggestions.ts";
import { fundObligations } from "../lib/fund-obligations-command.ts";
import { paycheckWindow } from "../lib/paycheck-schedule.ts";
import { saveObligationMatch } from "../lib/obligation-match-command.ts";

const client = new PGlite(), db = drizzle(client, { schema }), today = budgetToday();
before(async () => {
  await client.exec(await readFile(new URL("../drizzle/0000_initial.sql", import.meta.url), "utf8"));
  await db.insert(schema.users).values({ id: "owner", email: "owner@example.invalid", passwordHash: "unused", displayName: "Owner" });
  await db.insert(schema.accounts).values([
    { id: "cash", userId: "owner", name: "Cash", institution: "Fixture", type: "checking", openingBalanceCents: 20000 },
    { id: "card", userId: "owner", name: "Card", institution: "Fixture", type: "credit_card" },
  ]);
  await db.insert(schema.categories).values({ id: "insurance", userId: "owner", name: "Insurance" });
  await db.insert(schema.allocations).values({ id: "fund", userId: "owner", categoryId: "insurance", amountCents: 20000, effectiveDate: today });
  await db.insert(schema.transactions).values({ id: "purchase", userId: "owner", categoryId: "insurance", accountId: "card", kind: "expense", amountCents: 10000, effectiveDate: today, description: "Card charge", createdAt: new Date("2026-01-01T00:00:00Z") });
  await db.insert(schema.cashReserveAdjustments).values({ id: "reserve", userId: "owner", categoryId: "insurance", amountCents: 10000, effectiveDate: today, createdAt: new Date("2026-01-01T00:00:01Z") });
});
after(async () => client.close());

test("reserve replays pending, posted, edited and removed cash expenses once", async () => {
  let workspace = await loadPaymentWorkspace(db, "owner", today);
  assert.equal(workspace.managedCategories[0].cashReserve, 100);
  assert.equal(cardPaymentPreview(workspace, today, "cash").fundedCents, 10000);
  await db.insert(schema.transactions).values({ id: "cash-expense", userId: "owner", categoryId: "insurance", accountId: "cash", kind: "expense", amountCents: 3000, effectiveDate: today, description: "Cash bill", pending: true, status: "pending", createdAt: new Date("2026-01-01T00:00:02Z") });
  workspace = await loadPaymentWorkspace(db, "owner", today);
  assert.equal(workspace.managedCategories[0].cashReserve, 70);
  await db.update(schema.transactions).set({ pending: false, status: "posted", amountCents: 3500 }).where(eq(schema.transactions.id, "cash-expense"));
  workspace = await loadPaymentWorkspace(db, "owner", today);
  assert.equal(workspace.managedCategories[0].cashReserve, 65);
  await db.update(schema.transactions).set({ status: "removed" }).where(eq(schema.transactions.id, "cash-expense"));
  workspace = await loadPaymentWorkspace(db, "owner", today);
  assert.equal(workspace.managedCategories[0].cashReserve, 100);
  await db.update(schema.allocations).set({ amountCents: 5000 }).where(eq(schema.allocations.id, "fund"));
  workspace = await loadPaymentWorkspace(db, "owner", today);
  assert.equal(workspace.managedCategories[0].cashReserve, 50);
  assert.equal(workspace.managedCategories[0].cashReserveShortfall, 50);
});

test("funding protects existing category money, allocates only the rest, and rejects a stale preview", async () => {
  await db.insert(schema.categories).values({ id: "utilities", userId: "owner", name: "Utilities" });
  await db.insert(schema.allocations).values({ id: "utilities-fund", userId: "owner", categoryId: "utilities", amountCents: 5000, effectiveDate: today });
  await db.insert(schema.transactions).values({ id: "income", userId: "owner", accountId: "cash", kind: "income", amountCents: 20000, effectiveDate: today, description: "Pay" });
  await db.insert(schema.obligations).values({ id: "bill", userId: "owner", accountId: "cash", categoryId: "utilities", name: "Internet", amountCents: 12000, dueDate: today, cadence: "Monthly" });
  const input = { obligations: [{ id: "bill", amountCents: 12000 }], date: today, expectedAllocationCents: 7000 };
  const response = await fundObligations(db, "owner", input);
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  assert.deepEqual(await response.json(), { ok: true, categoriesFunded: 1, amount: 70 });
  const reserveRows = (await db.select().from(schema.cashReserveAdjustments)).filter(row => row.categoryId === "utilities");
  assert.equal(reserveRows.length, 0);
  assert.equal((await loadPaymentWorkspace(db, "owner", today)).managedCategories.find(c => c.id === "utilities").cashReserve, 120);
  const repeat = await fundObligations(db, "owner", input);
  assert.equal(repeat.status, 409);
  assert.equal((await db.select().from(schema.cashReserveAdjustments)).filter(row => row.categoryId === "utilities").length, 0);
  const refreshed = await fundObligations(db, "owner", { ...input, expectedAllocationCents: 0 });
  assert.equal(refreshed.status, 200);
  assert.equal((await refreshed.json()).categoriesFunded, 0);
});

test("all active Ruoom obligations reserve category money ahead of posted purchases without duplicating a manual reserve", async () => {
  await db.insert(schema.categories).values({ id: "ruoom", userId: "owner", name: "Ruoom" });
  await db.insert(schema.allocations).values({ id: "ruoom-fund", userId: "owner", categoryId: "ruoom", amountCents: 53751, effectiveDate: today });
  await db.insert(schema.transactions).values([
    { id: "ruoom-purchase", userId: "owner", categoryId: "ruoom", accountId: "card", kind: "expense", amountCents: 17651, effectiveDate: today, description: "Posted purchase" },
    { id: "ruoom-pending", userId: "owner", categoryId: "ruoom", accountId: "card", kind: "expense", amountCents: 1500, effectiveDate: today, description: "Pending purchase", pending: true, status: "pending" },
    { id: "amex-withdrawal", userId: "owner", accountId: "cash", kind: "transfer_out", amountCents: 160000, effectiveDate: today, description: "Amex Blue" },
  ]);
  await db.insert(schema.cashReserveAdjustments).values({ id: "ruoom-reserve", userId: "owner", categoryId: "ruoom", amountCents: 34600, effectiveDate: today });
  const before = await loadPaymentWorkspace(db, "owner", today);
  await db.insert(schema.obligations).values([
    { id: "quicksilver", userId: "owner", accountId: "cash", categoryId: "ruoom", name: "Quicksilver", amountCents: 34600, dueDate: today, cadence: "Monthly" },
    { id: "spark", userId: "owner", accountId: "cash", categoryId: "ruoom", name: "Capital One Spark", amountCents: 15800, dueDate: "2099-01-01", cadence: "Monthly" },
    { id: "amex", userId: "owner", accountId: "cash", categoryId: "ruoom", name: "Amex Blue", amountCents: 160000, dueDate: today },
    { id: "ink", userId: "owner", accountId: "card", categoryId: "ruoom", name: "Chase Ink", amountCents: 12000, dueDate: today, active: false },
  ]);
  const workspace = await loadPaymentWorkspace(db, "owner", today);
  const ruoom = workspace.managedCategories.find(c => c.id === "ruoom");
  assert.notEqual(workspace.paymentReviewToken, before.paymentReviewToken);
  assert.equal(ruoom.manualCashReserve, 346);
  assert.equal(ruoom.obligationReserve, 504);
  assert.equal(ruoom.cashReserve, 504);
  assert.equal(ruoom.pendingCardReserve, 15);
  const preview = cardPaymentPreview(workspace, today, "cash");
  assert.equal(preview.fundedSuggestions.flatMap(s => s.applications).find(a => a.transactionId === "ruoom-purchase").amountCents, 1851);

  await db.update(schema.obligations).set({ active: true }).where(eq(schema.obligations.id, "ink"));
  const withInk = await loadPaymentWorkspace(db, "owner", today);
  assert.equal(withInk.managedCategories.find(c => c.id === "ruoom").cashReserveShortfall, 101.49);
  const shortfall = cardPaymentPreview(withInk, today, "cash");
  assert.equal(shortfall.obligationShortfallCents, 10149);
  assert(!shortfall.fundedSuggestions.flatMap(s => s.applications).some(a => a.transactionId === "ruoom-purchase"));

  await db.update(schema.obligations).set({ amountCents: 36000 }).where(eq(schema.obligations.id, "quicksilver"));
  await db.update(schema.obligations).set({ cadence: "Monthly" }).where(eq(schema.obligations.id, "amex"));
  const withAllFour = (await loadPaymentWorkspace(db, "owner", today)).managedCategories.find(c => c.id === "ruoom");
  assert.equal(withAllFour.obligationReserve, 2238);
  assert.equal(withAllFour.cashReserve, 522.51);
  assert.equal(withAllFour.cashReserveShortfall, 1715.49);
});

test("future income and unmatched card refunds cannot fund a cash reserve today", async () => {
  const next = new Date(`${today}T12:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
  await db.insert(schema.categories).values({ id: "other-bill", userId: "owner", name: "Other bill" });
  await db.insert(schema.obligations).values({ id: "future-bill", userId: "owner", accountId: "cash", categoryId: "other-bill", name: "Other bill", amountCents: 6000, dueDate: today });
  await db.insert(schema.transactions).values([
    { id: "future-income", userId: "owner", accountId: "cash", kind: "income", amountCents: 10000, effectiveDate: next.toISOString().slice(0, 10), description: "Future pay" },
    { id: "unmatched-credit", userId: "owner", accountId: "card", categoryId: "other-bill", kind: "refund", amountCents: 6000, effectiveDate: today, description: "Unmatched credit" },
  ]);
  const workspace = await loadPaymentWorkspace(db, "owner", today);
  assert.equal(workspace.managedCategories.find(c => c.id === "other-bill").unmatchedRefunds, 60);
  const result = await fundObligations(db, "owner", { obligations: [{ id: "future-bill", amountCents: 6000 }], date: today, expectedAllocationCents: 6000 });
  assert.equal(result.status, 409);
  assert.match((await result.json()).error, /current Ready to Allocate/);
  assert.equal((await db.select().from(schema.cashReserveAdjustments)).filter(r => r.categoryId === "other-bill").length, 0);
});

test("paycheck reserves include bills on payday and leave later bills in the obligations plan", async () => {
  const anchor = new Date(`${today}T12:00:00Z`);
  anchor.setUTCDate(anchor.getUTCDate() + 2);
  const payday = anchor.toISOString().slice(0, 10);
  anchor.setUTCDate(anchor.getUTCDate() + 1);
  const afterPayday = anchor.toISOString().slice(0, 10);
  await db.insert(schema.categories).values({ id: "payday-bills", userId: "owner", name: "Payday bills" });
  await db.insert(schema.obligations).values([
    { id: "before-payday", userId: "owner", accountId: "cash", categoryId: "payday-bills", name: "Before payday", amountCents: 5000, dueDate: today },
    { id: "on-payday", userId: "owner", accountId: "cash", categoryId: "payday-bills", name: "On payday", amountCents: 2000, dueDate: payday },
    { id: "after-payday", userId: "owner", accountId: "cash", categoryId: "payday-bills", name: "After payday", amountCents: 3000, dueDate: afterPayday },
  ]);
  const original = await loadPaymentWorkspace(db, "owner", today);
  assert.equal(original.managedCategories.find(c => c.id === "payday-bills").cashReserveShortfall, 100);
  await db.insert(schema.paycheckSchedules).values({ userId: "owner", anchorDate: payday, amountCents: 435000 });
  const scheduled = await loadPaymentWorkspace(db, "owner", today);
  assert.equal(scheduled.managedCategories.find(c => c.id === "payday-bills").cashReserveShortfall, 70);
  assert.equal(scheduled.obligationPlans.get("after-payday").nextChargeDate, afterPayday);
  assert.deepEqual(scheduled.paycheck, { anchorDate: payday, nextDate: payday, amount: 4350 });
  assert.notEqual(scheduled.paymentReviewToken, original.paymentReviewToken);
  assert.deepEqual(scheduled.accounts, original.accounts);
  assert.equal(scheduled.currentFundingAvailable, original.currentFundingAvailable);
  assert.deepEqual(paycheckWindow("2026-11-11", "2026-11-11"), { startDate: "2026-10-29", nextDate: "2026-11-11" });
  assert.equal(paycheckWindow("2026-11-11", "2026-11-12").nextDate, "2026-11-25");
  assert.equal(paycheckWindow("2026-11-11", "2026-12-31").nextDate, "2027-01-06");
});

test("a manually confirmed bank withdrawal clears the current obligation reserve even without a name match", async () => {
  await db.insert(schema.categories).values({ id: "match-fees", userId: "owner", name: "Match fees" });
  await db.insert(schema.obligations).values({ id: "match-hyatt", userId: "owner", accountId: "cash", categoryId: "match-fees", name: "Hyatt Payment", amountCents: 19000, dueDate: today, cadence: "Monthly" });
  await db.insert(schema.transactions).values([
    { id: "match-withdrawal", userId: "owner", accountId: "cash", categoryId: "insurance", kind: "expense", amountCents: 18500, effectiveDate: today, description: "CHASE CREDIT CRD" },
    { id: "match-pending", userId: "owner", accountId: "cash", kind: "expense", amountCents: 18500, effectiveDate: today, description: "CHASE CREDIT CRD", pending: true, status: "pending" },
    { id: "match-transfer", userId: "owner", accountId: "cash", kind: "transfer_out", amountCents: 18500, effectiveDate: today, description: "CHASE CREDIT CRD" },
  ]);
  await db.insert(schema.reviewItems).values({ id: "match-review", userId: "owner", transactionId: "match-withdrawal", kind: "bank_transaction", title: "Review expense", status: "resolved" });
  const before = await loadPaymentWorkspace(db, "owner", today);
  assert.equal(before.obligationPlans.get("match-hyatt").suggestion, null);
  assert.equal(before.managedCategories.find(c => c.id === "match-fees").cashReserveShortfall, 190);
  const input = { obligationId: "match-hyatt", candidateType: "transaction", candidateId: "match-withdrawal", status: "confirmed" };
  assert.equal((await saveObligationMatch(db, "owner", { ...input, candidateId: "match-pending" })).status, 400);
  assert.equal((await saveObligationMatch(db, "owner", { ...input, candidateId: "match-transfer" })).status, 400);
  assert.equal((await saveObligationMatch(db, "owner", input)).status, 400);
  await db.update(schema.reviewItems).set({ status: "open" }).where(eq(schema.reviewItems.id, "match-review"));
  assert.equal((await saveObligationMatch(db, "owner", input)).status, 200);
  await db.update(schema.reviewItems).set({ status: "resolved" }).where(eq(schema.reviewItems.id, "match-review"));
  assert.equal((await saveObligationMatch(db, "owner", input)).status, 200);
  assert.equal((await saveObligationMatch(db, "owner", { ...input, obligationId: "bill" })).status, 409);
  const after = await loadPaymentWorkspace(db, "owner", today);
  assert.equal(after.obligationPlans.get("match-hyatt").lastCharge.id, "match-withdrawal");
  assert.equal(after.managedCategories.find(c => c.id === "match-fees").cashReserveShortfall, 0);
  assert.notEqual(after.paymentReviewToken, before.paymentReviewToken);
  assert.deepEqual(after.accounts, before.accounts);
  assert.equal((await db.select().from(schema.auditEvents)).filter(row => row.entityType === "obligation_match").length, 1);
});
