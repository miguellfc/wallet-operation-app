import { authRequest } from '@/features/auth/auth-request';
import { ApiError } from '@/lib/api';
import { isLocal } from '@/lib/data-source';
import * as local from '@/lib/local-db/investments';

import type {
  InvestmentChanges,
  InvestmentCompletionInput,
  InvestmentDocument,
  InvestmentSummary,
  NewInvestment,
  NewInvestmentPayout,
} from './investment-types';

type Page<T> = { data: T[]; total: number };

const PAGE_SIZE = 200;

const MESSAGES = new Map<string | undefined, string>(Object.entries({
  INVESTMENT_LOSS_EXCEEDS_AMOUNT: 'La pérdida no puede ser mayor que lo invertido.',
  INVESTMENT_RETURN_MISMATCH: 'El reparto debe sumar exactamente lo que falta por volver.',
  INVESTMENT_PAYOUT_EXCEEDS_TOTAL: 'Con este cobro se superaría el total esperado. Registra el extra al completarla.',
  INVESTMENT_PAYOUT_NOT_LAST: 'Solo se puede eliminar el último cobro registrado.',
  INVESTMENT_HAS_PAYOUTS: 'Esta inversión ya tiene cobros, así que no se puede cambiar el importe ni la billetera.',
  INVESTMENT_TOTAL_BELOW_RECEIVED: 'El total no puede ser menor que lo que ya has cobrado.',
  INVESTMENT_RETURN_DUPLICATED: 'Cada billetera solo puede aparecer una vez en el reparto.',
  INVESTMENT_RETURN_TOO_SMALL:
    'Un importe del reparto es demasiado pequeño para la moneda de su billetera. Súbelo o elige otra billetera.',
  INVESTMENT_DATE_INVALID: 'Revisa las fechas: no pueden ser anteriores al inicio ni el inicio posterior a un cobro.',
  INVESTMENT_COMPLETED: 'Esta inversión ya está completada y no se puede cambiar.',
  INVESTMENT_WALLET_DELETED: 'La billetera de origen ya no existe, así que no se puede hacer ese cambio.',
  INVESTMENT_CHANGED: 'La inversión ha cambiado mientras se guardaba. Vuelve a intentarlo.',
  INSUFFICIENT_BALANCE: 'La billetera no tiene saldo suficiente para invertir ese importe.',
  AMOUNT_DECIMALS_EXCEEDED: 'Un importe tiene más decimales de los que admite su moneda.',
  LOCAL_DATA_CHANGED: 'Los datos han cambiado mientras se guardaba. Vuelve a intentarlo.',
}));

export async function loadInvestments(): Promise<InvestmentDocument[]> {
  if (isLocal) return local.listOpenInvestments();
  const investments: InvestmentDocument[] = [];
  for (let page = 1; ; page++) {
    const result = await authRequest<Page<InvestmentDocument>>('/investments/search', {
      method: 'POST',
      body: { sort: { date: -1 }, size: PAGE_SIZE, page },
    });
    investments.push(...result.data);
    if (result.data.length < PAGE_SIZE || investments.length >= result.total) return investments;
  }
}

export async function loadInvestmentSummary(): Promise<InvestmentSummary> {
  if (isLocal) return local.localInvestmentSummary();
  return authRequest<InvestmentSummary>('/investments/summary');
}

export async function loadInvestment(id: string) {
  if (isLocal) return local.getInvestment(id);
  return authRequest<InvestmentDocument>(`/investments/${id}`);
}

export async function createInvestment(input: NewInvestment) {
  if (isLocal) return local.createInvestment(input);
  return authRequest<{ _id: string }>('/investments', { method: 'POST', body: input });
}

export async function updateInvestment(id: string, changes: InvestmentChanges) {
  if (isLocal) return local.updateInvestment(id, changes);
  return authRequest<{ _id: string }>(`/investments/${id}`, { method: 'PATCH', body: changes });
}

export async function deleteInvestment(id: string) {
  if (isLocal) return local.deleteInvestment(id);
  await authRequest<unknown>(`/investments/${id}`, { method: 'DELETE' });
}

export async function completeInvestment(id: string, input: InvestmentCompletionInput) {
  if (isLocal) return local.completeInvestment(id, input);
  return authRequest<InvestmentDocument>(`/investments/${id}/complete`, { method: 'POST', body: input });
}

export async function addInvestmentPayout(id: string, input: NewInvestmentPayout) {
  if (isLocal) return local.addInvestmentPayout(id, input);
  return authRequest<InvestmentDocument>(`/investments/${id}/payouts`, { method: 'POST', body: input });
}

export async function deleteInvestmentPayout(id: string, payoutId: string) {
  if (isLocal) return local.deleteInvestmentPayout(id, payoutId);
  return authRequest<InvestmentDocument>(`/investments/${id}/payouts/${payoutId}`, { method: 'DELETE' });
}

const FAILURES = {
  save: 'No se pudo guardar la inversión. Vuelve a intentarlo.',
  delete: 'No se pudo eliminar la inversión. Vuelve a intentarlo.',
  complete: 'No se pudo completar la inversión. Vuelve a intentarlo.',
  payout: 'No se pudo registrar el cobro. Vuelve a intentarlo.',
  deletePayout: 'No se pudo eliminar el cobro. Vuelve a intentarlo.',
};

const CONNECTION_ERROR = 'No se pudo conectar con el servidor. Revisa tu conexión y vuelve a intentarlo.';

export function investmentErrorMessage(error: unknown, action: keyof typeof FAILURES = 'save') {
  if (!(error instanceof ApiError)) {
    if (!isLocal) return CONNECTION_ERROR;
    console.error(error);
    return FAILURES[action];
  }
  const message = MESSAGES.get(error.reference);
  if (message) return message;
  if (error.status === 404) return 'La billetera o la inversión ya no existe.';
  if (error.status === 400) return 'Revisa los datos y vuelve a intentarlo.';
  return FAILURES[action];
}
