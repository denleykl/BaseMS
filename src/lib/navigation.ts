/**
 * Full page load, for when the signed-in user or their access just changed. A client-side
 * transition would reuse pages cached for the previous state.
 */
export function reloadTo(path: string): void {
  window.location.assign(path);
}
