import test from "node:test";
import assert from "node:assert/strict";
import { calculateObligationFunding } from "../lib/obligation-funding.ts";
import { isObligationCovered, nextOccurrence, planObligations } from "../lib/obligation-status.ts";

test("upcoming obligations allocate only each category's combined shortfall", () => {
  assert.deepEqual(calculateObligationFunding([
    { id: "one", categoryId: "utilities", name: "Power", amountCents: 7_500 },
    { id: "two", categoryId: "utilities", name: "Water", amountCents: 5_000 },
    { id: "three", categoryId: "rent", name: "Rent", amountCents: 260_000 },
  ], [
    { id: "utilities", name: "Utilities", availableCents: 4_000 },
    { id: "rent", name: "Rent", availableCents: 260_000 },
  ]).map(group => ({ category: group.category, allocationCents: group.allocationCents })), [
    { category: "Utilities", allocationCents: 8_500 },
    { category: "Rent", allocationCents: 0 },
  ]);
});

test("an overspent category is restored before its obligation is funded", () => {
  const [group] = calculateObligationFunding([{ id: "one", categoryId: "travel", name: "Hotel", amountCents: 20_000 }], [{ id: "travel", name: "Travel", availableCents: -5_000 }]);
  assert.equal(group.allocationCents, 25_000);
});

test("zero amounts skip obligations without covering their category deficits or including them in funding notes", () => {
  const groups = calculateObligationFunding([
    { id: "skip", categoryId: "room", name: "Capital One Business Steph", amountCents: 0 },
    { id: "also-skip", categoryId: "insurance", name: "Skipped policy", amountCents: 0 },
    { id: "fund", categoryId: "insurance", name: "Prudential Whole", amountCents: 10500 },
  ], [
    { id: "room", name: "Ruoom", availableCents: -16500 },
    { id: "insurance", name: "Insurance", availableCents: -2000 },
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].allocationCents, 12500);
  assert.deepEqual(groups[0].obligationIds, ["fund"]);
  assert.deepEqual(groups[0].obligationNames, ["Prudential Whole"]);
  assert.deepEqual(calculateObligationFunding([{ id: "skip", categoryId: "room", name: "Skip", amountCents: 0 }], [{ id: "room", name: "Ruoom", availableCents: -16500 }]), []);
});

test("matching past payments cover obligations without manual cleanup", () => {
  const obligation = { name: "Hyatt Payment", amountCents: 19_000, dueDate: "2026-09-05", accountId: "card" };
  assert.equal(isObligationCovered(obligation, [{ description: "Hyatt Payment", amountCents: 19_000, effectiveDate: "2026-09-07", fromAccountId: "cash", toAccountId: "card" }], "2026-09-09"), true);
  assert.equal(isObligationCovered(obligation, [{ description: "Other payment", amountCents: 19_000, effectiveDate: "2026-09-07", fromAccountId: "cash", toAccountId: "card" }], "2026-09-09"), false);
});

test("recurring obligations learn posted charge timing and amount from history", () => {
  const obligation = { id: "hyatt", name: "Hyatt Payment", amountCents: 19_000, dueDate: "2026-09-05", accountId: "sofi", cadence: "Monthly" };
  const candidates = [
    { id: "aug", type: "payment", description: "Autopay Hyatt", amountCents: 18_500, effectiveDate: "2026-08-07", fromAccountId: "sofi", toAccountId: "hyatt-card" },
    { id: "sep", type: "payment", description: "Autopay Hyatt", amountCents: 19_500, effectiveDate: "2026-09-07", fromAccountId: "sofi", toAccountId: "hyatt-card" },
  ];
  const plan = planObligations([obligation], candidates, [], "2026-09-20").get("hyatt");
  assert.equal(plan.nextChargeDate, "2026-10-07");
  assert.equal(plan.expectedAmountCents, 19_500);
  assert.equal(plan.previousCharge.amountCents, 18_500);
  assert.equal(plan.covered, false);
  assert.equal(plan.amountSource, "observed");
});

test("a new recurring schedule uses its saved date even when an earlier payment was matched", () => {
  const obligation = { id: "amex", name: "Amex Blue", amountCents: 160_000, dueDate: "2026-11-18", accountId: "cash", cadence: "Monthly" };
  const prior = { id: "oct", type: "transaction", description: "Amex Blue", amountCents: 158_100, effectiveDate: "2026-10-15", accountId: "cash" };
  const plan = planObligations([obligation], [prior], [], "2026-11-06").get("amex");
  assert.equal(plan.nextChargeDate, "2026-11-18");
  assert.equal(plan.expectedAmountCents, 158_100);
});

test("an unmatched recurring bill stays due within the current pay window after its scheduled date", () => {
  const bill = { id: "bill", name: "Internet", amountCents: 10000, dueDate: "2026-11-02", accountId: "cash", cadence: "Monthly" };
  const matched = { id: "charge", type: "transaction", description: "Internet", amountCents: 10000, effectiveDate: "2026-11-02", accountId: "cash" };
  assert.equal(planObligations([bill], [], [], "2026-11-06", "2026-10-29").get("bill").nextChargeDate, "2026-11-02");
  assert.equal(planObligations([bill], [matched], [], "2026-11-06", "2026-10-29").get("bill").nextChargeDate, "2026-12-02");
});

test("uncertain amount changes require confirmation and dismissals persist", () => {
  const obligation = { id: "hyatt", name: "Hyatt Payment", amountCents: 19_000, dueDate: "2026-09-05", accountId: "sofi", cadence: "Monthly" };
  const candidate = { id: "sep", type: "transaction", description: "Hyatt credit card", amountCents: 24_000, effectiveDate: "2026-09-07", accountId: "sofi" };
  const pending = planObligations([obligation], [candidate], [], "2026-09-20").get("hyatt");
  assert.equal(pending.lastCharge, null);
  assert.equal(pending.suggestion.id, "sep");
  assert.equal(planObligations([obligation], [candidate], [{ obligationId: "hyatt", candidateType: "transaction", candidateId: "sep", status: "confirmed" }], "2026-09-20").get("hyatt").expectedAmountCents, 24_000);
  assert.equal(planObligations([obligation], [candidate], [{ obligationId: "hyatt", candidateType: "transaction", candidateId: "sep", status: "dismissed" }], "2026-09-20").get("hyatt").suggestion, null);
});

test("an exact categorized withdrawal clears the paid cycle despite a different bank description", () => {
  const bill = { id: "rent", name: "Rent", categoryId: "rent", amountCents: 260_000, dueDate: "2026-11-28", accountId: "cash", cadence: "Monthly" };
  const charge = { id: "charge", type: "transaction", kind: "expense", categoryId: "rent", description: "ACH withdrawal", amountCents: 260_000, effectiveDate: "2026-11-28", accountId: "cash" };
  const plan = (candidates, decisions = [], obligation = bill) => planObligations([obligation], candidates, decisions, "2026-12-01", "2026-11-25").get("rent");

  assert.equal(plan([charge]).nextChargeDate, "2026-12-28");
  assert.equal(plan([charge], [], { ...bill, cadence: null }).covered, true);
  assert.equal(plan([{ ...charge, categoryId: "other" }]).nextChargeDate, "2026-11-28");
  assert.equal(plan([{ ...charge, id: "duplicate" }, charge]).nextChargeDate, "2026-11-28");
  assert.equal(plan([charge], [{ obligationId: "rent", candidateType: "transaction", candidateId: "charge", status: "dismissed" }]).nextChargeDate, "2026-11-28");
});

test("suggested confirmations prefer expenses in the obligation category or still in review", () => {
  const obligation = { id: "hyatt", name: "Hyatt Payment", amountCents: 19000, dueDate: "2026-09-05", accountId: "cash", categoryId: "fees" };
  const expected = { id: "expected", type: "transaction", kind: "expense", categoryId: "fees", description: "Hyatt credit card", amountCents: 24000, effectiveDate: "2026-09-06", accountId: "cash" };
  const outside = { ...expected, id: "outside", categoryId: "travel", effectiveDate: "2026-09-07" };
  const suggestion = candidates => planObligations([obligation], candidates, [], "2026-09-10").get("hyatt").suggestion?.id;
  assert.equal(suggestion([expected, outside]), "expected");
  assert.equal(suggestion([expected, { ...outside, needsReview: true }]), "outside");
  assert.equal(suggestion([expected, { ...outside, categoryId: null }]), "outside");
  assert.equal(suggestion([expected, { ...outside, kind: "transfer_out", categoryId: null }]), "expected");
});

test("one charge cannot satisfy two obligations and duplicate cycle charges require review", () => {
  const base = { amountCents: 19_000, dueDate: "2026-09-05", accountId: "sofi", cadence: "Monthly" };
  const charge = { id: "sep", type: "transaction", description: "Hyatt credit card", amountCents: 19_000, effectiveDate: "2026-09-07", accountId: "sofi" };
  const competing = planObligations([{ ...base, id: "a", name: "Hyatt Payment" }, { ...base, id: "b", name: "Hyatt Card" }], [charge], [], "2026-09-20");
  assert.equal(competing.get("a").lastCharge, null);
  assert.equal(competing.get("b").lastCharge, null);
  assert.ok(competing.get("a").suggestion);
  const duplicate = planObligations([{ ...base, id: "a", name: "Hyatt Payment" }], [charge, { ...charge, id: "sep-2", effectiveDate: "2026-09-08" }], [], "2026-09-20").get("a");
  assert.equal(duplicate.lastCharge, null);
  assert.ok(duplicate.suggestion);
});

test("month end schedules stay at month end when needed", () => {
  assert.equal(nextOccurrence("2026-01-31", "Monthly", "2026-02-01"), "2026-02-28");
  assert.equal(nextOccurrence("2026-01-31", "Monthly", "2026-03-01"), "2026-03-31");
});

test("shared merchant names need their distinguishing word for automatic matching", () => {
  const obligations = [
    { id: "whole", name: "Prudential Whole", amountCents: 10_500, dueDate: "2026-09-15", accountId: "cash", cadence: "Monthly" },
    { id: "term", name: "Prudential Term", amountCents: 10_500, dueDate: "2026-09-15", accountId: "cash", cadence: "Monthly" },
  ];
  const candidate = { id: "charge", type: "transaction", description: "Prudential Term", amountCents: 10_500, effectiveDate: "2026-09-15", accountId: "cash" };
  const plans = planObligations(obligations, [candidate], [], "2026-09-20");
  assert.equal(plans.get("term").lastCharge.id, "charge");
  assert.equal(plans.get("whole").lastCharge, null);
});
