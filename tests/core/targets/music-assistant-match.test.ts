import { describe, expect, it } from 'vitest'
import { baseTitle, matchTrack } from '@/core/targets/music-assistant-match'

const one = (name: string, artists: string[], version = '') => [
  { id: 'hit', name, artists, version },
]

describe('matchTrack', () => {
  it.each([
    ['Pretenders', "I'll Stand by You", one("I'll Stand by You", ['The Pretenders'])],
    ['Hercules & Love Affair', 'Blind', one('Blind', ['Hercules And Love Affair'])],
    ['The Ahmad Jamal Trio', 'Ahmad’s Blues', one("Ahmad's Blues", ['Ahmad Jamal Trio'])],
    ['Bill Evans Trio', "'Round Midnight - Live", one("'Round Midnight", ['Bill Evans'], 'Live')],
    [
      'Kenny Loggins',
      'Footloose (From "Footloose" Soundtrack)',
      one('Footloose', ['Kenny Loggins'], 'From "Footloose" Soundtrack'),
    ],
    [
      'Dean Martin',
      'Let It Snow Let It Snow Let It Snow',
      one('Let It Snow! Let It Snow! Let It Snow!', ['Dean Martin']),
    ],
    [
      'Soweto Kinch',
      'Uncertain Steps (feat. Rhea & Illspokinn) (Bandit Mix)',
      one('Uncertain Steps', ['David Lyttle & Soweto Kinch'], 'Bandit Mix'),
    ],
    ['The Band', 'The Weight', one('The Weight', ['The Band'], 'Remastered 2000')],
    ['Susanne Sundfør', 'Undercover (Edit)', one('Undercover', ['Susanne Sundfør'])],
  ])('matches %s - %s', (artist, track, candidates) => {
    expect(matchTrack(candidates, artist, track)).toBe('hit')
  })

  it('never takes the same title by another artist', () => {
    const cover = one('If It Be Your Will', ['Leonard Cohen'])
    expect(matchTrack(cover, 'Ebba Forsberg', 'If It Be Your Will')).toBeNull()
  })

  it('does not replace a track with a remix or an instrumental', () => {
    expect(matchTrack(one('Blind', ['A'], 'Frankie Knuckles Remix'), 'A', 'Blind')).toBeNull()
    expect(matchTrack(one('Blind', ['A'], 'Instrumental'), 'A', 'Blind')).toBeNull()
  })

  it('keeps arrangement words even next to a release word', () => {
    expect(matchTrack(one('Blind', ['A'], 'Instrumental Version'), 'A', 'Blind')).toBeNull()
    expect(matchTrack(one('Blind (Instrumental Version)', ['A']), 'A', 'Blind')).toBeNull()
    expect(matchTrack(one('Song', ['A']), 'A', 'Song (Acoustic Version)')).toBeNull()
    expect(matchTrack(one('Song', ['A']), 'A', 'Song - Extended Edit')).toBeNull()
    expect(matchTrack(one('Song', ['A'], 'Karaoke Version'), 'A', 'Song')).toBeNull()
    expect(matchTrack(one('Song', ['A'], 'Demo'), 'A', 'Song')).toBeNull()
    expect(baseTitle('Blind (Instrumental Version)')).toBe('Blind (Instrumental Version)')
  })

  it('still treats a re-release of the same recording as the same song', () => {
    expect(matchTrack(one('Song', ['A'], 'Radio Edit'), 'A', 'Song')).toBe('hit')
    expect(matchTrack(one('Song', ['A'], '2011 Stereo Mix'), 'A', 'Song')).toBe('hit')
    expect(matchTrack(one('Song', ['A'], 'Remastered Mix'), 'A', 'Song')).toBe('hit')
    expect(matchTrack(one('Song', ['A'], 'Album Version'), 'A', 'Song')).toBe('hit')
  })

  it('does not match an artist name that is only the start of a comma-joined credit', () => {
    expect(matchTrack(one('Song', ['Tyler, The Creator']), 'Tyler', 'Song')).toBeNull()
    expect(matchTrack(one('Song', ['Tyler, The Creator']), 'Tyler, The Creator', 'Song')).toBe(
      'hit',
    )
  })

  it('does not split the wanted name', () => {
    expect(matchTrack(one('Song', ['Simon']), 'Simon & Garfunkel', 'Song')).toBeNull()
  })

  it('keeps parts of a title that are not release qualifiers', () => {
    expect(matchTrack(one('Track A - Group Dancers', ['A']), 'A', 'Track A - Solo')).toBeNull()
    expect(baseTitle('(I Can’t Get No) Satisfaction')).toBe('(I Can’t Get No) Satisfaction')
  })

  it('prefers the plain release over another version', () => {
    const candidates = [
      { id: 'live', name: 'Song', version: 'Live', artists: ['A'] },
      { id: 'plain', name: 'Song', artists: ['A'] },
    ]
    expect(matchTrack(candidates, 'A', 'Song')).toBe('plain')
  })
})
