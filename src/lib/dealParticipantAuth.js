export function isAuthorizedDealParticipant(deal, userId, isRoutedRecipient = false) {
  if (!deal || !userId) return false;
  if (deal.buyer_id === userId || deal.broker_id === userId || isRoutedRecipient) {
    return true;
  }
  if (deal.properties?.owner_id === userId) {
    // Property ownership alone does not authorize accessing a delegated
    // operator or broker's Open Gate inbound conversation.
    if (deal.open_gate_inbound === true) return false;
    return true;
  }
  return false;
}
