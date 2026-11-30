import { useState } from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BackHeader } from '@/components/settings/back-header';
import { Button } from '@/components/ui/button';
import { showConfirm } from '@/components/ui/confirm-dialog';
import { Reveal } from '@/components/ui/reveal';
import { ScreenBackground } from '@/components/ui/screen-background';
import { RevealScrollView } from '@/components/ui/scroll-reveal';
import { Skeleton, SkeletonRows } from '@/components/ui/skeleton';
import { Stagger } from '@/components/ui/stagger';
import { TextField } from '@/components/ui/text-field';
import { syncExchangeRates } from '@/features/currencies/exchange-api';
import { useThemeName } from '@/features/theme/theme-store';
import { ApiError } from '@/lib/api';
import {
  deleteRateCredential,
  maskCredential,
  readRateCredentials,
  saveRateCredential,
  type CredentialSource,
} from '@/lib/rates/credentials';
import { RATE_SOURCE_LABEL, testCredential } from '@/lib/rates/sources';
import { useApiData } from '@/lib/use-api-data';
import { colors, layout, radius, spacing, themedStyles, typography } from '@/theme';

const GLOWS = [
  { left: '84%', top: '18%' },
  { left: '8%', top: '48%' },
  { left: '80%', top: '76%' },
] as const;

type SourceInfo = { field: string; detail: string; howTo: string };

const INFO: Record<CredentialSource, SourceInfo> = {
  ELTOQUE: {
    field: 'Token de elTOQUE',
    detail: 'Tasa del mercado informal cubano (CUP y MLC frente a USD, EUR, USDT, BTC y TRX).',
    howTo: 'Solicita un token gratuito en tasas-token.eltoque.com.',
  },
  COINGECKO: {
    field: 'Clave de CoinGecko',
    detail: 'Precio de las criptomonedas (BTC, ETH, USDT, USDC, EURC, BNB, SOL, XRP, DOGE y TRX).',
    howTo: 'Crea una clave Demo gratuita en coingecko.com/en/api.',
  },
};

function testErrorMessage(source: CredentialSource, error: unknown) {
  const name = RATE_SOURCE_LABEL[source];
  if (error instanceof ApiError && [401, 403, 422].includes(error.status)) {
    return `${name} rechazó la credencial. Revísala y vuelve a intentarlo.`;
  }
  if (error instanceof ApiError && error.status === 429) return `${name} recibió demasiadas consultas. Espera un minuto.`;
  return `No se pudo conectar con ${name}. Revisa tu conexión y vuelve a intentarlo.`;
}

type SourceCardProps = { source: CredentialSource; saved: string | null; onChanged: () => void };

function SourceCard({ source, saved, onChanged }: SourceCardProps) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const info = INFO[source];
  const name = RATE_SOURCE_LABEL[source];

  const activate = async () => {
    const credential = value.trim();
    if (!credential || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await testCredential(source, credential);
      await saveRateCredential(source, credential);
      setValue('');
      onChanged();
    } catch (reason) {
      setMessage({ text: testErrorMessage(source, reason), error: true });
    } finally {
      setBusy(false);
    }
  };

  const deactivate = () =>
    showConfirm({
      title: `Desactivar ${name}`,
      message: `Se borrará la credencial de este teléfono. Las tasas automáticas que usan ${name} pasarán a manual con su último valor.`,
      confirmLabel: 'Desactivar',
      onConfirm: async () => {
        await deleteRateCredential(source);
        const summary = await syncExchangeRates().catch(() => null);
        onChanged();
        if (summary?.manual) setMessage({ text: `${summary.manual} tasa(s) pasaron a manual.`, error: false });
      },
    });

  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Text style={styles.cardTitle}>{name}</Text>
        <Text style={[styles.status, saved && styles.statusOn]}>{saved ? 'Activa' : 'Inactiva'}</Text>
      </View>
      <Text style={styles.cardDetail}>{info.detail}</Text>
      {saved ? (
        <>
          <Text style={styles.saved}>Credencial guardada: {maskCredential(saved)}</Text>
          <Button label="Desactivar" variant="danger" onPress={deactivate} />
        </>
      ) : (
        <>
          <TextField
            label={info.field}
            secure
            value={value}
            onChangeText={next => {
              setValue(next);
              setMessage(null);
            }}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="Pega aquí tu credencial"
          />
          <Text style={styles.cardDetail}>{info.howTo}</Text>
          <Button label="Probar y activar" onPress={activate} loading={busy} disabled={value.trim() === ''} />
        </>
      )}
      {message && (
        <Text style={[styles.message, message.error && styles.messageError]} accessibilityLiveRegion="polite">
          {message.text}
        </Text>
      )}
    </View>
  );
}

export default function RateSourcesScreen() {
  useThemeName();
  const insets = useSafeAreaInsets();
  const { data, refresh } = useApiData(readRateCredentials);

  return (
    <ScreenBackground glows={[...GLOWS]}>
      <RevealScrollView
        keyboardAware
        contentContainerStyle={[styles.content, { paddingTop: insets.top + 18, paddingBottom: insets.bottom + spacing.xxl }]}>
        <Stagger>
          <BackHeader title="Fuentes de tasas" />
          <Text style={styles.intro}>
            Las tasas automáticas salen de estas fuentes. Las credenciales se guardan cifradas en este teléfono y solo se
            envían a su proveedor.
          </Text>
          {!data ? (
            <Skeleton>
              <SkeletonRows count={3} />
            </Skeleton>
          ) : (
            <>
              <Reveal index={0} style={styles.card}>
                <View style={styles.cardHeader}>
                  <Text style={styles.cardTitle}>{RATE_SOURCE_LABEL.CURRENCY_API}</Text>
                  <Text style={[styles.status, styles.statusOn]}>Siempre activa</Text>
                </View>
                <Text style={styles.cardDetail}>
                  Tasas oficiales de más de 160 monedas y de las principales criptomonedas. No necesita credencial.
                </Text>
              </Reveal>
              <Reveal index={1}>
                <SourceCard source="ELTOQUE" saved={data.eltoqueToken} onChanged={refresh} />
              </Reveal>
              <Reveal index={2}>
                <SourceCard source="COINGECKO" saved={data.coingeckoKey} onChanged={refresh} />
              </Reveal>
            </>
          )}
        </Stagger>
      </RevealScrollView>
    </ScreenBackground>
  );
}

const styles = themedStyles(() => ({
  content: {
    paddingHorizontal: spacing.xl,
    gap: 15,
    width: '100%',
    maxWidth: layout.maxContentWidth,
    alignSelf: 'center',
  },
  intro: { ...typography.bodyMedium, fontSize: 13, color: colors.textSecondary },
  card: {
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    padding: spacing.lg,
    gap: spacing.md,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  cardTitle: { ...typography.bodyMedium, fontFamily: typography.titleSection.fontFamily, fontSize: 16, color: colors.textPrimary },
  cardDetail: { ...typography.caption, fontSize: 12, lineHeight: 16, color: colors.textMuted },
  status: { ...typography.labelLegend, color: colors.textMuted },
  statusOn: { color: colors.textAccent },
  saved: { ...typography.bodyMedium, fontSize: 13, color: colors.textSecondary },
  message: { ...typography.bodyMedium, fontSize: 13, color: colors.textSecondary },
  messageError: { color: colors.error },
}));
