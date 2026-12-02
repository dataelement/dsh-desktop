export interface NativeBuildReceipt {
  schemaVersion: 1
  sourceCommit: string
  npmVersion: string
  archiveSha256: string
  sdkVersion: string
  architecture: string
  files: Record<string, string>
}

export function verifyPayload(directory: string): Promise<NativeBuildReceipt>
