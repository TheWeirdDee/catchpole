import { basename } from 'node:path/posix';

/** Inspect names only. Never open a potentially sensitive file. */
export function isPrivatePath(path: string): boolean {
  const normalized = path.replaceAll('\\', '/').toLowerCase();
  const name = basename(normalized);
  if (name === '.env.example') return false;
  return name === '.env' || name.startsWith('.env.') ||
    (name.startsWith('prd-') && name.endsWith('.md')) ||
    normalized.split('/').includes('.gate-zero');
}
