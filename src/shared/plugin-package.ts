const PACKAGE_NAME_PATTERN = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/iu
const CORE_PACKAGES = new Set(['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'])

/** Package identity shared by Host and Desktop recovery; paths are not names. */
export function isThirdPartyPackageName(name: string): boolean {
  return PACKAGE_NAME_PATTERN.test(name) && !name.startsWith('@deepseek-ai/') && !CORE_PACKAGES.has(name)
}
