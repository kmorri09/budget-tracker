"use client";

import { useEffect, useId, useRef, useState } from "react";
import { budgetToday } from "../../lib/budget-date";
import { canConfirmObligationExpense } from "../../lib/obligation-status";
import { money, type DashboardData, type Obligation } from "../../lib/workspace-types";
import Typeahead from "./typeahead";

export default function ObligationMatchDialog({ obligation, dashboard, onClose, onSaved }: { obligation: Obligation; dashboard?: DashboardData; onClose: () => void; onSaved: (message: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [includeOtherAccounts, setIncludeOtherAccounts] = useState(false);
  const [selected, setSelected] = useState("");
  const today = budgetToday();
  const underReview = new Set(dashboard?.reviews.map(review => review.transaction?.id));
  const choices = dashboard?.activity
    .filter(entry => entry.status === "posted" && !entry.pending && entry.date <= today
      && (includeOtherAccounts || entry.accountId === obligation.accountId)
      && canConfirmObligationExpense(obligation.categoryId, { kind: entry.kind, categoryId: entry.categoryId, needsReview: underReview.has(entry.id) }))
    .map(entry => ({ id: entry.id, type: "transaction" as const, description: entry.description, date: entry.date, amount: entry.amount, account: entry.account, source: entry.category ?? "Uncategorized" }))
    .sort((a, b) => b.date.localeCompare(a.date)) ?? [];
  const charge = dashboard ? choices.find(choice => `${choice.type}:${choice.id}` === selected) : obligation.suggestion;

  useEffect(() => {
    const node = dialog.current, previousOverflow = document.body.style.overflow;
    node?.showModal(); document.body.style.overflow = "hidden";
    return () => { node?.close(); document.body.style.overflow = previousOverflow; };
  }, []);

  async function decide(status: "confirmed" | "dismissed") {
    if (!charge) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/obligations/matches", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ obligationId: obligation.id, candidateType: charge.type, candidateId: charge.id, status }) });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error ?? "Could not save match decision.");
      onSaved(status === "confirmed" ? "Charge matched to obligation" : "Suggested charge dismissed");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Could not save match decision."); } finally { setBusy(false); }
  }

  return <dialog ref={dialog} className="entry-dialog obligation-match-dialog" aria-labelledby={titleId} onCancel={event => { if (busy) event.preventDefault(); else onClose(); }}>
    <div className="modal-top"><div><p className="eyebrow">Check the withdrawal</p><h2 id={titleId}>{dashboard ? "Match a charge" : "Review suggested charge"}</h2></div><button type="button" className="close-button" aria-label="Close charge review" disabled={busy} onClick={onClose}>×</button></div>
    {dashboard && <fieldset disabled={busy}>
      <p className="field-help">Choose a posted expense for <strong>{obligation.name}</strong> in {obligation.category}, or one that still needs categorization or review.</p>
      <label className="toggle-field"><input type="checkbox" checked={includeOtherAccounts} onChange={event => { setIncludeOtherAccounts(event.target.checked); setSelected(""); }} /> Include other accounts</label>
      <Typeahead key={String(includeOtherAccounts)} label="Matching charge" value={selected} onChange={setSelected} options={choices.map(choice => ({ value: `${choice.type}:${choice.id}`, label: `${choice.date} · ${money(choice.amount)} · ${choice.description} · ${choice.account} · ${choice.source}` }))} placeholder="Search by description, date, or amount" required={false} />
    </fieldset>}
    {charge && <><p className="field-help">Is this withdrawal the payment for <strong>{obligation.name}</strong>? Confirming will use its date and amount when estimating the next charge.</p>
      <dl className="review-facts obligation-match-facts">
        <div><dt>Charge description</dt><dd>{charge.description}</dd></div>
        <div><dt>Withdrawal date</dt><dd>{charge.date}</dd></div>
        <div><dt>Exact amount</dt><dd>{money(charge.amount)}</dd></div>
        <div><dt>Account</dt><dd>{charge.account}</dd></div>
        <div><dt>{dashboard && charge.type === "transaction" ? "Category" : "Source"}</dt><dd>{charge.source}</dd></div>
      </dl>
      <div className="obligation-match-plan"><strong>Planned obligation</strong><span>{obligation.name} · {money(obligation.amount)} · due {obligation.dueDate}</span></div>
    </>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="form-footer">{!dashboard && <button type="button" className="secondary-button" disabled={busy || !charge} onClick={() => void decide("dismissed")}>Not this charge</button>}<button type="button" className="secondary-button" disabled={busy} autoFocus={!dashboard} onClick={onClose}>Cancel</button><button type="button" className="primary-button" disabled={busy || !charge} onClick={() => void decide("confirmed")}>{busy ? "Saving…" : "Confirm match"}</button></div>
  </dialog>;
}
