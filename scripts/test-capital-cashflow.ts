import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DEFAULT_SETTINGS, AppSettings } from '../src/types/settings';
import { Trade } from '../src/types/trade';
import {
  PRIMARY_ACCOUNT_ID,
  buildUpdatedCapitalSettings,
  resolveAccountScopedSettings,
  summarizeCapitalTransactions,
} from '../src/utils/journalExtras';
import { calculateCapitalGrowthBreakdown } from '../src/utils/currencyRate';
import { calculatePerformance } from '../src/utils/calculations';
import { mergeWithExistingSettings } from '../src/utils/storage';
import { validateAndNormalizeSettingsRecord } from '../src/storage/idbAdapter';

function makeTrade(id: string, netProfit: number, accountId?: string): Trade {
  return {
    id,
    dateTime: '2026-12-01T10:00',
    instrument: 'XAUUSD',
    position: 'BUY',
    strategy: 'Liquidity Sweep + CHoCH',
    entryPrice: 4000,
    lotSize: 0.1,
    riskAmount: 50,
    riskPercentage: 1,
    outcome: netProfit > 0 ? 'WIN' : netProfit < 0 ? 'LOSS' : 'BREAKEVEN',
    grossProfit: netProfit,
    commission: 0,
    swap: 0,
    netProfit,
    accountId,
  };
}

// 1. Legacy migration + new withdrawal preserves past profit & lowers real broker balance
const baseSettings: AppSettings = {
  ...DEFAULT_SETTINGS,
  startingBalance: 1000,
  totalDeposits: 200,
  totalWithdrawals: 0,
};

const afterDep = buildUpdatedCapitalSettings(baseSettings, (ledger) => [
  {
    id: 'CF-DEP-1',
    type: 'DEPOSIT',
    amount: 300,
    dateTime: '2026-12-02T09:00',
    accountId: PRIMARY_ACCOUNT_ID,
    note: 'Top up',
  },
  ...ledger,
]);

assert.equal(afterDep.totalDeposits, 500, 'Legacy deposit 200 + new deposit 300 = 500');
assert.equal(afterDep.totalWithdrawals, 0);
assert.equal(afterDep.capitalTransactions?.length, 2);

const afterWd = buildUpdatedCapitalSettings(afterDep, (ledger) => [
  {
    id: 'CF-WD-1',
    type: 'WITHDRAWAL',
    amount: 900,
    dateTime: '2026-12-05T15:00',
    accountId: PRIMARY_ACCOUNT_ID,
    note: 'WD profit',
  },
  ...ledger,
]);

assert.equal(afterWd.totalDeposits, 500);
assert.equal(afterWd.totalWithdrawals, 900);

const trades: Trade[] = [
  makeTrade('T-1', 1000, PRIMARY_ACCOUNT_ID),
  makeTrade('T-2', 500, PRIMARY_ACCOUNT_ID),
];
const perf = calculatePerformance(trades, afterWd);
assert.equal(perf.metrics.totalNetProfit, 1500, 'Realized trading profit remains untouched at 1500');
assert.equal(perf.metrics.winRate, 100, 'Win rate remains untouched at 100%');
assert.equal(perf.metrics.maxDrawdownPercent, 0, 'Withdrawal must not trigger false drawdown');

const breakdown = calculateCapitalGrowthBreakdown(afterWd, perf.metrics.totalNetProfit);
// Real active broker balance: 1000 starting + 500 deposits - 900 WD + 1500 trading profit = 2100
assert.equal(breakdown.currentBalance, 2100, 'Active broker balance reflects deposit & withdrawal');

// Invested capital denominator (starting + deposits = 1500) -> 1500 / 1500 = +100% (never inflated by WD!)
const investedBase = (afterWd.startingBalance || 0) + (breakdown.totalDeposits || 0);
const trueGrowthPct = Number(((perf.metrics.totalNetProfit / investedBase) * 100).toFixed(2));
assert.equal(trueGrowthPct, 100, 'Pure trading growth % is unaffected by profit withdrawals');

// 2. Multi-account cashflow isolation
const multiAccountSettings: AppSettings = {
  ...afterWd,
  accounts: [
    {
      id: PRIMARY_ACCOUNT_ID,
      name: 'Valetax Utama',
      accountType: 'LIVE',
      startingBalance: 1000,
    },
    {
      id: 'ACC-SECOND',
      name: 'Akun Kedua',
      accountType: 'LIVE',
      startingBalance: 2000,
    },
  ],
  capitalTransactions: [
    ...(afterWd.capitalTransactions || []),
    {
      id: 'CF-ACC2-DEP',
      type: 'DEPOSIT',
      amount: 400,
      dateTime: '2026-12-06T12:00',
      accountId: 'ACC-SECOND',
      note: 'Modal akun kedua',
    },
  ],
};

const scopedAcc2 = resolveAccountScopedSettings(multiAccountSettings, 'ACC-SECOND');
assert.equal(scopedAcc2.startingBalance, 2000);
assert.equal(scopedAcc2.totalDeposits, 400);
assert.equal(scopedAcc2.totalWithdrawals, 0);

const scopedPrimary = resolveAccountScopedSettings(multiAccountSettings, PRIMARY_ACCOUNT_ID);
assert.equal(scopedPrimary.totalDeposits, 500);
assert.equal(scopedPrimary.totalWithdrawals, 900);

const allSummary = summarizeCapitalTransactions(multiAccountSettings, 'ALL');
assert.equal(allSummary.totalDeposits, 900);
assert.equal(allSummary.totalWithdrawals, 900);

// 3. Persistence & IDB validation round-trip
const merged = mergeWithExistingSettings(DEFAULT_SETTINGS, multiAccountSettings);
assert.equal(merged.capitalTransactions?.length, multiAccountSettings.capitalTransactions?.length);

const idbCheck = validateAndNormalizeSettingsRecord(merged);
assert.equal(idbCheck.isValid, true);
assert.equal(
  idbCheck.normalizedSettings?.capitalTransactions?.length,
  multiAccountSettings.capitalTransactions?.length,
  'IDB normalizer must preserve capitalTransactions'
);
assert.equal(idbCheck.normalizedSettings?.totalWithdrawals, 900);

// 4. UI placement contract: zero extra buttons on DashboardView, Deposit & Withdrawal present in MobileNav & Sidebar with bilingual tr()
const dashboardSrc = fs.readFileSync('src/components/dashboard/DashboardView.tsx', 'utf8');
assert.ok(!dashboardSrc.includes('onOpenCashflow'), 'DashboardView must not have extra cashflow UI');

const mobileNavSrc = fs.readFileSync('src/components/layout/MobileNav.tsx', 'utf8');
assert.ok(mobileNavSrc.includes('MenuCashflowEquityHeader'), 'MobileNav uses Dashboard-style Equity & Cashflow header');
assert.ok(
  mobileNavSrc.indexOf('MenuCashflowEquityHeader') < mobileNavSrc.indexOf('mobile-menu-main-section'),
  'Cashflow & Equity widget appears above MAIN MENU in MobileNav'
);

const sidebarSrc = fs.readFileSync('src/components/layout/Sidebar.tsx', 'utf8');
assert.ok(sidebarSrc.includes('MenuCashflowEquityHeader'), 'Sidebar uses Dashboard-style Equity & Cashflow header');
assert.ok(
  sidebarSrc.indexOf('MenuCashflowEquityHeader') < sidebarSrc.indexOf('sidebar-main-section'),
  'Cashflow & Equity widget appears above MAIN MENU in Sidebar'
);

const headerWidgetSrc = fs.readFileSync('src/components/layout/MenuCashflowEquityHeader.tsx', 'utf8');
assert.ok(headerWidgetSrc.includes('rounded-full'), 'Cashflow buttons use circular rounded-full wrapping');
assert.ok(headerWidgetSrc.includes('useLanguage'), 'MenuCashflowEquityHeader supports bilingual language setting');
assert.ok(!headerWidgetSrc.includes('lucide-react'), 'Top Deposit/Withdraw control uses text only without icon symbols');
assert.ok(!headerWidgetSrc.includes('computeDualCurrencyDisplay'), 'Top Deposit/Withdraw control does not display balance or equity');

const cashflowModalSrc = fs.readFileSync('src/components/settings/CapitalCashflowModal.tsx', 'utf8');
assert.ok(cashflowModalSrc.includes('useLanguage'), 'CapitalCashflowModal supports bilingual language setting');
assert.ok(!cashflowModalSrc.includes('ArrowDownLeft'), 'CapitalCashflowModal follows clean VLO monochrome text-led design');

console.log('ALL CAPITAL CASHFLOW & EQUITY SYNC TESTS PASSED!');
