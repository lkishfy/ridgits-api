import { describe, expect, it } from 'vitest'
import { publicProfileFieldsFromUser } from './profile-public-sync'

describe('publicProfileFieldsFromUser', () => {
  it('copies only safe public fields', () => {
    const fields = publicProfileFieldsFromUser({
      name: 'Alex',
      location: 'Brooklyn, NY',
      locationCity: 'Brooklyn',
      locationStateCode: 'NY',
      age: 28,
      image: 'https://cdn.example.com/a.jpg',
      about: 'Hello',
      interests: ['hiking'],
      aspirations: 'Build things',
      additionalImages: ['https://cdn.example.com/b.jpg'],
      socialHandle: '@secret',
      coordinates: { lat: 1, lng: 2 },
      subscriptionTier: 'plus',
    })

    expect(fields).toMatchObject({
      name: 'Alex',
      location: 'Brooklyn, NY',
      about: 'Hello',
      interests: ['hiking'],
    })
    expect(fields).not.toHaveProperty('socialHandle')
    expect(fields).not.toHaveProperty('coordinates')
    expect(fields).not.toHaveProperty('subscriptionTier')
    expect(fields).toHaveProperty('updatedAt')
  })

  it('rejects non-https profile images', () => {
    expect(() =>
      publicProfileFieldsFromUser({
        name: 'Alex',
        image: 'http://insecure.example.com/a.jpg',
      }),
    ).toThrow(/https/i)
  })
})
