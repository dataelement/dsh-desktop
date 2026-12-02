/** Same acceptance rule as electron-updater 6.8.9's Windows verifier. */
import { parseDn } from 'builder-util-runtime'

export function releasePublisherAcceptsSignature(status, subject, publisher) {
  if (status !== 0 || typeof subject !== 'string' || subject.length === 0 || typeof publisher !== 'string' || publisher.length === 0) return false
  const actual = parseDn(subject)
  const expected = parseDn(publisher)
  if (expected.size > 0) return [...expected.keys()].every(key => expected.get(key) === actual.get(key))
  return publisher === actual.get('CN')
}
