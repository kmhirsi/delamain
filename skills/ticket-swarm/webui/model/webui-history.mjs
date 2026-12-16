export function roundHistory(ticketState) {
  return Array.isArray(ticketState?.history) ? ticketState.history : [];
}
