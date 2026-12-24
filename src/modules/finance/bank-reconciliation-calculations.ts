export function getBankMatchDateWindow(transactionDate: Date) {
  if (!(transactionDate instanceof Date) || !Number.isFinite(transactionDate.getTime())) {
    throw new Error("Bank transaction date is invalid.");
  }
  const start = new Date(transactionDate);
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() - 3);
  const end = new Date(transactionDate);
  end.setUTCHours(23, 59, 59, 999);
  end.setUTCDate(end.getUTCDate() + 3);
  return { start, end };
}
