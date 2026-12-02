import type { CurrencyType } from '@/features/currencies/currency-api';

export type InvestmentValueType = 'PERCENT' | 'FIXED';

export type InvestmentStatus = 'OPEN' | 'COMPLETED';

export type InvestmentValue = { type: InvestmentValueType; value: number };

export type InvestmentReturn = { wallet: string; amount: number };

export type InvestmentRef = { id: string; name: string };

export type NewInvestment = {
  description: string;
  amount: number;
  wallet: string;
  date: string;
  profit: InvestmentValue;
};

export type InvestmentChanges = Partial<NewInvestment>;

export type InvestmentCompletionInput = {
  variation?: InvestmentValue | null;
  date?: string | null;
  returns: InvestmentReturn[];
};

export type InvestmentCompletion = {
  date: string;
  variation?: InvestmentValue;
  expectedProfit: number;
  result: number;
  total: number;
  returns: { wallet: InvestmentRef; amount: number }[];
};

export type InvestmentDocument = {
  _id: string;
  description: string;
  amount: number;
  currency: { code: string; currency: string; symbol: string; type: CurrencyType };
  wallet: InvestmentRef;
  date: string;
  profit: InvestmentValue;
  status: InvestmentStatus;
  completion?: InvestmentCompletion;
  createdAt: string;
  updatedAt: string;
};

export type InvestmentSummary = {
  currency: { code: string };
  invested: number;
  expectedProfit: number;
  total: number;
  count: number;
  missingRates: string[];
};
