const path = require('node:path').posix

/** Resolve package metadata with Node's ancestor node_modules search, independent of hoisting. */
function resolvePackagePath(packages, parent, request) {
  let directory = parent
  while (directory === 'app.asar' || directory.startsWith('app.asar/')) {
    if (path.basename(directory) !== 'node_modules') {
      const candidate = directory + '/node_modules/' + request
      if (packages.has(candidate)) return candidate
    }
    if (directory === 'app.asar') break
    directory = path.dirname(directory)
  }
  return undefined
}

/** Lock/source package occurrences become exact identity+dependency profiles, not fixed install paths. */
function buildPackageGraph(entries, requiredPaths) {
  const packages = new Map(Object.entries(entries))
  const profiles = {}
  for (const [directory, metadata] of packages) {
    const dependencies = { ...metadata.dependencies }
    for (const [name, version] of Object.entries(metadata.peerDependencies ?? {})) {
      if (name.startsWith('@deepseek-ai/') && !metadata.peerDependenciesMeta?.[name]?.optional) dependencies[name] = version
    }
    const edges = []
    for (const request of Object.keys(dependencies).sort()) {
      if (Object.hasOwn(metadata.optionalDependencies ?? {}, request)) continue
      const resolved = resolvePackagePath(packages, directory, request)
      if (!resolved) throw new Error('Locked runtime dependency is missing: ' + request + '; parent: ' + directory)
      const dependency = packages.get(resolved)
      edges.push({ request, name: dependency.name, version: dependency.version })
    }
    const identity = metadata.name + '@' + metadata.version
    const candidates = profiles[identity] ??= []
    if (!candidates.some(candidate => JSON.stringify(candidate) === JSON.stringify(edges))) candidates.push(edges)
  }
  const required = [...new Set(Object.keys(requiredPaths).map(directory => {
    const metadata = packages.get(directory)
    if (!metadata) throw new Error('Required locked runtime package is missing: ' + directory)
    return metadata.name + '@' + metadata.version
  }))].sort()
  return { profiles, required }
}

/** Every installed parent must resolve each required edge to a locked exact identity. */
function verifyPackageGraph(packages, graph) {
  const paths = new Map(packages.map(pkg => [pkg.path, pkg]))
  const identities = new Set(packages.map(pkg => pkg.name + '@' + pkg.version))
  for (const identity of graph.required) {
    if (!identities.has(identity)) throw new Error('Missing locked production package identity: ' + identity)
  }
  for (const pkg of packages) {
    const identity = pkg.name + '@' + pkg.version
    const candidates = graph.profiles[identity]
    if (!candidates) throw new Error('Runtime package version is not locked: ' + identity + '; path: ' + pkg.path)
    const failures = candidates.map(edges => edges.flatMap(edge => {
      const resolved = resolvePackagePath(paths, pkg.path, edge.request)
      const actual = paths.get(resolved)
      return actual?.name === edge.name && actual.version === edge.version ? []
        : [edge.request + ': expected ' + edge.name + '@' + edge.version + ', got ' + (actual ? actual.name + '@' + actual.version : 'missing')]
    }))
    if (!failures.some(failure => failure.length === 0)) {
      throw new Error('Runtime dependency resolution mismatch; parent: ' + pkg.path + ' (' + identity + '); ' + failures.map(failure => failure.join('; ')).join(' OR '))
    }
  }
}

module.exports = { resolvePackagePath, buildPackageGraph, verifyPackageGraph }
