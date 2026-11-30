import { deleteSecure, readSecure, writeSecure } from '@/lib/secure-storage';

import type { RateCredentials } from './sources';

/**
 * Credentials of the optional rate sources in the local mode. They are the
 * user's own and stay in the device keystore (expo-secure-store); they are
 * only sent to their provider, never to our server.
 */
const KEYS = { ELTOQUE: 'rates.eltoque.token', COINGECKO: 'rates.coingecko.key' } as const;

export type CredentialSource = keyof typeof KEYS;

export async function readRateCredentials(): Promise<RateCredentials> {
  const [eltoqueToken, coingeckoKey] = await Promise.all([readSecure(KEYS.ELTOQUE), readSecure(KEYS.COINGECKO)]);
  return { eltoqueToken: eltoqueToken || null, coingeckoKey: coingeckoKey || null };
}

export const saveRateCredential = (source: CredentialSource, value: string) => writeSecure(KEYS[source], value);

export const deleteRateCredential = (source: CredentialSource) => deleteSecure(KEYS[source]);

/** The last characters only, to show which credential is saved. */
export const maskCredential = (value: string) => `•••• ${value.slice(-4)}`;
