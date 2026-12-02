import { useEffect, useState } from 'react';

import { loadRateSources, type SourceQuote } from '@/features/currencies/exchange-api';

/**
 * The automatic sources of a currency against the user's, with their current
 * rate. `null` while loading (or without a currency); an empty list means the
 * currency can only have a manual rate.
 */
export function useRateSources(code: string | null | undefined) {
  const [state, setState] = useState<{ code: string; sources: SourceQuote[] } | null>(null);

  useEffect(() => {
    if (!code) return;
    let active = true;
    loadRateSources(code)
      .catch(() => [])
      .then(sources => {
        if (active) setState({ code, sources });
      });
    return () => {
      active = false;
    };
  }, [code]);

  return code && state?.code === code ? state.sources : null;
}
