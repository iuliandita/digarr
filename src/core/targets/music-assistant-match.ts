/**
 * Track matching for Music Assistant. Track names come from other catalogues, so the
 * same recording is often spelled differently there: Music Assistant keeps "Live" or
 * "2008 Remaster" in a separate version field, and punctuation, accents, "&"/"and" or
 * a leading "The" vary. The artist must always match.
 */
export type MusicAssistantCandidate = {
  id: string
  name: string
  version?: string
  artists: string[]
}

/** Qualifiers that name another release of the same recording, not another arrangement. */
const SAME_SONG = /\b(remaster(ed)?|live|edit|version|mono|stereo|single|from|soundtrack)\b/i
const FEATURING = /\s*[([](feat\.?|ft\.?|featuring)\s[^)\]]*[)\]]/gi

function fold(value: string): string {
  const folded = value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['‘’`´]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()
  // Titles made of punctuation only ("?", "!!!") would otherwise all be equal.
  return folded || value.trim().toLowerCase()
}

const fullTitle = (title: string) => fold(title.replace(FEATURING, ''))

/** The title without featured artists and release qualifiers. */
export function baseTitle(title: string): string {
  return title
    .replace(FEATURING, '')
    .replace(/\s*[([][^)\]]*[)\]]/g, (group) => (SAME_SONG.test(group) ? '' : group))
    .replace(/\s+-\s+[^-]*$/, (suffix) => (SAME_SONG.test(suffix) ? '' : suffix))
    .trim()
}

const artistKey = (name: string) =>
  fold(name)
    .replace(/^the /, '')
    .replace(/ (trio|quartet|quintet|sextet|septet|octet)$/, '')

function creditsArtist(credits: string[], wanted: string): boolean {
  const key = artistKey(wanted)
  // Some catalogues join collaborators into one name ("A & B & C").
  return credits.some((credit) =>
    [credit, ...credit.split(/\s*(?:&|,|;)\s*/)].some((part) => artistKey(part) === key),
  )
}

export function matchTrack(
  candidates: MusicAssistantCandidate[],
  artistName: string,
  trackName: string,
): string | null {
  if (!artistName.trim() || !trackName.trim()) return null
  const byArtist = candidates.filter((c) => creditsArtist(c.artists, artistName))
  const titled = (c: MusicAssistantCandidate) => (c.version ? `${c.name} (${c.version})` : c.name)

  const wanted = fullTitle(trackName)
  const exact = byArtist.find((c) => fullTitle(titled(c)) === wanted)
  if (exact) return exact.id

  const base = fold(baseTitle(trackName))
  const sameSong = byArtist.filter((c) => fold(baseTitle(titled(c))) === base)
  return (sameSong.find((c) => !c.version) ?? sameSong[0])?.id ?? null
}
