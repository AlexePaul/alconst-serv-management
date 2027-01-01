import { describe, expect, it } from 'vitest'
import { directionsHref, phoneHref } from './contact'

describe('phoneHref', () => {
  it('păstrează doar cifrele și prefixul internațional', () => {
    expect(phoneHref('0722 111-201')).toBe('tel:0722111201')
    expect(phoneHref('+40 (722) 111 201')).toBe('tel:+40722111201')
  })

  it('nu oferă apel fără un număr utilizabil', () => {
    expect(phoneHref(null)).toBeNull()
    expect(phoneHref('nu are')).toBeNull()
  })
})

describe('directionsHref', () => {
  it('codifică adresa pentru fiecare platformă', () => {
    expect(directionsHref('Str. Gării 4, Mogoșoaia')).toBe('https://www.google.com/maps/dir/?api=1&destination=Str.%20G%C4%83rii%204%2C%20Mogo%C8%99oaia')
    expect(directionsHref('Str. A & B', true)).toBe('geo:0,0?q=Str.%20A%20%26%20B')
  })

  it('nu oferă traseu fără adresă', () => {
    expect(directionsHref('  ')).toBeNull()
  })
})
