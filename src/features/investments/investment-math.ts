import type { InvestmentPayout, InvestmentValue } from './investment-types';

export type InvestmentTotals = { expectedProfit: number; variation: number; result: number; total: number };

export const MAX_INVESTMENT_AMOUNT = 1_000_000_000_000;

export const MAX_INVESTMENT_PERCENT = 1_000_000;

export const MAX_INVESTMENT_RETURNS = 50;

export const MAX_INVESTMENT_DESCRIPTION = 120;

export const amountTooLarge = (value: number) => Math.abs(value) > MAX_INVESTMENT_AMOUNT;

export const valueTooLarge = (value: InvestmentValue) =>
  Math.abs(value.value) > (value.type === 'PERCENT' ? MAX_INVESTMENT_PERCENT : MAX_INVESTMENT_AMOUNT);

export function roundInvestment(value: number, decimals: number) {
  const factor = 10 ** decimals;
  return Math.floor(value * factor + 0.5 + 1e-9) / factor;
}

export function exceedsDecimals(value: number, decimals: number) {
  const [mantissa, exponent = '0'] = String(value).split('e');
  const [, fraction = ''] = mantissa.split('.');
  return Math.max(0, fraction.length - Number(exponent)) > decimals;
}

export function expectedProfit(amount: number, profit: InvestmentValue, decimals: number) {
  const raw = profit.type === 'PERCENT' ? (amount * profit.value) / 100 : profit.value;
  return roundInvestment(raw, decimals);
}

export function investmentTotals(
  amount: number,
  profit: InvestmentValue,
  variation: InvestmentValue | undefined,
  decimals: number,
): InvestmentTotals {
  const profitValue = expectedProfit(amount, profit, decimals);
  let variationValue = 0;
  if (variation) {
    const raw = variation.type === 'PERCENT' ? (profitValue * variation.value) / 100 : variation.value;
    variationValue = roundInvestment(raw, decimals);
  }
  const result = roundInvestment(profitValue + variationValue, decimals);
  const total = roundInvestment(amount + result, decimals);
  return { expectedProfit: profitValue, variation: variationValue, result, total };
}

export function remainingToReturn(total: number, returns: number[], decimals: number) {
  const returned = returns.reduce((sum, value) => roundInvestment(sum + value, decimals), 0);
  return roundInvestment(total - returned, decimals);
}

export function payoutSums(payouts: Pick<InvestmentPayout, 'amount' | 'capital'>[] | undefined, decimals: number) {
  const list = payouts ?? [];
  return {
    received: roundInvestment(list.reduce((sum, payout) => sum + payout.amount, 0), decimals),
    capitalReceived: roundInvestment(list.reduce((sum, payout) => sum + payout.capital, 0), decimals),
  };
}

export function expectedTotal(amount: number, profit: InvestmentValue, decimals: number) {
  return roundInvestment(amount + expectedProfit(amount, profit, decimals), decimals);
}

export function splitPayout(amount: number, capitalReceived: number, payout: number, decimals: number) {
  const capital = roundInvestment(Math.max(0, Math.min(payout, amount - capitalReceived)), decimals);
  return { capital, result: roundInvestment(payout - capital, decimals) };
}

export function splitReturns(
  amount: number,
  total: number,
  returns: number[],
  decimals: number,
  capitalReceived = 0,
) {
  const capitalPool = roundInvestment(Math.max(0, Math.min(amount, total) - capitalReceived), decimals);
  let previous = 0;
  return returns.map(value => {
    const capital = roundInvestment(
      Math.max(0, Math.min(value, roundInvestment(capitalPool - previous, decimals))),
      decimals,
    );
    previous = roundInvestment(previous + value, decimals);
    return { capital, result: roundInvestment(value - capital, decimals) };
  });
}
