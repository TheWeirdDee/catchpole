// process.versions.node is a bare version. CI requires a stable release.
export function supportsRuntime(version: string): boolean {
  const parts = /^(\d+)\.(\d+)\.\d+$/.exec(version);
  if (!parts) return false;

  const major = Number(parts[1]);
  const minor = Number(parts[2]);
  return major > 22 || (major === 22 && minor >= 18);
}
