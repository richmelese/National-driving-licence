/**
 * Refuses to start in production with development defaults or missing secrets (§5.11).
 * In development it only warns.
 */
export function validateConfig(env: Record<string, unknown>) {
  const prod = env.NODE_ENV === 'production';
  const problems: string[] = [];
  const weak = (k: string, min = 32) => {
    const v = String(env[k] ?? '');
    if (!v || v.startsWith('change-me') || v.length < min) problems.push(`${k} must be set to a strong secret (≥ ${min} characters)`);
  };
  if (!env.DATABASE_URL) problems.push('DATABASE_URL is required');
  weak('JWT_SECRET');
  weak('FAYDA_HASH_SECRET');
  if (!/^[0-9a-f]{64}$/i.test(String(env.DATA_ENCRYPTION_KEY ?? ''))) problems.push('DATA_ENCRYPTION_KEY must be 64 hex characters (AES-256)');
  if (prod && (env.FAYDA_MODE ?? 'mock') === 'mock') problems.push('FAYDA_MODE=mock is not allowed in production');
  if (prod && !env.SIGNING_PRIVATE_KEY) problems.push('SIGNING_PRIVATE_KEY / SIGNING_PUBLIC_KEY must come from the HSM or secret store in production');
  if (problems.length) {
    if (prod) throw new Error(`Configuration is not safe for production:\n - ${problems.join('\n - ')}`);
    // eslint-disable-next-line no-console
    console.warn(`[config] Development configuration — fix before production:\n - ${problems.join('\n - ')}`);
  }
  return env;
}
