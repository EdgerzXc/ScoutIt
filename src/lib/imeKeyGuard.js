export function shouldSubmitOnEnter(event) {
  if (!event || event.key !== "Enter") return false;
  if (event.isComposing || event.nativeEvent?.isComposing) return false;
  if (event.keyCode === 229 || event.nativeEvent?.keyCode === 229) return false;
  return true;
}
