/** Case, spacing, and Unicode form only; unlike library `normalizeArtistName`, keeps diacritics and suffixes. */
export const normalizeExactName = (name: string): string =>
  name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()
