import type { PaymentSplitItem } from '../types';

/**
 * Checks the provider-independent part of a marketplace split: every entry
 * names a submerchant and carries a positive integer minor-unit amount, and the
 * commission (if any) is a non-negative integer. Throws with a message naming
 * the bad field. Provider-specific totals are checked by the provider.
 */
export function assertSplitAmounts(split: PaymentSplitItem[], commissionMinor?: number): void {
  split.forEach((item, i) => {
    if (!item?.submerchantId) throw new Error(`split[${i}].submerchantId is required`);
    if (!Number.isSafeInteger(item.amountMinor) || item.amountMinor <= 0) {
      throw new Error(`split[${i}].amountMinor must be a positive integer in minor units, got ${item.amountMinor}`);
    }
  });
  if (commissionMinor != null && (!Number.isSafeInteger(commissionMinor) || commissionMinor < 0)) {
    throw new Error(`platformCommissionMinor must be a non-negative integer in minor units, got ${commissionMinor}`);
  }
}
