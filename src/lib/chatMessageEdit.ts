export const LONG_PRESS_DURATION_MS = 420;

export function canSaveEditedMessage(text: string, hasAttachments = false): boolean {
  return text.trim().length > 0 || hasAttachments;
}

export function sliceConversationForEdit<T>(messages: readonly T[], editIndex: number): T[] {
  if (!Array.isArray(messages) || editIndex <= 0) return [];
  if (editIndex >= messages.length) return [...messages];
  return messages.slice(0, editIndex);
}
