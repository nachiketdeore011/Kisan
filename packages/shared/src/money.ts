/**
 * Formats an integer amount in paise (1 INR = 100 paise) into an INR display string.
 */
export function formatInr(amountInPaise: number): string {
  if (!Number.isInteger(amountInPaise)) {
    throw new RangeError(`Expected integer paise value, received ${amountInPaise}`);
  }

  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: amountInPaise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amountInPaise / 100);
}

/**
 * Converts a rupee amount (up to 2 decimal places) into exact integer paise.
 */
export function rupeesToPaise(rupees: number): number {
  if (!Number.isFinite(rupees) || rupees < 0) {
    throw new RangeError(`Expected non-negative finite rupee value, received ${rupees}`);
  }

  return Math.round(rupees * 100);
}
