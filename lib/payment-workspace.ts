import { calculateAvailableToAssignCents } from "./budget-balance";
import { budgetToday } from "./budget-date";
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Database } from "./db";
import { accounts, allocations, categories, transactions, cardPayments, cardPaymentApplications, cardCoverageAdjustments, cardRefundMatches, providerAccounts, budgetAdjustments, cashReserveAdjustments, obligations, obligationMatchDecisions, paycheckSchedules, reviewItems } from "./schema";
import { calculateCashReserves } from "./cash-reserve";
import { calculateCategoryBalance } from "./category-balance";
import { calculateAccountLedgerCents } from "./account-ledger";
import { calculateCardPurchaseCoverage } from "./card-refunds";
import { isDiningBenefitCredit } from "./dining-credits";
import { planObligations, type ObligationCoverage } from "./obligation-status";
import { paycheckWindow } from "./paycheck-schedule";

export function paymentReviewToken(data: unknown[]) {
  return createHash("sha256").update(JSON.stringify(data.map(value => Array.isArray(value) ? [...value].sort((a, b) => String(a.id ?? JSON.stringify(a)).localeCompare(String(b.id ?? JSON.stringify(b)))) : value))).digest("hex");
}

// Also accepts a Drizzle transaction so validation and payment writes share one
// serializable snapshot. Use exactly the dashboard's coverage and cash math.
export async function loadPaymentWorkspace(db: Pick<Database, "select">, userId: string, throughDate: string, excludePaymentId?: string) {
  const [accountRows, categoryRows, transactionRows, allocationRows, allPayments, allApplications, coverageRows, refundDecisions, providerRows, adjustmentRows, reserveRows, obligationRows, matchDecisionRows, [paycheckSchedule], reviewRows] = await Promise.all([
    db.select().from(accounts).where(eq(accounts.userId, userId)), db.select().from(categories).where(eq(categories.userId, userId)),
    db.select().from(transactions).where(eq(transactions.userId, userId)), db.select().from(allocations).where(eq(allocations.userId, userId)),
    db.select().from(cardPayments).where(eq(cardPayments.userId, userId)), db.select().from(cardPaymentApplications).where(eq(cardPaymentApplications.userId, userId)),
    db.select().from(cardCoverageAdjustments).where(eq(cardCoverageAdjustments.userId, userId)), db.select().from(cardRefundMatches).where(eq(cardRefundMatches.userId, userId)),
    db.select().from(providerAccounts).where(eq(providerAccounts.userId, userId)), db.select().from(budgetAdjustments).where(eq(budgetAdjustments.userId, userId)),
    db.select().from(cashReserveAdjustments).where(eq(cashReserveAdjustments.userId, userId)),
    db.select().from(obligations).where(eq(obligations.userId, userId)),
    db.select().from(obligationMatchDecisions).where(eq(obligationMatchDecisions.userId, userId)),
    db.select().from(paycheckSchedules).where(eq(paycheckSchedules.userId, userId)),
    db.select().from(reviewItems).where(and(eq(reviewItems.userId, userId), eq(reviewItems.status, "open"))),
  ]);
  const paymentRows = allPayments.filter(p => p.id !== excludePaymentId && p.effectiveDate <= throughDate);
  const applicationRows = allApplications.filter(a => paymentRows.some(p => p.id === a.paymentId));
  const cardIds = new Set(accountRows.filter(a => a.type === "credit_card").map(a => a.id));
  const cardCoverage = calculateCardPurchaseCoverage(transactionRows, cardIds, refundDecisions, [...applicationRows, ...coverageRows.filter(c => c.effectiveDate <= throughDate)], throughDate);
  const cashThroughDate = budgetToday();
  const payWindow = paycheckSchedule ? paycheckWindow(paycheckSchedule.anchorDate, cashThroughDate) : null;
  const paycheck = paycheckSchedule && payWindow ? { anchorDate: paycheckSchedule.anchorDate, nextDate: payWindow.nextDate, amount: paycheckSchedule.amountCents / 100 } : null;
  const viewAccounts = accountRows.map(account => {
    const provider = providerRows.find(p => p.localAccountId === account.id);
    return { ...account, openingBalance: account.openingBalanceCents / 100, providerBalance: account.providerBalanceCents === null ? null : account.providerBalanceCents / 100, providerAvailableBalance: provider?.availableBalanceCents == null ? null : provider.availableBalanceCents / 100, providerAvailableBalanceAt: provider?.balanceAt?.toISOString() ?? null, providerBalanceAt: account.providerBalanceAt?.toISOString() ?? null, ledgerBalance: calculateAccountLedgerCents(account.id, account.openingBalanceCents, transactionRows.filter(t => t.accountId === account.id && t.effectiveDate <= cashThroughDate), allPayments.filter(p => p.id !== excludePaymentId && p.effectiveDate <= cashThroughDate)) / 100 };
  });
  const fundingThroughDate = throughDate < cashThroughDate ? throughDate : cashThroughDate;
  const underReview = new Set(reviewRows.map(row => row.transactionId));
  const obligationCandidates: ObligationCoverage[] = [
    ...transactionRows.filter(t => t.status === "posted" && !t.pending && ["expense", "transfer_out", "card_payment"].includes(t.kind)).map(t => ({ id: t.id, type: "transaction" as const, amountCents: t.amountCents, description: t.description, effectiveDate: t.effectiveDate, accountId: t.accountId, kind: t.kind, categoryId: t.categoryId, needsReview: underReview.has(t.id) })),
    ...paymentRows.map(p => ({ id: p.id, type: "payment" as const, amountCents: p.amountCents, description: `${p.description} ${accountRows.find(a => a.id === p.toAccountId)?.name ?? ""}`.trim(), effectiveDate: p.effectiveDate, fromAccountId: p.fromAccountId, toAccountId: p.toAccountId })),
  ];
  // Keep an unmatched bill from this pay period in the reserve after its expected date passes.
  const forecastFrom = payWindow && payWindow.startDate < fundingThroughDate ? payWindow.startDate : fundingThroughDate;
  const obligationPlans = planObligations(obligationRows, obligationCandidates, matchDecisionRows, fundingThroughDate, forecastFrom);
  const obligationReserves = new Map<string, number>();
  for (const obligation of obligationRows) {
    const plan = obligationPlans.get(obligation.id)!;
    if (!obligation.active || plan.covered || (paycheck && plan.nextChargeDate > paycheck.nextDate)) continue;
    const amount = Math.max(obligation.amountCents, plan.expectedAmountCents);
    obligationReserves.set(obligation.categoryId, (obligationReserves.get(obligation.categoryId) ?? 0) + amount);
  }
  const cashReserves = calculateCashReserves(reserveRows, transactionRows, new Set(accountRows.filter(a => a.type !== "credit_card").map(a => a.id)), fundingThroughDate);
  const effectiveAllocations = allocationRows.filter(a => a.effectiveDate <= fundingThroughDate);
  // Pending card activity has not moved cash. Keep its category money reserved
  // until posting instead of freeing it for another payment. Pending refunds
  // cannot fund payments either. Cash withdrawals still count immediately.
  const effectiveTransactions = transactionRows.filter(t => t.effectiveDate <= fundingThroughDate
    && !(t.kind === "refund" && (t.pending || t.status === "pending"))
    && !(cardIds.has(t.accountId) && (t.pending || t.status === "pending")));
  const managedCategories = categoryRows.map(c => {
    const balance = calculateCategoryBalance(c.id, effectiveAllocations, effectiveTransactions);
    const unpaidCents = effectiveTransactions.filter(t => t.categoryId === c.id && t.kind === "expense" && cardIds.has(t.accountId) && !["removed", "void"].includes(t.status)).reduce((sum, t) => sum + (cardCoverage.coverage.get(t.id)?.remainingCents ?? 0), 0);
    const manualReserveCents = cashReserves.get(c.id) ?? 0;
    const obligationReserveCents = obligationReserves.get(c.id) ?? 0;
    const requestedReserveCents = Math.max(manualReserveCents, obligationReserveCents);
    const unmatchedRefundCents = cardCoverage.refunds.refunds.filter(r => r.categoryId === c.id && !isDiningBenefitCredit(r)).reduce((sum, r) => sum + r.remainingCents, 0);
    const fundingCents = Math.min(Math.max(0, balance.allocatedCents), Math.max(0, balance.availableCents + unpaidCents - unmatchedRefundCents));
    const pendingCents = transactionRows.filter(t => t.categoryId === c.id && t.kind === "expense" && cardIds.has(t.accountId) && t.effectiveDate <= fundingThroughDate && !["removed", "void"].includes(t.status) && (t.pending || t.status === "pending")).reduce((sum, t) => sum + t.amountCents, 0);
    // Keep cash already held for pending purchases when the automatic reserve draws on posted card funding.
    const pendingReserveCents = obligationReserveCents > 0 ? Math.min(pendingCents, Math.max(0, balance.availableCents - manualReserveCents), fundingCents) : 0;
    const cashReserveCents = Math.min(requestedReserveCents, fundingCents - pendingReserveCents);
    const pendingCardReserve = obligationReserveCents > 0 ? pendingReserveCents / 100 : undefined;
    return { ...c, cashReserve: cashReserveCents / 100, cashReserveShortfall: (requestedReserveCents - cashReserveCents) / 100, manualCashReserve: manualReserveCents / 100, obligationReserve: obligationReserveCents / 100, pendingCardReserve, unmatchedRefunds: unmatchedRefundCents / 100, icon: c.icon ?? "", target: c.targetCents / 100, available: balance.availableCents / 100, allocated: balance.allocatedCents / 100, spent: (balance.spendingCents - balance.refundCents) / 100 };
  });
  const activity = transactionRows.filter(t => !["removed", "void"].includes(t.status)).map(t => ({ ...t, date: t.effectiveDate, amount: t.amountCents / 100, account: accountRows.find(a => a.id === t.accountId)?.name ?? "", category: categoryRows.find(c => c.id === t.categoryId)?.name ?? null, remainingToPay: (cardCoverage.coverage.get(t.id)?.remainingCents ?? t.amountCents) / 100, paymentStatus: cardCoverage.coverage.get(t.id)?.status ?? "Not applicable" }));
  const payments = paymentRows.map(p => ({ ...p, date: p.effectiveDate, amount: p.amountCents / 100, fromAccount: accountRows.find(a => a.id === p.fromAccountId)?.name ?? "", toAccount: accountRows.find(a => a.id === p.toAccountId)?.name ?? "", applied: applicationRows.filter(a => a.paymentId === p.id).reduce((sum, a) => sum + a.amountCents, 0) / 100, remaining: (p.amountCents - applicationRows.filter(a => a.paymentId === p.id).reduce((sum, a) => sum + a.amountCents, 0)) / 100, status: "Recorded", covered: "", applications: applicationRows.filter(a => a.paymentId === p.id).map(a => ({ transactionId: a.transactionId, amount: a.amountCents / 100 })), providerLinked: Boolean(p.providerTransactionId || p.destinationProviderTransactionId), editable: true }));
  const token = paymentReviewToken([throughDate, accountRows.map(a => ({ id: a.id, name: a.name, active: a.active, type: a.type, openingBalanceCents: a.openingBalanceCents, providerBalanceCents: a.providerBalanceCents })), providerRows.map(p => ({ id: p.id, available: p.availableBalanceCents })), transactionRows.map(t => ({ id: t.id, amount: t.amountCents, kind: t.kind, status: t.status, pending: t.pending, category: t.categoryId, account: t.accountId, date: t.effectiveDate, description: t.description })), allocationRows.map(a => ({ id: a.id, amount: a.amountCents, category: a.categoryId, date: a.effectiveDate })), allPayments, allApplications, coverageRows, refundDecisions, adjustmentRows, reserveRows, obligationRows, matchDecisionRows, paycheck]);
  return { remainingToBudget: calculateAvailableToAssignCents(transactionRows, allocationRows, adjustmentRows).availableCents / 100, currentFundingAvailable: calculateAvailableToAssignCents(transactionRows.filter(t => t.effectiveDate <= fundingThroughDate), effectiveAllocations, adjustmentRows.filter(a => a.effectiveDate <= fundingThroughDate)).availableCents / 100, accounts: viewAccounts, managedCategories, activity, payments, cardCoverage, obligationRows, matchDecisionRows, obligationCandidates, obligationPlans, reviewRows, paycheck, paymentReviewToken: token };
}
