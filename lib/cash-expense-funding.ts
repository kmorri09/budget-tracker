import type { DashboardData } from "./workspace-types";

type FundingTransaction = { id: string; accountId: string; categoryId: string | null; kind: string; status: string; pending: boolean; effectiveDate: string; amountCents: number };
type CardPurchaseCoverage = { transactionId: string; amountCents: number; effectiveDate: string };

export function calculateCashExpenseFunding(
  accounts: { id: string; type: string }[],
  categories: { id: string; active: boolean }[],
  allocations: { categoryId: string; amountCents: number; effectiveDate: string }[],
  transactions: FundingTransaction[],
  throughDate: string,
  cardPurchaseCoverage: CardPurchaseCoverage[] = [],
) {
  const cashAccounts = new Set(accounts.filter(account => account.type !== "credit_card").map(account => account.id));
  const cardAccounts = new Set(accounts.filter(account => account.type === "credit_card").map(account => account.id));
  const activeCategories = new Set(categories.filter(category => category.active).map(category => category.id));
  const cashSpent = new Map<string, number>();
  const funding = new Map<string, number>();
  const paidByCategory = new Map<string, number>();
  const paidByPurchase = new Map<string, number>();
  const uncategorizedIds: string[] = [];
  for (const coverage of cardPurchaseCoverage) {
    if (coverage.effectiveDate > throughDate) continue;
    paidByPurchase.set(coverage.transactionId, (paidByPurchase.get(coverage.transactionId) ?? 0) + coverage.amountCents);
  }
  for (const allocation of allocations) {
    if (allocation.effectiveDate > throughDate) continue;
    funding.set(allocation.categoryId, (funding.get(allocation.categoryId) ?? 0) + allocation.amountCents);
  }
  for (const entry of transactions) {
    if (entry.pending || !["posted", "cleared"].includes(entry.status) || entry.effectiveDate > throughDate) continue;
    if (entry.kind === "refund" && entry.categoryId && cashAccounts.has(entry.accountId)) {
      funding.set(entry.categoryId, (funding.get(entry.categoryId) ?? 0) + entry.amountCents);
    }
    if (entry.kind !== "expense") continue;
    if (cardAccounts.has(entry.accountId) && entry.categoryId) {
      const paidCents = Math.max(0, Math.min(entry.amountCents, paidByPurchase.get(entry.id) ?? 0));
      paidByCategory.set(entry.categoryId, (paidByCategory.get(entry.categoryId) ?? 0) + paidCents);
    }
    if (!cashAccounts.has(entry.accountId)) continue;
    if (!entry.categoryId || !activeCategories.has(entry.categoryId)) {
      uncategorizedIds.push(entry.id);
      continue;
    }
    cashSpent.set(entry.categoryId, (cashSpent.get(entry.categoryId) ?? 0) + entry.amountCents);
  }
  // Cash expenses have priority over unpaid purchases. Purchases already
  // covered can use up funding, but cannot add card overspending to this list.
  const shortfalls = [...cashSpent].map(([categoryId, cashSpentCents]) => {
    const fundedCents = funding.get(categoryId) ?? 0;
    const usedCents = Math.min(Math.max(0, fundedCents), paidByCategory.get(categoryId) ?? 0);
    return { categoryId, cashSpentCents, amountCents: Math.max(0, cashSpentCents - fundedCents + usedCents) };
  }).filter(item => item.amountCents > 0);
  return { shortfalls, uncategorizedIds };
}

export function dashboardCashExpenseFunding(dashboard: Pick<DashboardData, "managedAccounts" | "managedCategories" | "allocations" | "activity">, throughDate: string) {
  return calculateCashExpenseFunding(
    dashboard.managedAccounts, dashboard.managedCategories,
    dashboard.allocations.map(entry => ({ categoryId: entry.categoryId, amountCents: Math.round(entry.amount * 100), effectiveDate: entry.date })),
    dashboard.activity.map(entry => ({ ...entry, amountCents: Math.round(entry.amount * 100), effectiveDate: entry.date })),
    throughDate,
    dashboard.activity.flatMap(entry => [
      ...(entry.coverageLinks ?? []).filter(link => link.type === "payment"),
      ...(entry.cardCoverageAdjustments ?? []),
    ].map(link => ({
      transactionId: entry.id, amountCents: Math.round(link.amount * 100), effectiveDate: link.date,
    }))),
  );
}
