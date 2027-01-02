/** Offer amount is what the worker is paid. The customer also pays a 10% VELIO fee on top. */

export function breakdownFromSek(amountSek) {
  const workOre = Math.round(Number(amountSek) * 100);
  const feeOre = Math.round(workOre * 0.1);
  const totalOre = workOre + feeOre;
  return { workOre, feeOre, totalOre };
}

export class PayoutAmountError extends Error {
  constructor(message, reason) {
    super(message);
    this.name = "PayoutAmountError";
    this.reason = reason;
  }
}

/**
 * The worker is paid exactly the stored job amount (workOre), never a percentage of the
 * charge. If workOre is missing or larger than what was charged we refuse to guess and
 * throw, so the caller marks the payout failed and raises an alert for a human.
 */
export function payoutAmountOre(job, chargedOre) {
  const workOre = Number(job?.workOre);
  const charged = Number(chargedOre);
  if (!Number.isInteger(workOre) || workOre <= 0) {
    throw new PayoutAmountError("Uppdraget saknar giltigt utbetalningsbelopp (workOre)", "missing_work_amount");
  }
  if (!Number.isFinite(charged) || charged <= 0) {
    throw new PayoutAmountError("Betalningen saknar debiterat belopp", "missing_charge_amount");
  }
  if (workOre > charged) {
    throw new PayoutAmountError("Utbetalningen är större än det kunden betalade", "work_exceeds_charge");
  }
  return workOre;
}

/**
 * Worker's part of a refunded amount, pro rata on the job's own work/total split.
 * Used to size Transfer reversals. Never exceeds the job's workOre.
 */
export function workerPartOfRefundOre(refundOre, job) {
  const refund = Math.max(0, Math.round(Number(refundOre) || 0));
  const workOre = Number(job?.workOre) || 0;
  const totalOre = Number(job?.amountOre) || 0;
  if (!refund || workOre <= 0 || totalOre <= 0) return 0;
  return Math.min(workOre, Math.round((refund * workOre) / totalOre));
}
