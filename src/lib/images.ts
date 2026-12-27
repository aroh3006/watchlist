/**
 * First usable image URL from a preference-ordered list, or null when none
 * has one. Used for episode art: the episode still, then the show backdrop,
 * then the show poster. A null result lets the caller show its placeholder.
 */
export function firstImage(...sources: (string | null | undefined)[]): string | null {
  for (const s of sources) {
    if (s && s.trim() !== "") return s;
  }
  return null;
}
