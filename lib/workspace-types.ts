import type { CategorySuggestion } from "./category-suggestions";

export type Account = { id: string; name: string; institution: string; type: string; syncEnabled: boolean; isDefaultCash: boolean; active: boolean; openingBalance: number; providerBalance: number | null; providerAvailableBalance?: number | null; providerAvailableBalanceAt?: string | null; providerBalanceAt: string | null; ledgerBalance: number };
export type Category = { id: string; name: string; icon: string; available: number; target: number; allocated: number; spent: number; active: boolean; unmatchedRefunds?: number; cardFundingAllocated?: number; cardFundingAvailable?: number; cashReserve?: number; cashReserveShortfall?: number; manualCashReserve?: number; obligationReserve?: number; pendingCardReserve?: number };
export type Entry = { id: string; description: string; amount: number; kind: string; source: string; status: string; pending: boolean; date: string; category: string | null; categoryId: string | null; account: string; accountId: string; paymentStatus: string; remainingToPay: number; refunded?: number; cardCreditApplied?: number; cardCoverageAdjustments?: { date: string; amount: number }[]; coverageLinks?: { id: string; description: string; date: string; amount: number; type: string }[] };
export type RefundReview = { id: string; description: string; date: string; amount: number; account: string; remaining: number; links: { transactionId: string; description: string; date: string; amount: number; confidence: string }[]; candidates: { transactionId: string; description: string; date: string; remaining: number }[] };
export type CardPayment = { id: string; description: string; amount: number; date: string; fromAccount: string; fromAccountId: string; toAccount: string; toAccountId: string; applied: number; remaining: number; status: string; covered: string; applications: { transactionId: string; amount: number }[]; providerLinked: boolean; editable: boolean };
export type Allocation = { id: string; date: string; amount: number; note: string; category: string; categoryId: string };
export type BudgetAdjustment = { id: string; date: string; amount: number; note: string };
export type Obligation = { id: string; name: string; dueDate: string; nextChargeDate: string; amount: number; expectedAmount: number; amountSource: "planned" | "observed"; category: string; categoryId: string; account: string; accountId: string; cadence: string | null; active: boolean; covered: boolean; coveredBy: string | null; lastCharge: { id: string; type: "transaction" | "payment"; date: string; amount: number; description: string; confidence: "automatic" | "confirmed"; categoryId?: string | null; category?: string | null } | null; previousCharge: { date: string; amount: number } | null; suggestion: { id: string; type: "transaction" | "payment"; date: string; amount: number; description: string; account: string; source: string } | null; dismissedMatches: { id: string; type: "transaction" | "payment"; date: string; amount: number; description: string }[] };
export type CategorizationRule = { id: string; matchText: string; categoryId: string; category: string };
export type ReviewHistoryItem = { id: string; title: string; details: string | null; kind: string; status: string; createdAt: string; resolvedAt: string | null; resolution: string; canReopen: boolean; canUndoIgnore: boolean; reviewedTransaction: { description: string; amount: number; kind: string; date: string; account: string; category: string | null; status: string } | null; transaction: { id: string; description: string; amount: number; kind: string; date: string; account: string; category: string | null; status: string; source: string } | null };
export type DashboardData = {
  paymentReviewToken?: string; refundReviews?: RefundReview[];
  paycheck?: { anchorDate: string; nextDate: string; amount: number } | null;
  ledgerBalance: number; providerBalance: number | null; remainingToBudget: number; currentFundingAvailable?: number;
  availableBreakdown: { income: number; adjustments: number; allocations: number; available: number };
  availableAdjustments: BudgetAdjustment[];
  allocationPercent: number; accounts: Account[]; managedAccounts: Account[]; categories: Category[]; managedCategories: Category[];
  activity: Entry[]; allocations: Allocation[]; payments: CardPayment[];
  trailing30: { income: number; spending: number; startDate: string; endDate: string };
  reviews: { id: string; kind: string; title: string; details: string | null; transaction: Entry | null; removedTransaction?: Entry | null; suggestion: CategorySuggestion | null }[];
  categorizationRules: CategorizationRule[];
  obligations: Obligation[];
};
export type ActionType = "transaction" | "income" | "allocation" | "transfer" | "payment" | "category" | "account";
export const money = (value: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
export function today() {
  const date = new Date();
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}
export function signedAmount(entry: Pick<Entry, "kind" | "amount">) {
  return ["income", "refund", "transfer_in", "adjustment"].includes(entry.kind) ? entry.amount : -entry.amount;
}
export const kindLabel = (kind: string) => ({ expense: "Expense", income: "Income", refund: "Refund", card_payment: "Card payment", transfer_in: "Transfer in", transfer_out: "Transfer out", adjustment: "Reconciliation", manual: "Manual", notion_import: "Notion import", plaid: "Plaid", reconciliation: "Reconciliation", posted: "Posted", pending: "Pending", credit_card: "Credit card", checking: "Checking", savings: "Savings" }[kind] ?? kind.replaceAll("_", " "));
