// Keep the current customer balance separate from the historical shift credit.
export function remainingShiftBalance(invoice, transactions = []) {
	if (invoice.is_return) return 0;
	const current = invoice.remaining_outstanding_amount;
	if (current !== null && current !== undefined && current !== "" && Number.isFinite(Number(current))) {
		return Math.max(0, Number(current));
	}
	// Older cached responses lack the current balance: apply only linked credit
	// reversals, never paid refunds, unrelated returns or negative credit notes.
	const name = invoice.sales_invoice || invoice.pos_invoice;
	const credit = Number(invoice.outstanding_amount || 0);
	const reversed = name ? transactions.filter(row => row.is_return && row.return_against === name)
		.reduce((sum, row) => sum + Math.min(0, Number(row.outstanding_amount || 0)), 0) : 0;
	return Math.max(0, credit + reversed);
}
export const closingPreviewKey = (user, profile, openingShift) =>
	JSON.stringify(["pos-closing-preview-v1", user, profile, openingShift]);
