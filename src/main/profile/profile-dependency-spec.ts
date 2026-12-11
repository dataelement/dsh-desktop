/** Conservative registry selections we can align without interpreting aliases, tags or local sources. */
export function isManagedRegistrySpec(spec: string): boolean {
  return spec === '*' || /^[~^]?[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u.test(spec)
}
