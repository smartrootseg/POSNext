// Tentative offline quotes use cached cents; ERPNext revalidates at posting.
const whole = (value, label) => {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`Invalid ${label} in the cached refund balances. Reconnect to refresh.`)
  return BigInt(value)
}
export function quoteOriginalRefund(context, amount, invoice, profile) {
  if (!context || context.version !== 1 || context.invoice !== invoice || context.profile !== profile) {
    throw new Error("Refresh this invoice online before returning it offline.")
  }
  const total = whole(context.total, "invoice total")
  const returned = whole(context.returnedTotal, "returned total")
  const requested = whole(amount, "return amount")
  if (total === BigInt(0) || returned + requested > total) throw new Error("The refund exceeds the original invoice amount.")
  if (!context.tenders || !context.refunded || !Array.isArray(context.allowedModes)) throw new Error("Refresh the original payment balances online.")
  const rows = Object.entries(context.tenders).map(([mode, value]) => ({ mode, value: whole(value, "original tender") }))
  const paid = rows.reduce((sum, row) => sum + row.value, BigInt(0))
  if (paid > total) throw new Error("Original net payments exceed the invoice total.")
  for (const [mode, value] of Object.entries(context.refunded)) {
    if (whole(value, "previous refund") > whole(context.tenders[mode] || 0, "original tender")) throw new Error("Previous refunds exceed an original payment method.")
  }
  if (paid === BigInt(0)) return []
  const cumulative = returned + requested
  const targetTotal = (cumulative * paid * BigInt(2) + total) / (total * BigInt(2))
  for (const row of rows) {
    row.target = cumulative * row.value / total
    row.remainder = cumulative * row.value % total
  }
  let remaining = targetTotal - rows.reduce((sum, row) => sum + row.target, BigInt(0))
  rows.sort((a, b) => a.remainder !== b.remainder ? (a.remainder > b.remainder ? -1 : 1) : (a.mode < b.mode ? -1 : a.mode > b.mode ? 1 : 0))
  for (const row of rows) { if (remaining > BigInt(0)) { row.target += BigInt(1); remaining -= BigInt(1) } }
  const payments = []
  for (const row of rows) {
    const refund = row.target - whole(context.refunded[row.mode] || 0, "previous refund")
    if (refund < BigInt(0)) throw new Error("Previous refunds do not follow the original payment split. Reconnect to refresh.")
    if (refund > BigInt(0)) {
      if (!context.allowedModes.includes(row.mode)) throw new Error(`The original payment method ${row.mode} is not enabled for returns.`)
      payments.push({ mode_of_payment: row.mode, amount: Number(refund) / 100 })
    }
  }
  return payments.sort((a,b) => a.mode_of_payment < b.mode_of_payment ? -1 : a.mode_of_payment > b.mode_of_payment ? 1 : 0)
}
