import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Database } from "./db";
import { calculateCategoryBalance } from "./category-balance";
import { calculateCashExpenseFunding } from "./cash-expense-funding";
import { accounts, allocations, auditEvents, cardCoverageAdjustments, cardPaymentApplications, cardPayments, categories, transactions } from "./schema";

export class CoverOverspendingError extends Error {
  constructor(message: string, readonly status = 404) { super(message); this.name = "CoverOverspendingError"; }
}

export async function coverCategoryOverspending(db: Database, userId: string, categoryIds: string[], date: string, mode: "all" | "cash" = "all") {
  return db.transaction(async tx => {
    // Serialize covering requests for the same categories before reading balances.
    const selected = await tx.select().from(categories).where(and(
      eq(categories.userId, userId), eq(categories.active, true), inArray(categories.id, categoryIds),
    )).orderBy(asc(categories.id)).for("update");
    if (selected.length !== categoryIds.length) throw new CoverOverspendingError("One or more selected categories are inactive or were not found. Refresh and try again.");
    const [allocationRows, transactionRows] = await Promise.all([
      tx.select().from(allocations).where(and(eq(allocations.userId, userId), inArray(allocations.categoryId, categoryIds))),
      tx.select().from(transactions).where(and(eq(transactions.userId, userId), inArray(transactions.categoryId, categoryIds))),
    ]);
    const cashShortfalls = new Map<string, number>();
    if (mode === "cash") {
      const [accountRows, paidCardPurchases, coverageAdjustments] = await Promise.all([
        tx.select().from(accounts).where(eq(accounts.userId, userId)),
        tx.select({ transactionId: cardPaymentApplications.transactionId, amountCents: cardPaymentApplications.amountCents, effectiveDate: cardPayments.effectiveDate })
          .from(cardPaymentApplications)
          .innerJoin(cardPayments, eq(cardPaymentApplications.paymentId, cardPayments.id))
          .innerJoin(transactions, eq(cardPaymentApplications.transactionId, transactions.id))
          .where(and(eq(cardPaymentApplications.userId, userId), inArray(transactions.categoryId, categoryIds))),
        tx.select({ transactionId: cardCoverageAdjustments.transactionId, amountCents: cardCoverageAdjustments.amountCents, effectiveDate: cardCoverageAdjustments.effectiveDate })
          .from(cardCoverageAdjustments)
          .innerJoin(transactions, eq(cardCoverageAdjustments.transactionId, transactions.id))
          .where(and(eq(cardCoverageAdjustments.userId, userId), inArray(transactions.categoryId, categoryIds))),
      ]);
      for (const item of calculateCashExpenseFunding(accountRows, selected, allocationRows, transactionRows, date, [...paidCardPurchases, ...coverageAdjustments]).shortfalls) {
        cashShortfalls.set(item.categoryId, item.amountCents);
      }
    }
    let categoriesFunded = 0, totalCents = 0;
    for (const category of selected) {
      const availableCents = calculateCategoryBalance(category.id, allocationRows, transactionRows).availableCents;
      const amountCents = mode === "cash" ? cashShortfalls.get(category.id) ?? 0 : Math.max(0, -availableCents);
      if (amountCents <= 0) continue;
      const allocationId = randomUUID();
      await tx.insert(allocations).values({ id: allocationId, userId, categoryId: category.id, amountCents, effectiveDate: date, note: mode === "cash" ? "Cover cash expenses" : "Cover overspending" });
      await tx.insert(auditEvents).values({
        id: randomUUID(), userId, action: mode === "cash" ? "cover_cash_expenses" : "cover_overspending", entityType: "category", entityId: category.id,
        beforeJson: JSON.stringify({ availableCents }),
        afterJson: JSON.stringify({ availableCents: availableCents + amountCents, amountCents, allocationId, date }),
      });
      categoriesFunded += 1;
      totalCents += amountCents;
    }
    return { categoriesFunded, amount: totalCents / 100 };
  });
}
