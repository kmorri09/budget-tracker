"use client";

import { useCallback, useEffect, useState, type MouseEvent } from "react";
import DataTable from "./components/data-table";
import EntryForm, { actionLabels } from "./components/entry-form";
import CategoryEditDialog from "./components/category-edit-dialog";
import CategoryReconcileDialog from "./components/category-reconcile-dialog";
import CoverOverspendingDialog from "./components/cover-overspending-dialog";
import CardCoverageReconcileDialog from "./components/card-coverage-reconcile-dialog";
import TransactionEditDialog from "./components/transaction-edit-dialog";
import CardPaymentEditDialog from "./components/card-payment-edit-dialog";
import BudgetReconcileDialog from "./components/budget-reconcile-dialog";
import FundObligationsDialog from "./components/fund-obligations-dialog";
import PaycheckSchedule from "./components/paycheck-schedule";
import CashReserveDialog from "./components/cash-reserve-dialog";
import SuggestCardPaymentDialog from "./components/suggest-card-payment-dialog";
import ObligationEditDialog from "./components/obligation-edit-dialog";
import ObligationMatchDialog from "./components/obligation-match-dialog";
import AllocationEditDialog from "./components/allocation-edit-dialog";
import BudgetAdjustmentEditDialog from "./components/budget-adjustment-edit-dialog";
import AccountReconciliationDialog from "./components/account-reconciliation-dialog";
import BankConnections from "./components/bank-connections";
import ReviewHistory from "./components/review-history";
import CashBreakdown from "./components/cash-breakdown";
import { dashboardCashBreakdown } from "../lib/cash-breakdown";
import Typeahead from "./components/typeahead";
import CategorizationRules from "./components/categorization-rules";
import { useConfirmDialog } from "./components/confirm-dialog";
import { type ActionType, type DashboardData, kindLabel, money, signedAmount, today } from "../lib/workspace-types";
import { categoriesAllocatedInLastDays } from "../lib/recent-allocations";
import { dashboardCashExpenseFunding } from "../lib/cash-expense-funding";
import { suggestCardPayments, type CardPaymentSuggestion } from "../lib/card-payment-suggestions";
import { importedReviewDetails, importedReviewTitle, ledgerEntryNoun, supportsBudgetCategory } from "../lib/ledger-entry-types";
import { refundMatchingReviews, obligationMatchingReviews, openReviewCount } from "../lib/review-inbox";
import "./workspace.css";

const navigation = [
  { key: "home", label: "Home", icon: "⌂" },
  { key: "transactions", label: "Transactions", icon: "⇅" },
  { key: "payments", label: "Card payments", icon: "" },
  { key: "categories", label: "Categories", icon: "▦" },
  { key: "rules", label: "Rules", icon: "" },
  { key: "allocations", label: "Allocations", icon: "⇄" },
  { key: "obligations", label: "Obligations", icon: "◷" },
  { key: "review", label: "Reviews", icon: "◎" },
  { key: "accounts", label: "Accounts", icon: "▤" },
] as const;
type Destination = typeof navigation[number]["key"];
const mobilePrimaryNavigation = navigation.filter(item => (["home", "transactions", "categories", "review"] as Destination[]).includes(item.key));
const mobileMoreNavigation = navigation.filter(item => !mobilePrimaryNavigation.includes(item));
function NavigationIcon({ item }: { item: typeof navigation[number] }) {
  if (item.key === "rules") return <svg className="nav-card-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h5m4 0h9M3 12h11m4 0h3M3 18h3m4 0h11" /><circle cx="10" cy="6" r="2" /><circle cx="16" cy="12" r="2" /><circle cx="8" cy="18" r="2" /></svg>;
  if (item.key === "payments") return <svg className="nav-card-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><rect x="2.75" y="5.25" width="18.5" height="13.5" rx="2.25" /><path d="M3 9.25h18" /><path d="M6.25 15h4" /></svg>;
  return item.icon;
}
const quickActions: ActionType[] = ["transaction", "income", "allocation", "transfer", "payment"];
function dateInDays(days: number) {
  const date = new Date(); date.setDate(date.getDate() + days);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}
const subtitles: Record<Destination, string> = {
  home: "Your rolling plan, at a glance.",
  transactions: "Every account entry, including income, expenses, payments, and reconciliation adjustments.",
  payments: "Payments from cash accounts to credit cards, with purchase coverage.",
  categories: "Where your money is assigned. Balances roll forward without a monthly reset.",
  rules: "Manage automatic categories for future bank imports.",
  allocations: "Your funding history. Moving funds creates a removal and an addition; it does not move cash.",
  obligations: "Manage planned bills and other upcoming amounts that can be funded automatically.",
  review: "Check imported activity and other items that need your attention.",
  accounts: "Manage accounts, reconcile balances, and configure bank connections.",
};

export default function Home() {
  const [destination, setDestination] = useState<Destination>("home");
  const [action, setAction] = useState<ActionType | null>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [name, setName] = useState("Owner");
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [drilldown, setDrilldown] = useState<{ category?: string; key: number }>({ key: 0 });
  const [categoryFilter, setCategoryFilter] = useState<{ status?: string; key: number }>({ key: 0 });
  const [editingCategory, setEditingCategory] = useState<DashboardData["managedCategories"][number] | null>(null);
  const [editingCashReserve, setEditingCashReserve] = useState<DashboardData["managedCategories"][number] | null>(null);
  const [editingAllocation, setEditingAllocation] = useState<DashboardData["allocations"][number] | null>(null);
  const [editingAdjustment, setEditingAdjustment] = useState<DashboardData["availableAdjustments"][number] | null>(null);
  const [reconcilingCategories, setReconcilingCategories] = useState(false);
  const [coveringOverspending, setCoveringOverspending] = useState(false);
  const [coveringCashExpenses, setCoveringCashExpenses] = useState(false);
  const [reconcilingCoverage, setReconcilingCoverage] = useState(false);
  const [reconcilingBudget, setReconcilingBudget] = useState(false);
  const [fundingObligations, setFundingObligations] = useState(false);
  const [obligationEditor, setObligationEditor] = useState<DashboardData["obligations"][number] | "new" | null>(null);
  const [matchReview, setMatchReview] = useState<{ obligation: DashboardData["obligations"][number]; manual?: boolean } | null>(null);
  const [customPlanningThrough, setCustomPlanningThrough] = useState("");
  const [paymentSourceId, setPaymentSourceId] = useState<string | undefined>();
  const [paymentTransactionIds, setPaymentTransactionIds] = useState<string[]>([]);
  const [paymentAmountsCents, setPaymentAmountsCents] = useState<Record<string, number> | null>(null);
  const [suggestingCardPayment, setSuggestingCardPayment] = useState(false);
  const [skippedPurchaseIds, setSkippedPurchaseIds] = useState(() => new Set<string>());
  const [paymentImport, setPaymentImport] = useState<DashboardData["activity"][number] | null>(null);
  const [editingTransaction, setEditingTransaction] = useState<{ transaction: DashboardData["activity"][number]; suggestion: DashboardData["reviews"][number]["suggestion"] } | null>(null);
  const [editingPayment, setEditingPayment] = useState<DashboardData["payments"][number] | null>(null);

  const refresh = useCallback(async () => {
    setError("");
    try {
      const response = await fetch("/api/dashboard", { cache: "no-store" });
      if (response.status === 401) { window.location.assign("/login"); return; }
      if (!response.ok) throw new Error("Your budget could not be loaded. Please retry.");
      setDashboard(await response.json());
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Could not connect."); }
  }, []);

  useEffect(() => {
    fetch("/api/auth/session").then(response => response.json()).then(session => {
      if (!session.user) { window.location.assign("/login"); return; }
      setName(session.user.displayName); void refresh();
    }).catch(() => setError("Could not check your session. Please reload this page."));
    function readHash() {
      const hash = window.location.hash.slice(1);
      const aliases: Record<string, string> = { budget: "categories", activity: "transactions", more: "accounts" };
      const key = aliases[hash] ?? hash;
      setDestination(navigation.some(item => item.key === key) ? key as Destination : "home");
    }
    readHash(); window.addEventListener("hashchange", readHash);
    return () => window.removeEventListener("hashchange", readHash);
  }, [refresh]);
  useEffect(() => {
    const onFocus = () => { void refresh(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);
  useEffect(() => { if (toast) { const timer = setTimeout(() => setToast(""), 5000); return () => clearTimeout(timer); } }, [toast]);
  useEffect(() => {
    if (!quickOpen) return;
    const outside = (event: PointerEvent) => { if (!(event.target as Element).closest(".quick-menu")) setQuickOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { setQuickOpen(false); document.querySelector<HTMLButtonElement>(".quick-menu > button")?.focus(); } };
    document.addEventListener("pointerdown", outside); document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [quickOpen]);

  useEffect(() => {
    if (!mobileMoreOpen) return;
    document.querySelector<HTMLAnchorElement>(".mobile-more-menu a")?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileMoreOpen(false);
        document.querySelector<HTMLButtonElement>(".mobile-more-trigger")?.focus();
      }
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [mobileMoreOpen]);

  function navigate(next: Destination, categoryStatus?: string) { if (next === "categories") setCategoryFilter(current => ({ status: categoryStatus, key: current.key + 1 })); window.location.hash = next; setDestination(next); setQuickOpen(false); setMobileMoreOpen(false); window.scrollTo({ top: 0 }); }
  function followNavigation(event: MouseEvent<HTMLAnchorElement>, next: Destination) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(next);
  }
  function openAction(next: ActionType) { setPaymentSourceId(undefined); setQuickOpen(false); setPaymentImport(null); setPaymentAmountsCents(null); if (next !== "payment") setPaymentTransactionIds([]); setAction(next); }
  function viewCategory(category: string) { setDrilldown(current => ({ category, key: current.key + 1 })); navigate("transactions"); }
  function paySelected(rows: { id: string }[]) {
    const entries = rows.map(row => dashboard?.activity.find(entry => entry.id === row.id)).filter((entry): entry is DashboardData["activity"][number] => Boolean(entry));
    if (new Set(entries.map(entry => entry.accountId)).size !== 1) { setToast("Choose unpaid purchases from one credit card at a time"); return; }
    setPaymentImport(null); setPaymentAmountsCents(null); setPaymentTransactionIds(entries.map(entry => entry.id)); setAction("payment");
  }
  function chooseSuggestedPayment(suggestion: CardPaymentSuggestion) {
    setPaymentSourceId(suggestion.sourceAccountId);
    setSuggestingCardPayment(false);
    setPaymentImport(null);
    setPaymentTransactionIds(suggestion.applications.map(application => application.transactionId));
    setPaymentAmountsCents(Object.fromEntries(suggestion.applications.map(application => [application.transactionId, application.amountCents])));
    setAction("payment");
  }
  function recordImportedPayment(transaction: DashboardData["activity"][number]) { setPaymentTransactionIds([]); setPaymentAmountsCents(null); setPaymentImport(transaction); setAction("payment"); }
  function editTransaction(transaction: DashboardData["activity"][number], suggestion: DashboardData["reviews"][number]["suggestion"] = null) { setEditingTransaction({ transaction, suggestion }); }
  function saved(message?: string) { setAction(null); setPaymentTransactionIds([]); setPaymentAmountsCents(null); setPaymentImport(null); setToast(message ?? "Saved to your budget"); void refresh(); }
  const title = destination === "home" ? "Hello, " + name : navigation.find(item => item.key === destination)!.label;
  const reviewCount = dashboard ? openReviewCount(dashboard) : 0;
  const planningThrough = customPlanningThrough || dashboard?.paycheck?.nextDate || dateInDays(14);
  const planningWindow = dashboard?.obligations.filter(item => item.active && !item.covered && item.nextChargeDate <= planningThrough) ?? [];
  const paydayShortfall = dashboard?.managedCategories.reduce((total, category) => total + Math.max(0, (category.obligationReserve ?? 0) - (category.cashReserve ?? 0)), 0) ?? 0;
  const cashPlanShortfall = dashboard ? dashboardCashBreakdown(dashboard, today()).shortfallCents : 0;
  const cardFundingByCategory = new Map<string, number>();
  if (dashboard) for (const suggestion of suggestCardPayments(dashboard, today())) for (const application of suggestion.applications) {
    const categoryId = dashboard.activity.find(entry => entry.id === application.transactionId)?.categoryId;
    if (categoryId) cardFundingByCategory.set(categoryId, (cardFundingByCategory.get(categoryId) ?? 0) + application.amountCents / 100);
  }
  const unpaidByCategory = new Map<string, number>();
  if (dashboard) {
    const cardIds = new Set(dashboard.accounts.filter(account => account.active && account.type === "credit_card").map(account => account.id));
    const unapplied = new Map<string, number>();
    for (const payment of dashboard.payments) if (payment.editable && payment.date <= today() && cardIds.has(payment.toAccountId)) unapplied.set(payment.toAccountId, (unapplied.get(payment.toAccountId) ?? 0) + Math.max(0, Math.round(payment.remaining * 100)));
    for (const entry of dashboard.activity.filter(row => row.kind === "expense" && row.status !== "removed" && !row.pending && row.date <= today() && cardIds.has(row.accountId) && row.remainingToPay > 0).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))) {
      const remaining = Math.round(entry.remainingToPay * 100), credit = unapplied.get(entry.accountId) ?? 0;
      unapplied.set(entry.accountId, Math.max(0, credit - remaining));
      if (entry.categoryId) unpaidByCategory.set(entry.categoryId, (unpaidByCategory.get(entry.categoryId) ?? 0) + Math.max(0, remaining - credit));
    }
  }

  return <main className="app-shell workspace">
    <a href="#workspace-content" className="skip-link">Skip to content</a>
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark">$</span><span>Budget</span><small>private workspace</small></div>
      <p className="workspace-owner">{name}&apos;s rolling budget</p>
      <nav className="side-nav" aria-label="Primary navigation">{navigation.map(item => <a key={item.key} href={`/#${item.key}`} className={"nav-item " + (destination === item.key ? "active" : "")} aria-current={destination === item.key ? "page" : undefined} onClick={event => followNavigation(event, item.key)}><span aria-hidden="true"><NavigationIcon item={item} /></span>{item.label}{item.key === "review" && reviewCount > 0 && <em>{reviewCount}</em>}</a>)}</nav>
      <div className="sidebar-bottom"><p>Private workspace<br />Balances roll forward. Analytics use the last 30 days.</p></div>
    </aside>
    <div className="content-wrap" id="workspace-content" tabIndex={-1}>
      <header className="topbar"><div>{destination !== "home" && <p className="eyebrow">Your workspace</p>}<h1>{title}</h1></div><div className="top-actions"><div className="quick-menu"><button className="primary-button quick-trigger" aria-expanded={quickOpen} aria-haspopup="menu" aria-controls="quick-entry-menu" onClick={() => setQuickOpen(!quickOpen)}>Quick actions <span className="quick-chevron" aria-hidden="true" /></button>{quickOpen && <div id="quick-entry-menu" className="quick-popover" role="menu" onKeyDown={event => { if (event.key === "Escape") setQuickOpen(false); }}>{[...quickActions, "category", "account"].map(item => <button role="menuitem" key={item} onClick={() => openAction(item as ActionType)}>{actionLabels[item as ActionType]}</button>)}<button role="menuitem" onClick={() => { setQuickOpen(false); setObligationEditor("new"); }}>Add obligation</button><button role="menuitem" onClick={() => { setQuickOpen(false); setFundingObligations(true); }}>Fund upcoming obligations</button></div>}</div></div></header>
      <p className="page-description">{subtitles[destination]}</p>
      {error && <div className="error-banner" role="alert">{error} <button className="secondary-button" onClick={() => void refresh()}>Retry</button></div>}
      {!dashboard && !error && <p role="status">Loading your private budget…</p>}
      {dashboard && <>
        <section hidden={destination !== "home"} aria-label="Home"><Overview dashboard={dashboard} navigate={navigate} onAction={openAction} onReconcileBudget={() => setReconcilingBudget(true)} onFundObligations={() => setFundingObligations(true)} onCoverCashExpenses={() => setCoveringCashExpenses(true)} viewCategory={viewCategory} /></section>
        <section hidden={destination !== "transactions"} aria-label="Transactions">
          <div className="view-heading"><p>Money in is positive; money out is negative.</p><div className="section-actions"><button className="secondary-button" onClick={() => setCoveringCashExpenses(true)}>Cover cash expenses</button><button className="secondary-button" onClick={() => setReconcilingCoverage(true)}>Reconcile card coverage</button><button className="secondary-button" onClick={() => openAction("income")}>＋ Income</button><button className="primary-button" onClick={() => openAction("transaction")}>＋ Add transaction</button></div></div>
          <DataTable key={drilldown.key} initialCategory={drilldown.category} title="Transactions" dated amountKey="amount" amountLabel="Net amount" rows={dashboard.activity.map(entry => ({ id: entry.id, name: entry.description, date: entry.date, account: entry.account, category: entry.category ?? "Uncategorized", type: kindLabel(entry.kind), paymentStatus: entry.paymentStatus, status: entry.pending ? "Pending" : kindLabel(entry.status), source: kindLabel(entry.source), amount: signedAmount(entry), remainingToPay: entry.remainingToPay, refunded: entry.refunded ?? 0, coverage: entry.coverageLinks?.map(link => `${link.type}: ${link.description} ${money(link.amount)} (${link.date})`).join("; ") || "", cardCredit: entry.cardCreditApplied ?? 0 }))}
            columns={[{ key: "name", label: "Description" }, { key: "date", label: "Date" }, { key: "amount", label: "Amount", money: true }, { key: "category", label: "Category" }, { key: "account", label: "Account", detail: true }, { key: "type", label: "Type", detail: true }, { key: "paymentStatus", label: "Card coverage", detail: true }, { key: "remainingToPay", label: "Remaining to pay", money: true, detail: true }, { key: "refunded", label: "Refunded", money: true, detail: true }, { key: "coverage", label: "Linked refunds and payments", detail: true }, { key: "cardCredit", label: "Other card credit applied", money: true, detail: true }, { key: "status", label: "Status", detail: true }, { key: "source", label: "Source", detail: true }]}
            facets={[{ key: "category", label: "Category" }, { key: "account", label: "Account" }, { key: "type", label: "Type" }, { key: "paymentStatus", label: "Card coverage" }, { key: "status", label: "Status" }, { key: "source", label: "Source" }]}
            rowActions={[{ label: "Edit", onClick: row => { const transaction = dashboard.activity.find(entry => entry.id === row.id); if (transaction) editTransaction(transaction); } }]}
            selection={{ actionLabel: "Create card payment", isEligible: row => row.type === "Expense" && row.paymentStatus !== "Paid" && row.paymentStatus !== "Not applicable" && Number(row.remainingToPay) > 0, onAction: paySelected, suggestionAction: { label: "Suggest card payment", onAction: () => setSuggestingCardPayment(true) } }} />
        </section>
        <section hidden={destination !== "payments"} aria-label="Card payments">
          <div className="view-heading"><p>Each payment moves cash to a card and is applied to its oldest unpaid purchases.</p><div className="section-actions"><button className="primary-button" onClick={() => openAction("payment")}>＋ Record card payment</button></div></div>
          <DataTable title="Card payments" dated amountKey="amount" amountLabel="Payment amount" rows={dashboard.payments.map(payment => ({ id: payment.id, name: payment.description, date: payment.date, fromAccount: payment.fromAccount, toAccount: payment.toAccount, amount: payment.amount, applied: payment.applied, remaining: payment.remaining, status: payment.status, covered: payment.covered, editable: payment.editable ? 1 : 0 }))}
            columns={[{ key: "name", label: "Description" }, { key: "date", label: "Date" }, { key: "fromAccount", label: "From account" }, { key: "toAccount", label: "To card" }, { key: "amount", label: "Amount", money: true }, { key: "applied", label: "Applied to purchases", money: true, detail: true }, { key: "remaining", label: "Unapplied", money: true, detail: true }, { key: "status", label: "Status", detail: true }, { key: "covered", label: "Covered purchases", detail: true }]}
            facets={[{ key: "fromAccount", label: "From account" }, { key: "toAccount", label: "To card" }, { key: "status", label: "Status" }]}
            rowActions={[{ label: "Edit", isEligible: row => Boolean(row.editable), onClick: row => { const payment = dashboard.payments.find(item => item.id === row.id); if (payment?.editable) setEditingPayment(payment); } }, { label: "Edit transaction", isEligible: row => !row.editable, onClick: row => { const transaction = dashboard.activity.find(item => item.id === String(row.id).replace(/^legacy-/, "")); if (transaction) editTransaction(transaction); } }]} />
        </section>
        <section hidden={destination !== "categories"} aria-label="Categories">
          <div className="view-heading"><p>Available to assign: <strong>{money(dashboard.remainingToBudget)}</strong></p><div className="section-actions"><button className="secondary-button" onClick={() => setCoveringCashExpenses(true)}>Cover cash expenses</button><button className="secondary-button" onClick={() => setCoveringOverspending(true)}>Cover overspending</button><button className="secondary-button" onClick={() => setFundingObligations(true)}>Fund upcoming obligations</button><button className="secondary-button" onClick={() => setReconcilingCategories(true)}>Reconcile balances</button><button className="secondary-button" onClick={() => openAction("transfer")}>Move funds</button><button className="secondary-button" onClick={() => openAction("category")}>＋ Category</button><button className="primary-button" onClick={() => openAction("allocation")}>＋ Allocate money</button></div></div>
          <p className="field-help">Cash reserves are protected for cash expenses. Free to spend excludes those reserves. Card reserves show funded posted purchases before the cash check.</p>
          {dashboard.paycheck && <p className="field-help">Obligation reserves run through payday on <strong>{dashboard.paycheck.nextDate}</strong>. {paydayShortfall > 0 ? <><strong>{money(paydayShortfall)}</strong> in obligations through payday still needs category funding.</> : "Category funding covers the obligations through payday."}</p>}
          {cashPlanShortfall > 0 && <p className="form-warning">Recorded cash is {money(cashPlanShortfall / 100)} short of the budget plan. Some category funding may not be backed by cash.</p>}
          <DataTable key={categoryFilter.key} initialFacet={categoryFilter.status ? { key: "status", value: categoryFilter.status } : undefined} title="Categories" amountKey="available" amountLabel="Category balance" rows={dashboard.managedCategories.map(category => ({ id: category.id, name: category.name, available: category.available, free: Math.max(0, Math.min(category.available, category.cardFundingAvailable ?? category.available) - (category.unmatchedRefunds ?? 0) - (category.cashReserve ?? 0) - (category.cashReserveShortfall ?? 0)), cashReserve: category.cashReserve ?? 0, cashReserveShortfall: category.cashReserveShortfall ?? 0, cardReserve: cardFundingByCategory.get(category.id) ?? 0, unfundedCards: Math.max(0, ((unpaidByCategory.get(category.id) ?? 0) - Math.round((cardFundingByCategory.get(category.id) ?? 0) * 100)) / 100), allocated: category.allocated, spent: category.spent, target: category.target, status: !category.active ? "Inactive" : (category.cashReserveShortfall ?? 0) > 0 ? "Cash reserve shortfall" : category.available < 0 ? "Overspent" : category.available === 0 ? "Empty" : category.target > category.available ? "Below target" : category.target > 0 ? "Funded" : "Available" }))}
            columns={[{ key: "name", label: "Category" }, { key: "available", label: "Balance", money: true }, { key: "free", label: "Free to spend", money: true }, { key: "cashReserve", label: "Protected for cash", money: true }, { key: "cardReserve", label: "Card reserves", money: true }, { key: "unfundedCards", label: "Unfunded card purchases", money: true }, { key: "status", label: "Status" }, { key: "cashReserveShortfall", label: "Cash reserve shortfall", money: true, detail: true }, { key: "target", label: "Target", money: true, detail: true }, { key: "allocated", label: "Net funding", money: true, detail: true }, { key: "spent", label: "Net spending", money: true, detail: true }]} facets={[{ key: "status", label: "Status" }]}
            rowActions={[{ label: "Cash reserve", isEligible: row => row.status !== "Inactive", onClick: row => { const category = dashboard.managedCategories.find(item => item.id === row.id); if (category) setEditingCashReserve(category); } }, { label: "Edit", onClick: row => { const category = dashboard.managedCategories.find(item => item.id === row.id); if (category) setEditingCategory(category); } }, { label: "Deactivate", isEligible: row => row.status !== "Inactive", onClick: row => { const category = dashboard.managedCategories.find(item => item.id === row.id); if (category) void updateCategoryStatus(category, false); } }, { label: "Reactivate", isEligible: row => row.status === "Inactive", onClick: row => { const category = dashboard.managedCategories.find(item => item.id === row.id); if (category) void updateCategoryStatus(category, true); } }, { label: "View transactions", onClick: row => viewCategory(String(row.name)) }]} />
        </section>
        <section hidden={destination !== "allocations"} aria-label="Allocations">
          <div className="view-heading"><p>Available to assign: <strong>{money(dashboard.remainingToBudget)}</strong></p><div className="section-actions"><button className="secondary-button" onClick={() => setCoveringCashExpenses(true)}>Cover cash expenses</button><button className="secondary-button" onClick={() => setCoveringOverspending(true)}>Cover overspending</button><button className="secondary-button" onClick={() => setFundingObligations(true)}>Fund upcoming obligations</button><button className="secondary-button" onClick={() => setReconcilingBudget(true)}>Reconcile available</button><button className="secondary-button" onClick={() => openAction("transfer")}>Move funds</button><button className="primary-button" onClick={() => openAction("allocation")}>＋ Allocate money</button></div></div>
          <DataTable title="Allocations" dated amountKey="amount" amountLabel="Net funding" rows={dashboard.allocations.map(allocation => ({ id: allocation.id, name: allocation.note || "Allocation", date: allocation.date, category: allocation.category, categoryAvailable: dashboard.managedCategories.find(category => category.id === allocation.categoryId)?.available ?? 0, amount: allocation.amount, direction: allocation.amount < 0 ? "Removed" : "Added" }))}
            columns={[{ key: "name", label: "Note" }, { key: "date", label: "Date" }, { key: "category", label: "Category" }, { key: "categoryAvailable", label: "Current available", money: true }, { key: "amount", label: "Amount", money: true }, { key: "direction", label: "Direction", detail: true }]} facets={[{ key: "category", label: "Category" }, { key: "direction", label: "Direction" }]}
            rowActions={[{ label: "Edit", onClick: row => { const allocation = dashboard.allocations.find(item => item.id === row.id); if (allocation) setEditingAllocation(allocation); } }]} />
          <div className="subtable-heading"><div><h2>Available-to-assign adjustments</h2><p className="field-help">Manual corrections created by Reconcile available.</p></div></div>
          <DataTable title="Available adjustments" dated amountKey="amount" amountLabel="Net adjustment" rows={dashboard.availableAdjustments.map(adjustment => ({ id: adjustment.id, name: adjustment.note, date: adjustment.date, amount: adjustment.amount, direction: adjustment.amount < 0 ? "Reduced" : "Increased" }))}
            columns={[{ key: "name", label: "Reason" }, { key: "date", label: "Date" }, { key: "amount", label: "Amount", money: true }, { key: "direction", label: "Direction", detail: true }]} facets={[{ key: "direction", label: "Direction" }]}
            rowActions={[{ label: "Edit", onClick: row => { const adjustment = dashboard.availableAdjustments.find(item => item.id === row.id); if (adjustment) setEditingAdjustment(adjustment); } }]} />
        </section>
        <section hidden={destination !== "obligations"} aria-label="Obligations">
          <div className="view-heading"><div><p>Through {planningThrough}: <strong>{planningWindow.length} upcoming · {money(planningWindow.reduce((sum, item) => sum + item.expectedAmount, 0))} expected</strong>. Upcoming charges appear first; dates and amounts update from matched withdrawals.</p><label className="planning-through">Plan through <input type="date" value={planningThrough} min={today()} onChange={event => setCustomPlanningThrough(event.target.value)} /></label></div><div className="section-actions"><button className="secondary-button" onClick={() => setFundingObligations(true)}>Fund upcoming</button><button className="primary-button" onClick={() => setObligationEditor("new")}>＋ Add obligation</button></div></div>
          <PaycheckSchedule paycheck={dashboard.paycheck} onSaved={() => { setCustomPlanningThrough(""); setToast("Paycheck schedule saved"); void refresh(); }} />
          <DataTable title="Obligations" amountKey="expectedAmount" amountLabel="Expected total" initialSort="sortDate" initialDirection="asc" rows={dashboard.obligations.map(obligation => ({ id: obligation.id, name: obligation.name, sortDate: obligation.active && !obligation.covered ? obligation.nextChargeDate : "9999-12-31", nextChargeDate: obligation.covered ? "—" : obligation.nextChargeDate, expectedAmount: obligation.expectedAmount, amountBasis: obligation.amountSource === "observed" ? "Latest charge" : "Planned", change: obligation.lastCharge ? `${obligation.previousCharge ? "vs prior" : "vs plan"} ${money(obligation.lastCharge.amount - (obligation.previousCharge?.amount ?? obligation.amount))}` : "No history", lastCharge: obligation.lastCharge ? `${obligation.lastCharge.date} · ${money(obligation.lastCharge.amount)}` : "None yet", category: obligation.category, account: obligation.account, cadence: obligation.cadence || "One time", status: !obligation.active ? "Inactive" : obligation.covered ? "Paid" : obligation.nextChargeDate < today() ? "Overdue" : "Upcoming" }))}
            columns={[{ key: "name", label: "Name" }, { key: "nextChargeDate", label: "Next charge" }, { key: "expectedAmount", label: "Expected", money: true }, { key: "amountBasis", label: "Based on" }, { key: "change", label: "Change" }, { key: "lastCharge", label: "Last charge", detail: true }, { key: "category", label: "Category" }, { key: "status", label: "Status" }, { key: "account", label: "Account", detail: true }, { key: "cadence", label: "Cadence", detail: true }]}
            facets={[{ key: "status", label: "Status" }, { key: "category", label: "Category" }, { key: "account", label: "Account" }, { key: "cadence", label: "Cadence" }]}
            onRow={row => { const obligation = dashboard.obligations.find(item => item.id === row.id); if (obligation) setObligationEditor(obligation); }}
            rowActions={[{ label: "Review suggested charge", isEligible: row => Boolean(dashboard.obligations.find(item => item.id === row.id)?.suggestion), onClick: row => { const obligation = dashboard.obligations.find(item => item.id === row.id); if (obligation?.suggestion) setMatchReview({ obligation }); } }, { label: "Match a charge", onClick: row => { const obligation = dashboard.obligations.find(item => item.id === row.id); if (obligation) setMatchReview({ obligation, manual: true }); } }, { label: "Unmatch last charge", isEligible: row => Boolean(dashboard.obligations.find(item => item.id === row.id)?.lastCharge), onClick: row => { const obligation = dashboard.obligations.find(item => item.id === row.id); if (obligation?.lastCharge) void decideObligationMatch(obligation, obligation.lastCharge, "dismissed"); } }, { label: "Edit", onClick: row => { const obligation = dashboard.obligations.find(item => item.id === row.id); if (obligation) setObligationEditor(obligation); } }, { label: "Deactivate", isEligible: row => row.status !== "Inactive", onClick: row => { const obligation = dashboard.obligations.find(item => item.id === row.id); if (obligation) void updateObligationStatus(obligation, false); } }, { label: "Reactivate", isEligible: row => row.status === "Inactive", onClick: row => { const obligation = dashboard.obligations.find(item => item.id === row.id); if (obligation) void updateObligationStatus(obligation, true); } }]} />
        </section>
        <section hidden={destination !== "review"} aria-label="Reviews"><ReviewInbox onMatchObligation={obligation => setMatchReview({ obligation })} dashboard={dashboard} onEdit={editTransaction} onRecordPayment={recordImportedPayment} onChanged={() => { setToast("Review updated"); void refresh(); }} /></section>
        <section hidden={destination !== "rules"} aria-label="Rules"><CategorizationRules dashboard={dashboard} onChanged={message => { setToast(message ?? "Rule updated"); void refresh(); }} /></section>
  <section hidden={destination !== "accounts"} aria-label="Accounts"><Accounts dashboard={dashboard} onAction={openAction} onChanged={(message) => { setToast(message ?? "Account updated"); void refresh(); }} /></section>
      </>}
    </div>
    {mobileMoreOpen && <div className="mobile-more-layer"><button className="mobile-more-dismiss" aria-label="Close more navigation" onClick={() => setMobileMoreOpen(false)} /><div id="mobile-more-menu" className="mobile-more-menu" role="menu" aria-label="More destinations">{mobileMoreNavigation.map(item => <a role="menuitem" key={item.key} href={`/#${item.key}`} className={destination === item.key ? "active" : ""} aria-current={destination === item.key ? "page" : undefined} onClick={event => followNavigation(event, item.key)}><span aria-hidden="true"><NavigationIcon item={item} /></span><strong>{item.label}</strong></a>)}</div></div>}
    <nav className="mobile-nav" aria-label="Mobile navigation">{mobilePrimaryNavigation.map(item => <a key={item.key} href={`/#${item.key}`} className={"mobile-nav-item " + (destination === item.key ? "active" : "")} aria-current={destination === item.key ? "page" : undefined} onClick={event => followNavigation(event, item.key)}><span aria-hidden="true"><NavigationIcon item={item} /></span>{item.label}{item.key === "review" && reviewCount > 0 && <em>{reviewCount}</em>}</a>)}<button className={"mobile-nav-item mobile-more-trigger " + (mobileMoreNavigation.some(item => item.key === destination) ? "active" : "")} aria-current={mobileMoreNavigation.some(item => item.key === destination) ? "page" : undefined} aria-expanded={mobileMoreOpen} aria-controls="mobile-more-menu" aria-haspopup="menu" onClick={() => setMobileMoreOpen(open => !open)}><span aria-hidden="true">•••</span>More</button></nav>
    {dashboard && suggestingCardPayment && <SuggestCardPaymentDialog dashboard={dashboard} skippedPurchaseIds={skippedPurchaseIds} onSkippedPurchasesChange={setSkippedPurchaseIds} onClose={() => setSuggestingCardPayment(false)} onChoose={chooseSuggestedPayment} />}
    {dashboard && action && <EntryForm initialPaymentSourceId={paymentSourceId} action={action} dashboard={dashboard} initialPaymentTransactionIds={paymentTransactionIds} initialPaymentAmountsCents={paymentAmountsCents} skippedPurchaseIds={paymentAmountsCents ? skippedPurchaseIds : undefined} initialPaymentImport={paymentImport} onClose={() => { setAction(null); setPaymentTransactionIds([]); setPaymentAmountsCents(null); setPaymentImport(null); }} onSaved={saved} />}
    {editingCategory && <CategoryEditDialog category={editingCategory} onClose={() => setEditingCategory(null)} onSaved={() => { setEditingCategory(null); setToast("Category details updated"); void refresh(); }} />}
    {dashboard && reconcilingCategories && <CategoryReconcileDialog categories={dashboard.categories} onClose={() => setReconcilingCategories(false)} onSaved={(count) => { setReconcilingCategories(false); setToast(count ? `${count} category ${count === 1 ? "balance" : "balances"} reconciled` : "Category balances already matched"); void refresh(); }} />}
    {dashboard && coveringCashExpenses && <CoverOverspendingDialog dashboard={dashboard} mode="cash" onClose={() => setCoveringCashExpenses(false)} onEditTransaction={entry => { setCoveringCashExpenses(false); editTransaction(entry); }} onSaved={(count, amount) => { setCoveringCashExpenses(false); setToast(count ? `${money(amount)} allocated to cover cash expenses in ${count} ${count === 1 ? "category" : "categories"}` : "Selected cash expenses are already funded"); void refresh(); }} />}
    {dashboard && coveringOverspending && <CoverOverspendingDialog dashboard={dashboard} onClose={() => setCoveringOverspending(false)} onSaved={(count, amount) => { setCoveringOverspending(false); setToast(count ? `${money(amount)} allocated to cover overspending in ${count} ${count === 1 ? "category" : "categories"}` : "Selected categories are already current"); void refresh(); }} />}
    {dashboard && reconcilingCoverage && <CardCoverageReconcileDialog dashboard={dashboard} onClose={() => setReconcilingCoverage(false)} onSaved={(count, state) => { setReconcilingCoverage(false); setToast(count ? `${count} card ${count === 1 ? "purchase" : "purchases"} marked ${state}` : `Selected purchases were already ${state}`); void refresh(); }} />}
    {dashboard && reconcilingBudget && <BudgetReconcileDialog dashboard={dashboard} onClose={() => setReconcilingBudget(false)} onSaved={(delta) => { setReconcilingBudget(false); setToast(delta ? `Available to assign reconciled by ${money(delta)}` : "Available to assign already matched"); void refresh(); }} />}
    {dashboard && fundingObligations && <FundObligationsDialog dashboard={dashboard} onMatch={obligation => { setFundingObligations(false); setMatchReview({ obligation, manual: true }); }} onClose={() => setFundingObligations(false)} onSaved={(count, amount) => { setFundingObligations(false); setToast(count ? `${count} ${count === 1 ? "category" : "categories"} protected${amount ? ` · ${money(amount)} allocated` : " using existing funds"}` : "Selected obligations were already protected"); void refresh(); }} />}
    {dashboard && obligationEditor && <ObligationEditDialog obligation={obligationEditor === "new" ? null : obligationEditor} dashboard={dashboard} onClose={() => setObligationEditor(null)} onSaved={message => { setObligationEditor(null); setToast(message); void refresh(); }} />}
    {matchReview && <ObligationMatchDialog obligation={matchReview.obligation} dashboard={matchReview.manual ? dashboard ?? undefined : undefined} onClose={() => setMatchReview(null)} onSaved={message => { setMatchReview(null); setToast(message); void refresh(); }} />}
    {dashboard && editingAllocation && <AllocationEditDialog allocation={editingAllocation} dashboard={dashboard} onClose={() => setEditingAllocation(null)} onSaved={message => { setEditingAllocation(null); setToast(message); void refresh(); }} />}
    {dashboard && editingCashReserve && <CashReserveDialog category={editingCashReserve} reviewToken={dashboard.paymentReviewToken ?? ""} onClose={() => setEditingCashReserve(null)} onSaved={() => { setEditingCashReserve(null); setToast("Cash reserve updated"); void refresh(); }} />}
    {editingAdjustment && <BudgetAdjustmentEditDialog adjustment={editingAdjustment} onClose={() => setEditingAdjustment(null)} onSaved={message => { setEditingAdjustment(null); setToast(message); void refresh(); }} />}
    {editingTransaction && dashboard && <TransactionEditDialog transaction={editingTransaction.transaction} categorySuggestion={editingTransaction.suggestion} dashboard={dashboard} onClose={() => setEditingTransaction(null)} onSaved={(message) => { setEditingTransaction(null); setToast(message); void refresh(); }} />}
    {editingPayment && dashboard && <CardPaymentEditDialog payment={editingPayment} dashboard={dashboard} onClose={() => setEditingPayment(null)} onSaved={(message) => { setEditingPayment(null); setToast(message); void refresh(); }} />}
    {toast && <div className="toast" role="status">{toast}</div>}
  </main>;

  async function updateObligationStatus(obligation: DashboardData["obligations"][number], active: boolean) {
    setError("");
    try {
      const response = await fetch("/api/obligations", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: obligation.id, name: obligation.name, amount: obligation.amount, dueDate: obligation.dueDate, categoryId: obligation.categoryId, accountId: obligation.accountId, cadence: obligation.cadence, active }) });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error ?? `Could not ${active ? "reactivate" : "deactivate"} obligation.`);
      setToast(`Obligation ${active ? "reactivated" : "deactivated"}`); void refresh();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Could not update obligation."); }
  }

  async function decideObligationMatch(obligation: DashboardData["obligations"][number], candidate: { id: string; type: "transaction" | "payment" }, status: "confirmed" | "dismissed") {
    setError("");
    try {
      const response = await fetch("/api/obligations/matches", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ obligationId: obligation.id, candidateType: candidate.type, candidateId: candidate.id, status }) });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error ?? "Could not save match decision.");
      setToast(status === "confirmed" ? "Charge matched to obligation" : "Charge match dismissed"); void refresh();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Could not save match decision."); }
  }

  async function updateCategoryStatus(category: DashboardData["managedCategories"][number], active: boolean) {
    setError("");
    try {
      const response = await fetch("/api/categories", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: category.id, name: category.name, icon: category.icon === "$" ? "" : category.icon, target: category.target, active }) });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error ?? `Could not ${active ? "reactivate" : "deactivate"} category.`);
      setToast(`Category ${active ? "reactivated" : "deactivated"}`); void refresh();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Could not update category."); }
  }
}

function Overview({ dashboard: data, navigate, onAction, onReconcileBudget, onFundObligations, onCoverCashExpenses, viewCategory }: { dashboard: DashboardData; navigate: (destination: Destination, categoryStatus?: string) => void; onAction: (action: ActionType) => void; onReconcileBudget: () => void; onFundObligations: () => void; onCoverCashExpenses: () => void; viewCategory: (category: string) => void }) {
  const overspent = data.categories.filter(c => c.available < 0);
  const cashFunding = dashboardCashExpenseFunding(data, today());
  const cashShortfall = cashFunding.shortfalls.reduce((sum, item) => sum + item.amountCents, 0) / 100;
  const activeObligations = data.obligations.filter(obligation => obligation.active && !obligation.covered);
  const recentlyAllocated = categoriesAllocatedInLastDays(data.categories, data.allocations, today());
  function followPage(event: MouseEvent<HTMLAnchorElement>, destination: Destination) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(destination);
  }
  return <>
    <div className="hero-grid"><article className="balance-card"><p className="eyebrow light">Ledger balance</p><h2>{money(data.ledgerBalance)}</h2><p className="balance-sub">Across {data.accounts.filter(account => account.type !== "credit_card").length} cash accounts · excludes card debt</p><div className="balance-footer"><span>Your recorded balances</span><a href="/#accounts" onClick={event => followPage(event, "accounts")}>Accounts & reconcile →</a></div></article><article className="remaining-card"><p className="eyebrow">Available to assign</p><h2>{money(data.remainingToBudget)}</h2><p className="remaining-description">Current unassigned money · rolls forward indefinitely</p><div className="remaining-actions"><button className="text-button" onClick={() => onAction("allocation")}>Allocate money →</button><button className="text-button" onClick={onReconcileBudget}>Explain & reconcile →</button></div></article></div>
    <CashBreakdown dashboard={data} />
    <section className="quick-section"><div className="section-heading"><h2>Quick actions</h2></div><div className="quick-actions">{quickActions.map((action, index) => <button key={action} onClick={() => onAction(action)}><span className={"action-icon action-icon-" + action}>{["＋", "↗", "▣", "⇄", "▤"][index]}</span><strong>{actionLabels[action]}</strong></button>)}</div></section>
    <div className="analytics-grid"><article className="panel"><p className="eyebrow">Income · last 30 days</p><h3>{money(data.trailing30.income)}</h3><small>{data.trailing30.startDate} – {data.trailing30.endDate}</small></article><article className="panel"><p className="eyebrow">Spending · last 30 days</p><h3>{money(data.trailing30.spending)}</h3><small>Expenses only · excludes payments, refunds, and reconciliation</small></article></div>
    <div className="main-grid"><article className="panel"><div className="section-heading"><div><h2>Category balances</h2><p className="section-context">Allocated in the last 28 days</p></div><a className="text-link" href="/#categories" onClick={event => followPage(event, "categories")}>All categories →</a></div>{!data.categories.length && <p className="empty-state">Add categories to start planning your money.</p>}{recentlyAllocated.map(category => <div className="overview-row" key={category.id}><button className="text-link" onClick={() => viewCategory(category.name)}>{category.name}</button><span className={category.available < 0 ? "negative" : ""}>{money(category.available)}<small>{category.available < 0 ? "Overspent" : "Available"}</small></span></div>)}{!!data.categories.length && !recentlyAllocated.length && <p className="empty-state">No categories were allocated money in the last 28 days.</p>}</article>
      <div className="right-stack"><article className="panel"><div className="section-heading"><h2>Needs attention</h2></div>{(cashShortfall > 0 || !!cashFunding.uncategorizedIds.length) && <div className="form-warning"><strong>Cash expenses need funding</strong><p>{money(cashShortfall)} to allocate{cashFunding.uncategorizedIds.length ? ` · ${cashFunding.uncategorizedIds.length} need an active category` : ""}. This spending has already left your cash accounts.</p></div>}<button className="attention-link" onClick={onCoverCashExpenses}><span>Cover cash expenses</span><strong>{money(cashShortfall)} →</strong></button><a className="attention-link" href="/#review" onClick={event => followPage(event, "review")}><span>Review inbox</span><strong>{openReviewCount(data)} open →</strong></a><button className="attention-link" onClick={() => navigate("categories", "Overspent")}><span>Overspent categories</span><strong>{overspent.length} →</strong></button></article><article className="panel"><div className="section-heading"><h2>Upcoming obligations</h2>{!!activeObligations.length && <button className="text-link" onClick={onFundObligations}>Fund upcoming →</button>}</div>{activeObligations.length ? [...activeObligations].sort((a, b) => a.nextChargeDate.localeCompare(b.nextChargeDate)).map(item => <div className="overview-row" key={item.id}><span>{item.name}<small>{item.nextChargeDate} · {item.category}</small></span><strong>{money(item.expectedAmount)}</strong></div>) : <p className="empty-state">No active obligations yet.</p>}<a className="text-link" href="/#obligations" onClick={event => followPage(event, "obligations")}>Manage obligations →</a></article></div></div>
    <article className="panel activity-panel"><div className="section-heading"><h2>Recent transactions</h2><a className="text-link" href="/#transactions" onClick={event => followPage(event, "transactions")}>All transactions →</a></div>{data.activity.slice(0, 8).map(entry => <div className="overview-row" key={entry.id}><span>{entry.description}<small>{entry.date} · {entry.account} · {entry.category ?? kindLabel(entry.kind)}</small></span><strong className={signedAmount(entry) < 0 ? "negative" : ""}>{money(signedAmount(entry))}</strong></div>)}{!data.activity.length && <p className="empty-state">No transactions yet. Add one or import your Notion snapshot from Accounts.</p>}</article>
  </>;
}

function ReviewInbox({ dashboard, onEdit, onRecordPayment, onChanged, onMatchObligation }: { onMatchObligation: (obligation: DashboardData["obligations"][number]) => void; dashboard: DashboardData; onEdit: (transaction: DashboardData["activity"][number], suggestion?: DashboardData["reviews"][number]["suggestion"]) => void; onRecordPayment: (transaction: DashboardData["activity"][number]) => void; onChanged: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [search, setSearch] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [investigatingAccountId, setInvestigatingAccountId] = useState<string | null>(null);
  const { confirm, dialog: confirmationDialog } = useConfirmDialog();
  async function resolve(id?: string) {
    const removal = dashboard.reviews.find(item => item.id === id && item.kind === "provider_posted_removal");
    if (removal && !await confirm({ title: "Accept this bank removal?", message: "Confirm that the original entry was canceled or replaced on your bank statement and should stay excluded from app balances. This clears the reminder. If the original is still posted with no cancellation or replacement, choose Investigate removal to restore it. If you are unsure, leave this reminder open.", confirmLabel: "Accept removal" })) return;
    if (!id && !await confirm({ title: `Resolve all ${dashboard.reviews.length} transaction review items?`, message: dashboard.reviews.some(item => item.kind === "provider_posted_removal") ? "This clears transaction reminders and keeps removed entries excluded from balances. Check the bank statement for each removed entry first. Use Investigate removal to restore an original entry that is still posted." : "This clears transaction reminders without changing transactions, refund matches, or obligation matches.", confirmLabel: "Resolve all" })) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/reviews", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...(id ? { id } : { all: true }), status: "resolved" }) });
      if (!response.ok) throw new Error("Could not resolve reviews. Please try again.");
      onChanged();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Connection failed."); } finally { setBusy(false); }
  }
  async function ignoreHistorical(id: string) {
    if (!await confirm({ title: "Ignore this Plaid activity?", message: "It will be removed from the ledger because it is already represented elsewhere, and Plaid will not re-import it.", confirmLabel: "Ignore activity", destructive: true })) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/reviews", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, ignoreTransaction: true }) });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error ?? "Could not ignore this Plaid activity.");
      onChanged();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Connection failed."); } finally { setBusy(false); }
  }
  const visible = dashboard.reviews.filter(item => {
    const transaction = item.transaction ?? item.removedTransaction;
    return [item.title, item.details, transaction?.description, transaction?.date, transaction?.account, transaction?.category, transaction?.kind, transaction?.source, transaction?.amount].join(" ").toLowerCase().includes(search.toLowerCase());
  });
  const visibleRefunds = refundMatchingReviews(dashboard).filter(refund =>
    ["refund", refund.description, refund.date, refund.account, refund.remaining].join(" ").toLowerCase().includes(search.toLowerCase()));
  const visibleObligations = obligationMatchingReviews(dashboard).filter(obligation =>
    ["obligation", obligation.name, obligation.category, obligation.suggestion?.description, obligation.suggestion?.account, obligation.suggestion?.date, obligation.suggestion?.amount].join(" ").toLowerCase().includes(search.toLowerCase()));
  if (showHistory) return <ReviewHistory dashboard={dashboard} onBack={() => setShowHistory(false)} onChanged={onChanged} onEdit={transaction => onEdit(transaction)} />;
  return <div className="panel"><div className="view-heading review-toolbar"><label className="table-search"><span className="sr-only">Search reviews</span><input type="search" placeholder="Search reviews…" value={search} onChange={event => setSearch(event.target.value)} /></label><div className="section-actions"><button className="secondary-button" onClick={() => setShowHistory(true)}>Review history</button>{dashboard.reviews.length > 0 && <button className="secondary-button" disabled={busy} onClick={() => void resolve()}>Mark transaction reviews done ({dashboard.reviews.length})</button>}</div></div><p className="field-help">Inspect each transaction below. Save keeps it in Reviews; Save and Approve updates it and clears the reminder. Mark reviewed clears the reminder without changing the transaction. Refund and obligation matches are handled separately below.</p>{error && <p className="form-error" role="alert">{error}</p>}{visible.map(item => {
    const transaction = item.transaction;
    const isRemoval = item.kind === "provider_posted_removal";
    const displayedEntry = transaction ?? item.removedTransaction;
    const imported = transaction && (item.kind === "provider_transfer" || item.kind === "bank_transaction");
    const title = imported ? importedReviewTitle(transaction.kind, transaction.description) : item.title;
    let details = item.details;
    if (imported) {
      details = supportsBudgetCategory(transaction.kind) && transaction.categoryId
        ? item.details?.startsWith("An automatic rule") ? item.details : "Confirm this category or edit the transaction before approving."
        : importedReviewDetails(transaction.kind, item.details ?? "Review this imported ledger entry.");
    }
    const entryNoun = transaction ? ledgerEntryNoun(transaction.kind) : "entry";
    const missingEntryDetails = item.kind.startsWith("provider_payment_conflict:")
      ? "Check the recorded card payment and bank activity in Card payments before marking this reminder reviewed."
      : item.kind === "provider_update_conflict" || item.kind === "provider_posted_removal"
        ? "This entry is outside the active ledger. Check the bank removal and any posted replacement or payment applications before marking this reminder reviewed."
        : "The linked transaction is no longer in the active ledger. You can safely mark this reminder reviewed.";
    return <article className="review-item" key={item.id}>
      <div className="review-item-content"><strong>{title}</strong><p>{details}</p>
        {isRemoval && <div className="review-next-step"><strong>Next: check your bank statement</strong><ul>
          <li><strong>Still posted?</strong> Choose Investigate removal, then Restore original after confirming the entry was not canceled or replaced.</li>
          <li><strong>Canceled or replaced?</strong> Verify the original should stay excluded, then choose Accept removal to clear this reminder.</li>
          <li><strong>Unsure?</strong> Leave this reminder open.</li>
        </ul></div>}
        {item.suggestion && <div className="review-suggestion"><span className={`suggestion-confidence ${item.suggestion.confidence}`}>{item.suggestion.confidence} confidence</span><div><strong>Suggested category: {item.suggestion.category}</strong><p>{item.suggestion.reason}</p></div></div>}
        {displayedEntry ? <dl className="review-facts"><div><dt>Description</dt><dd>{displayedEntry.description}</dd></div><div><dt>Date</dt><dd>{displayedEntry.date}</dd></div><div><dt>Amount</dt><dd className={signedAmount(displayedEntry) < 0 ? "negative" : ""}>{money(signedAmount(displayedEntry))}</dd></div><div><dt>Account</dt><dd>{displayedEntry.account}</dd></div><div><dt>Type</dt><dd>{kindLabel(displayedEntry.kind)}</dd></div><div><dt>Category</dt><dd>{supportsBudgetCategory(displayedEntry.kind) ? displayedEntry.category ?? "Uncategorized" : "Not applicable"}</dd></div><div><dt>Source / status</dt><dd>{kindLabel(displayedEntry.source)} · {displayedEntry.pending ? "Pending" : kindLabel(displayedEntry.status)}{isRemoval && " · Excluded from balances"}</dd></div></dl> : <p className="review-missing">{isRemoval ? "Open Accounts → Investigate difference for the affected account to check the original entry and any replacement." : missingEntryDetails}</p>}
      </div>
      <div className="review-item-actions">
        {isRemoval && (displayedEntry ? <button className="primary-button" disabled={busy} onClick={() => setInvestigatingAccountId(displayedEntry.accountId)}>Investigate removal</button> : <a className="primary-button" href="/#accounts">Open Accounts</a>)}
        {transaction && item.kind === "provider_transfer" && transaction.kind === "transfer_out" && <button className="primary-button" disabled={busy} onClick={() => onRecordPayment(transaction)}>Record card payment</button>}
        {!isRemoval && transaction?.source === "plaid" && <button className="secondary-button" disabled={busy} onClick={() => void ignoreHistorical(item.id)}>Already represented — ignore</button>}
        {!isRemoval && transaction && <button className={item.suggestion ? "primary-button" : "secondary-button"} disabled={busy} onClick={() => onEdit(transaction, item.suggestion)}>{item.suggestion ? "Review suggestion" : `Edit ${entryNoun}`}</button>}
        <button className="secondary-button" disabled={busy} onClick={() => void resolve(item.id)}>{isRemoval ? "Accept removal" : "Mark reviewed"}</button>
      </div>
    </article>;
  })}
    {!!visibleRefunds.length && <section aria-label="Refunds to review"><h3>Refunds to review</h3><p className="field-help">These credits already reduce card debt. Match the original purchases to correct their coverage history and confirm which category funding is available. Dining benefit credits do not need matching.</p>{visibleRefunds.map(refund => <article className="review-item" key={refund.id}><div className="review-item-content"><strong>{refund.description}</strong><p>{refund.account} · {refund.date} · {money(refund.remaining)} unmatched</p></div><div className="review-item-actions"><button className="secondary-button" onClick={() => { const entry = dashboard.activity.find(transaction => transaction.id === refund.id); if (entry) onEdit(entry); }}>Match refund</button></div></article>)}</section>}
    {!!visibleObligations.length && <section aria-label="Suggested obligation matches"><h3>Suggested obligation matches</h3>{visibleObligations.map(obligation => <article className="review-item" key={obligation.id}><div className="review-item-content"><strong>{obligation.name}</strong><p>{obligation.suggestion!.description} · {obligation.suggestion!.account} · {obligation.suggestion!.date} · {money(obligation.suggestion!.amount)}</p></div><div className="review-item-actions"><button className="secondary-button" onClick={() => onMatchObligation(obligation)}>Review suggested charge</button></div></article>)}</section>}
    {!visible.length && !visibleRefunds.length && !visibleObligations.length && <p className="empty-state">{openReviewCount(dashboard) ? "No matching reviews." : "Nothing needs review right now."}</p>}{confirmationDialog}
    {investigatingAccountId && <AccountReconciliationDialog accountId={investigatingAccountId} onClose={() => setInvestigatingAccountId(null)} onChanged={() => onChanged()} />}
  </div>;
}

function Accounts({ dashboard, onAction, onChanged }: { dashboard: DashboardData; onAction: (action: ActionType) => void; onChanged: (message?: string) => void }) {
  const [reconciling, setReconciling] = useState<string | null>(null), [editing, setEditing] = useState<string | null>(null), [balance, setBalance] = useState("");
  const [investigatingAccountId, setInvestigatingAccountId] = useState<string | null>(null);
  const [search, setSearch] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const { confirm, dialog: confirmationDialog } = useConfirmDialog();
  const visible = dashboard.managedAccounts.filter(account => (account.name + " " + account.institution + " " + account.type + " " + (account.active ? "active" : "inactive")).toLowerCase().includes(search.toLowerCase())).sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
  async function removeAccount(account: DashboardData["managedAccounts"][number]) {
    if (!await confirm({ title: `Remove ${account.name}?`, message: "It will be archived from this workspace so its transaction history and audit trail remain intact.", confirmLabel: "Remove account", destructive: true })) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/accounts", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: account.id }) });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error ?? "Could not remove account.");
      onChanged("Account removed from this workspace");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Connection failed."); } finally { setBusy(false); }
  }
  async function restoreAccount(account: DashboardData["managedAccounts"][number]) {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/accounts", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: account.id, active: true }) });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error ?? "Could not restore account.");
      onChanged("Account restored");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Connection failed."); } finally { setBusy(false); }
  }
  return <>
    <div className="view-heading"><label className="table-search"><span className="sr-only">Search accounts</span><input type="search" placeholder="Find an account or bank…" value={search} onChange={event => setSearch(event.target.value)} /></label><button className="primary-button" onClick={() => onAction("account")}>＋ Add account</button></div>
    <p className="field-help account-management-note">Edit account details without changing its ledger. Removed accounts remain visible as inactive and can be restored.</p>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="account-grid">{visible.map(account => {
      const target = account.type === "credit_card" ? -Math.abs(Number(balance)) : Number(balance);
      const delta = balance.trim() && Number.isFinite(target) ? target - account.ledgerBalance : null;
      return <article className="panel account-card" key={account.id}>
        {editing === account.id ? <form className="account-edit-form" onSubmit={async event => {
          event.preventDefault(); setBusy(true); setError("");
          const values = Object.fromEntries(new FormData(event.currentTarget));
          try {
            const response = await fetch("/api/accounts", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: account.id, name: values.name, institution: values.institution, type: values.type, active: account.active, syncEnabled: values.syncEnabled === "on" }) });
            const result = await response.json().catch(() => null);
            if (!response.ok) throw new Error(result?.error ?? "Could not update account.");
            setEditing(null); onChanged("Account details updated");
          } catch (failure) { setError(failure instanceof Error ? failure.message : "Connection failed."); } finally { setBusy(false); }
        }}>
          <div className="account-edit-heading"><h2>Edit account</h2><button className="text-link" type="button" disabled={busy} onClick={() => setEditing(null)}>Cancel</button></div>
          <label>Account name<input name="name" defaultValue={account.name} required maxLength={80} autoFocus /></label>
          <label>Bank or provider<input name="institution" defaultValue={account.institution} required maxLength={80} /></label>
          <Typeahead label="Account type" name="type" options={[{ value: "checking", label: "Checking" }, { value: "savings", label: "Savings" }, { value: "credit_card", label: "Credit card" }]} initialValue={account.type} />
          <label className="toggle-field"><input name="syncEnabled" type="checkbox" defaultChecked={account.syncEnabled} /> Enable automatic sync for this account</label>
          <div className="section-actions"><button className="primary-button" disabled={busy}>Save changes</button>{account.active ? <button className="secondary-button" type="button" disabled={busy} onClick={() => void removeAccount(account)}>Remove account</button> : <button className="secondary-button" type="button" disabled={busy} onClick={() => void restoreAccount(account)}>Restore account</button>}</div>
        </form> : <>
          <div className="account-card-heading"><div><div className="account-title-row"><h2>{account.name}</h2>{account.isDefaultCash && <span className="account-default-badge">Default income</span>}{!account.active && <span className="account-default-badge">Inactive</span>}</div><p className="field-help">{account.institution.replace(/\s*·\s*credit card$/i, "").trim()} · {kindLabel(account.type)} · {account.syncEnabled ? "Sync enabled" : "Manual"}</p></div><button className="icon-button account-menu-button" type="button" aria-label={"Edit " + account.name} onClick={() => { setEditing(account.id); setReconciling(null); }}>✎</button></div>
          <dl><div><dt>Ledger balance</dt><dd>{money(account.ledgerBalance)}</dd></div><div><dt>Last provider balance</dt><dd>{account.providerBalance === null ? "Not recorded" : money(account.providerBalance)}</dd></div></dl>{account.providerBalanceAt && <p className="field-help">Recorded {new Date(account.providerBalanceAt).toLocaleDateString()}</p>}
          {account.active && reconciling === account.id ? <form className="inline-form" onSubmit={async event => {
            event.preventDefault(); setBusy(true); setError("");
            try {
              const response = await fetch("/api/accounts", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: account.id, providerBalance: balance }) });
              const result = await response.json().catch(() => null);
              if (!response.ok) throw new Error(result?.error ?? "Could not reconcile account.");
              setReconciling(null); onChanged("Account reconciled");
            } catch (failure) { setError(failure instanceof Error ? failure.message : "Connection failed."); } finally { setBusy(false); }
          }}><label>{account.type === "credit_card" ? "Amount owed today (positive)" : "Provider balance today"}<input type="number" step="0.01" required value={balance} onChange={event => setBalance(event.target.value)} autoFocus disabled={busy} /></label>{delta !== null && <p className="field-help">Creates a <strong>{money(delta)}</strong> ledger adjustment. No expense or payment is created.</p>}<div className="section-actions"><button className="primary-button" disabled={busy}>Force reconcile</button><button className="secondary-button" disabled={busy} type="button" onClick={() => setReconciling(null)}>Cancel</button></div></form> : <div className="account-card-actions">{account.active ? <><button className="secondary-button" disabled={busy} onClick={() => { setInvestigatingAccountId(account.id); setReconciling(null); }}>Investigate difference</button><button className="secondary-button" disabled={busy} onClick={() => { setReconciling(account.id); setBalance(""); }}>Reconcile balance</button>{account.type !== "credit_card" && !account.isDefaultCash && <button className="text-link" disabled={busy} onClick={async () => { setBusy(true); setError(""); try { const response = await fetch("/api/accounts", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: account.id, isDefaultCash: true }) }); const result = await response.json().catch(() => null); if (!response.ok) throw new Error(result?.error ?? "Could not set the default income account."); onChanged("Default income account updated"); } catch (failure) { setError(failure instanceof Error ? failure.message : "Connection failed."); } finally { setBusy(false); } }}>Make default</button>}</> : <button className="secondary-button" disabled={busy} onClick={() => void restoreAccount(account)}>Restore account</button>}<button className="text-link" disabled={busy} onClick={() => { setEditing(account.id); setReconciling(null); }}>Edit details</button></div>}
        </>}
      </article>;
    })}</div>
    {!visible.length && <p className="empty-state">{dashboard.managedAccounts.length ? "No matching accounts." : "Add your checking, savings, or credit card accounts to get started."}</p>}{confirmationDialog}
    {investigatingAccountId && <AccountReconciliationDialog accountId={investigatingAccountId} onClose={() => setInvestigatingAccountId(null)} onChanged={onChanged} />}
    <section className="panel settings-panel"><h2>Workspace settings</h2><div className="settings-row"><div><strong>Import from Notion</strong><p className="field-help">Upload a private snapshot directly to this app. Preview before importing.</p></div><a className="secondary-button" href="/import">Import Notion</a></div><BankConnections dashboard={dashboard} onChanged={(message) => onChanged(message)} /><div className="settings-row"><span>Private session</span><button className="secondary-button" onClick={async () => { try { const response = await fetch("/api/auth/logout", { method: "POST" }); if (!response.ok) throw new Error(); window.location.assign("/login"); } catch { setError("Could not sign out. Please try again."); } }}>Sign out</button></div></section>
  </>;
}
