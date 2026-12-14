const MESSAGES = {
  PUBLICATION_IN_PROGRESS: "Another listing change is in progress. Wait for it to finish, then reopen the listing.",
  PUBLICATION_RECONCILIATION_REQUIRED: "A previous listing change paused sync. Use Retry sync in your Owner workspace, or contact ScoutIt support if it stays locked.",
  OWNER_EDIT_CONFLICT: "Someone else updated this space while you were editing. Reload to review their changes before saving again.",
  OWNER_EDIT_REVIEW_REQUIRED: "The full update is unconfirmed. Keep your draft and contact ScoutIt support before another attempt.",
  OWNER_EDIT_REFUSED: "The update was not accepted. Reopen the listing to check its current state before trying again.",
};
export function ownerEditFailureMessage(result) {
  return MESSAGES[result?.reservationPending ? "OWNER_EDIT_REVIEW_REQUIRED" : result?.code] || MESSAGES.OWNER_EDIT_REFUSED;
}
