export type SessionMode = 'firebase' | 'local' | 'unavailable';

export interface VendorIdentity {
  email?: string | null;
  emailVerified?: boolean;
}

export interface AccessConfig {
  allowed: ReadonlySet<string>;
  openToAnyone: boolean;
}

export function sessionMode(hasServiceAccount: boolean, dev: boolean): SessionMode {
  if (hasServiceAccount) return 'firebase';
  return dev ? 'local' : 'unavailable';
}

export function parseAllowedEmails(raw: string | null | undefined): Set<string> {
  const emails = (raw ?? '')
    .split(/[\s,;]+/)
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.includes('@'));
  return new Set(emails);
}

export function accessConfig(raw: string | null | undefined, dev: boolean, mock: boolean): AccessConfig {
  const allowed = parseAllowedEmails(raw);
  return { allowed, openToAnyone: allowed.size === 0 && dev && mock };
}

export function isAllowedVendor(identity: VendorIdentity, config: AccessConfig): boolean {
  if (config.openToAnyone) return true;
  if (identity.emailVerified !== true || typeof identity.email !== 'string') return false;
  return config.allowed.has(identity.email.trim().toLowerCase());
}
