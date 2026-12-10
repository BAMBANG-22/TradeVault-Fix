import React, { useEffect, useMemo, useState } from 'react';
import { Pencil, Trash2, X } from 'lucide-react';
import {
  AppSettings,
  CapitalTransaction,
  CapitalTransactionType,
} from '../../types/settings';
import { Trade } from '../../types/trade';
import { calculatePerformance, formatCurrency } from '../../utils/calculations';
import { calculateCapitalGrowthBreakdown } from '../../utils/currencyRate';
import {
  PRIMARY_ACCOUNT_ID,
  buildUpdatedCapitalSettings,
  filterTradesByAccount,
  resolveAccountScopedSettings,
  resolveConfiguredAccounts,
  summarizeCapitalTransactions,
} from '../../utils/journalExtras';
import { useLanguage } from '../../utils/language';

interface CapitalCashflowModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialMode?: CapitalTransactionType;
  settings: AppSettings;
  trades: Trade[];
  onSaveSettings: (updatedSettings: AppSettings) => void;
  onNotify?: (message: string, type?: 'success' | 'error') => void;
}

type HistoryFilter = 'ALL' | CapitalTransactionType;

function getCurrentLocalDateTimeInput(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const year = now.getFullYear();
  const month = pad(now.getMonth() + 1);
  const day = pad(now.getDate());
  const hours = pad(now.getHours());
  const minutes = pad(now.getMinutes());
  return `${year}-${month}-${day}T${hours}:${minutes}`;
}

export const CapitalCashflowModal: React.FC<CapitalCashflowModalProps> = ({
  isOpen,
  onClose,
  initialMode = 'DEPOSIT',
  settings,
  trades,
  onSaveSettings,
  onNotify,
}) => {
  const { locale, tr } = useLanguage();

  const configuredAccounts = useMemo(() => resolveConfiguredAccounts(settings), [settings]);
  const activeAccountId = settings.activeAccountId || 'ALL';

  const defaultTargetAccountId = useMemo(() => {
    if (activeAccountId && activeAccountId !== 'ALL') {
      return activeAccountId;
    }
    return configuredAccounts[0]?.id || PRIMARY_ACCOUNT_ID;
  }, [activeAccountId, configuredAccounts]);

  const [txType, setTxType] = useState<CapitalTransactionType>(initialMode);
  const [amountInput, setAmountInput] = useState<string>('');
  const [dateTimeInput, setDateTimeInput] = useState<string>(() => getCurrentLocalDateTimeInput());
  const [targetAccountId, setTargetAccountId] = useState<string>(defaultTargetAccountId);
  const [noteInput, setNoteInput] = useState<string>('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('ALL');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setTxType(initialMode);
    setAmountInput('');
    setDateTimeInput(getCurrentLocalDateTimeInput());
    setTargetAccountId(defaultTargetAccountId);
    setNoteInput('');
    setEditingId(null);
    setConfirmDeleteId(null);
    setFormError(null);
  }, [isOpen, initialMode, defaultTargetAccountId]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const scopedSettings = useMemo(
    () => resolveAccountScopedSettings(settings, activeAccountId),
    [settings, activeAccountId]
  );

  const scopedTrades = useMemo(
    () => filterTradesByAccount(trades, activeAccountId),
    [trades, activeAccountId]
  );

  const { metrics } = useMemo(
    () => calculatePerformance(scopedTrades, scopedSettings),
    [scopedTrades, scopedSettings]
  );

  const cashflowSummary = useMemo(
    () => summarizeCapitalTransactions(settings, activeAccountId),
    [settings, activeAccountId]
  );

  const breakdown = useMemo(
    () => calculateCapitalGrowthBreakdown(scopedSettings, metrics.totalNetProfit),
    [scopedSettings, metrics.totalNetProfit]
  );

  const investedCapitalBase = useMemo(() => {
    const base = (scopedSettings.startingBalance || 0) + (cashflowSummary.totalDeposits || 0);
    return Number(base.toFixed(2));
  }, [scopedSettings.startingBalance, cashflowSummary.totalDeposits]);

  const pureTradingGrowthPercent = useMemo(() => {
    if (investedCapitalBase <= 0) return 0;
    return Number(((metrics.totalNetProfit / investedCapitalBase) * 100).toFixed(2));
  }, [metrics.totalNetProfit, investedCapitalBase]);

  const filteredHistory = useMemo(() => {
    if (historyFilter === 'ALL') return cashflowSummary.transactions;
    return cashflowSummary.transactions.filter((tx) => tx.type === historyFilter);
  }, [cashflowSummary.transactions, historyFilter]);

  if (!isOpen) return null;

  const isIdr = settings.currency === 'IDR';
  const isDepositMode = txType === 'DEPOSIT';
  const parsedAmount = parseFloat(amountInput.replace(/,/g, '.'));
  const isValidAmount = Number.isFinite(parsedAmount) && parsedAmount > 0;
  const normalizedPreviewAmount = isValidAmount
    ? Math.round((parsedAmount + Number.EPSILON) * 100) / 100
    : 0;

  const editingOriginalTx = editingId
    ? cashflowSummary.transactions.find((tx) => tx.id === editingId) || null
    : null;

  const baseBalanceForPreview = editingOriginalTx
    ? breakdown.currentBalance -
      (editingOriginalTx.type === 'DEPOSIT'
        ? editingOriginalTx.amount
        : -editingOriginalTx.amount)
    : breakdown.currentBalance;

  const projectedBalance = isValidAmount
    ? Number(
        (
          baseBalanceForPreview +
          (isDepositMode ? normalizedPreviewAmount : -normalizedPreviewAmount)
        ).toFixed(2)
      )
    : breakdown.currentBalance;

  const exceedsBalanceWarning =
    !isDepositMode &&
    isValidAmount &&
    normalizedPreviewAmount > Math.max(0, baseBalanceForPreview);

  const accountNameMap = new Map(configuredAccounts.map((acc) => [acc.id, acc.name]));
  const activeAccountLabel =
    activeAccountId === 'ALL'
      ? tr('Semua Akun', 'All Accounts')
      : accountNameMap.get(activeAccountId) || tr('Akun Utama', 'Primary Account');

  const formatTxDate = (iso: string): string => {
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime())) return iso;
    try {
      return parsed.toLocaleString(locale, {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return iso;
    }
  };

  const resetForm = (nextType: CapitalTransactionType = txType) => {
    setTxType(nextType);
    setAmountInput('');
    setDateTimeInput(getCurrentLocalDateTimeInput());
    setTargetAccountId(defaultTargetAccountId);
    setNoteInput('');
    setEditingId(null);
    setFormError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidAmount) {
      setFormError(
        tr(
          'Masukkan nominal yang valid dan lebih besar dari 0.',
          'Please enter a valid amount greater than 0.'
        )
      );
      return;
    }
    if (!dateTimeInput.trim()) {
      setFormError(
        tr('Pilih tanggal dan waktu transaksi.', 'Please select transaction date and time.')
      );
      return;
    }

    const roundedAmount = Math.round((parsedAmount + Number.EPSILON) * 100) / 100;
    const nowIso = new Date().toISOString();
    const resolvedAccountId =
      configuredAccounts.length > 1
        ? targetAccountId || defaultTargetAccountId
        : configuredAccounts[0]?.id || PRIMARY_ACCOUNT_ID;

    const cleanNote = noteInput.trim() || undefined;

    const updatedSettings = buildUpdatedCapitalSettings(settings, (currentLedger) => {
      if (editingId) {
        return currentLedger.map((tx) =>
          tx.id === editingId
            ? {
                ...tx,
                type: txType,
                amount: roundedAmount,
                dateTime: dateTimeInput,
                accountId: resolvedAccountId,
                note: cleanNote,
                updatedAt: nowIso,
              }
            : tx
        );
      }
      const newEntry: CapitalTransaction = {
        id: `CF-${Date.now().toString(36).toUpperCase()}-${Math.random()
          .toString(36)
          .slice(2, 6)
          .toUpperCase()}`,
        type: txType,
        amount: roundedAmount,
        dateTime: dateTimeInput,
        accountId: resolvedAccountId,
        note: cleanNote,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      return [newEntry, ...currentLedger];
    });

    onSaveSettings(updatedSettings);
    const amountLabel = formatCurrency(roundedAmount, settings, false);
    onNotify?.(
      editingId
        ? tr(
            `Catatan dana (${amountLabel}) diperbarui.`,
            `Cashflow entry (${amountLabel}) updated.`
          )
        : isDepositMode
        ? tr(`Deposit ${amountLabel} dicatat.`, `Deposit of ${amountLabel} recorded.`)
        : tr(
            `Penarikan ${amountLabel} dicatat. Profit historis tetap utuh.`,
            `Withdrawal of ${amountLabel} recorded. Past profits stay intact.`
          ),
      'success'
    );
    resetForm(txType);
  };

  const handleStartEdit = (tx: CapitalTransaction) => {
    setEditingId(tx.id);
    setTxType(tx.type);
    setAmountInput(String(tx.amount));
    setDateTimeInput(tx.dateTime.slice(0, 16) || getCurrentLocalDateTimeInput());
    setTargetAccountId(tx.accountId || defaultTargetAccountId);
    setNoteInput(tx.note || '');
    setConfirmDeleteId(null);
    setFormError(null);
  };

  const handleDeleteTx = (id: string) => {
    const updatedSettings = buildUpdatedCapitalSettings(settings, (currentLedger) =>
      currentLedger.filter((tx) => tx.id !== id)
    );
    onSaveSettings(updatedSettings);
    if (editingId === id) {
      resetForm(txType);
    }
    setConfirmDeleteId(null);
    onNotify?.(
      tr('Riwayat transaksi dana dihapus.', 'Cashflow entry removed.'),
      'success'
    );
  };

  const quickPresets = isDepositMode
    ? isIdr
      ? [
          { label: '+1 Jt', value: 1_000_000 },
          { label: '+5 Jt', value: 5_000_000 },
          { label: '+10 Jt', value: 10_000_000 },
        ]
      : [
          { label: '+$100', value: 100 },
          { label: '+$500', value: 500 },
          { label: '+$1,000', value: 1000 },
        ]
    : [
        ...(metrics.totalNetProfit > 0
          ? [
              {
                label: tr('50% Profit', '50% Profit'),
                value: Math.round((metrics.totalNetProfit * 0.5 + Number.EPSILON) * 100) / 100,
              },
              {
                label: tr('100% Profit', 'All Profit'),
                value: Math.round((metrics.totalNetProfit + Number.EPSILON) * 100) / 100,
              },
            ]
          : []),
        ...(isIdr
          ? [{ label: 'Rp 1 Jt', value: 1_000_000 }]
          : [
              { label: '$100', value: 100 },
              { label: '$500', value: 500 },
            ]),
      ];

  const modalTitle = editingId
    ? isDepositMode
      ? tr('Ubah Catatan Deposit', 'Edit Deposit Entry')
      : tr('Ubah Catatan Penarikan', 'Edit Withdrawal Entry')
    : isDepositMode
    ? tr('Setor Modal', 'Deposit Funds')
    : tr('Penarikan Dana', 'Withdraw Funds');

  const modalSubtitle = isDepositMode
    ? tr(
        'Menambah saldo aktif & basis modal tanpa mengubah profit historis',
        'Adds to active balance & capital base without altering past trading profits'
      )
    : tr(
        'Mengurangi saldo broker sambil menjaga profit & metrik performa tetap utuh',
        'Reduces active broker balance while keeping trading profit & metrics intact'
      );

  const inputClass =
    'w-full min-h-[40px] rounded-lg bg-[#FAFAFA] dark:bg-[#0B0E13] border border-[#E4E4E7] dark:border-[#20252D] px-3 py-2 text-xs text-[#0F172A] dark:text-[#F2F4F7] placeholder-[#929BA9] focus:border-[#0F172A] dark:focus:border-white focus:outline-none transition-colors';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={modalTitle}
      data-testid="capital-cashflow-modal"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/55 dark:bg-black/75 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg max-h-[90vh] flex flex-col rounded-t-[20px] sm:rounded-2xl border border-[#E4E4E7] dark:border-[#20252D] bg-white dark:bg-[#101318] text-[#0F172A] dark:text-[#F2F4F7] shadow-[0_20px_50px_-12px_rgba(15,23,42,0.22)] dark:shadow-[0_24px_60px_-12px_rgba(0,0,0,0.8)] overflow-hidden"
      >
        {/* Minimalist Monochrome Header (Text Only + Circular Close) */}
        <div className="px-5 py-4 border-b border-[#E4E4E7] dark:border-[#20252D] flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm sm:text-base font-bold tracking-[-0.01em] text-[#0F172A] dark:text-[#F2F4F7] truncate">
                {modalTitle}
              </h2>
              <span className="text-[11px] font-medium text-[#526071] dark:text-[#8E98A8] truncate">
                · {activeAccountLabel}
              </span>
            </div>
            <p className="text-[11px] text-[#526071] dark:text-[#929BA9] mt-0.5 leading-snug">
              {modalSubtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={tr('Tutup', 'Close')}
            className="min-h-[36px] min-w-[36px] -mr-1 flex items-center justify-center rounded-full text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7] hover:bg-[#F4F4F5] dark:hover:bg-[#161A22] transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35"
          >
            <X className="h-4 w-4 stroke-[1.75]" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:pb-5 overflow-y-auto space-y-5">
          {/* 1. Circular Monochrome Mode Switcher (VLO Standard) */}
          <div className="grid grid-cols-2 gap-1 p-1 rounded-full bg-[#F4F4F5] dark:bg-[#0B0E13] border border-[#E4E4E7] dark:border-[#20252D]">
            <button
              type="button"
              data-testid="cashflow-mode-deposit"
              onClick={() => {
                setTxType('DEPOSIT');
                setFormError(null);
              }}
              className={`min-h-[36px] flex items-center justify-center px-3 py-1.5 rounded-full text-xs transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35 ${
                isDepositMode
                  ? 'bg-[#0F172A] text-white dark:bg-white dark:text-[#0F172A] font-semibold'
                  : 'text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7] font-medium'
              }`}
            >
              <span>{tr('Deposit', 'Deposit')}</span>
            </button>
            <button
              type="button"
              data-testid="cashflow-mode-withdrawal"
              onClick={() => {
                setTxType('WITHDRAWAL');
                setFormError(null);
              }}
              className={`min-h-[36px] flex items-center justify-center px-3 py-1.5 rounded-full text-xs transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35 ${
                !isDepositMode
                  ? 'bg-[#0F172A] text-white dark:bg-white dark:text-[#0F172A] font-semibold'
                  : 'text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7] font-medium'
              }`}
            >
              <span>{tr('Penarikan', 'Withdraw')}</span>
            </button>
          </div>

          {/* 2. Unboxed Monochrome Editorial Figures (Tailored per Deposit vs Withdraw View) */}
          <div className="pb-4 border-b border-[#E4E4E7] dark:border-[#20252D] space-y-3">
            <div className="grid grid-cols-3 gap-3 font-mono-numbers tabular-nums">
              <div className="min-w-0">
                <span className="block font-sans text-[10px] font-semibold uppercase tracking-[0.06em] text-[#526071] dark:text-[#8E98A8] truncate">
                  {isDepositMode
                    ? tr('Saldo Aktif', 'Active Balance')
                    : tr('Saldo Tersedia', 'Available')}
                </span>
                <span
                  data-testid="cashflow-active-balance"
                  className="block text-sm sm:text-[15px] font-bold text-[#0F172A] dark:text-[#F2F4F7] mt-1 truncate"
                >
                  {formatCurrency(breakdown.currentBalance, settings, false)}
                </span>
              </div>

              <div className="min-w-0">
                <span className="block font-sans text-[10px] font-semibold uppercase tracking-[0.06em] text-[#526071] dark:text-[#8E98A8] truncate">
                  {isDepositMode
                    ? tr('Modal Disetor', 'Capital Base')
                    : tr('Profit Utuh', 'Intact Profit')}
                </span>
                {isDepositMode ? (
                  <span className="block text-sm sm:text-[15px] font-semibold text-[#0F172A] dark:text-[#F2F4F7] mt-1 truncate">
                    {formatCurrency(investedCapitalBase, settings, false)}
                  </span>
                ) : (
                  <span
                    data-testid="cashflow-trading-profit"
                    className={`block text-sm sm:text-[15px] font-semibold mt-1 truncate ${
                      metrics.totalNetProfit >= 0
                        ? 'text-[#059669] dark:text-[#00A878]'
                        : 'text-[#E11D48] dark:text-[#E05260]'
                    }`}
                  >
                    {metrics.totalNetProfit >= 0 ? '+' : ''}
                    {formatCurrency(metrics.totalNetProfit, settings, false)}
                  </span>
                )}
              </div>

              <div className="min-w-0 text-right">
                <span className="block font-sans text-[10px] font-semibold uppercase tracking-[0.06em] text-[#526071] dark:text-[#8E98A8] truncate">
                  {isDepositMode
                    ? tr('Total Deposit', 'Deposited')
                    : tr('Total WD', 'Withdrawn')}
                </span>
                <span
                  data-testid="cashflow-total-summary"
                  className={`block text-sm sm:text-[15px] font-bold mt-1 truncate ${
                    isDepositMode
                      ? 'text-[#059669] dark:text-[#00A878]'
                      : 'text-[#E11D48] dark:text-[#E05260]'
                  }`}
                >
                  {isDepositMode
                    ? `+${formatCurrency(cashflowSummary.totalDeposits, settings, false)}`
                    : `-${formatCurrency(cashflowSummary.totalWithdrawals, settings, false)}`}
                </span>
              </div>
            </div>

            {/* Quiet Contextual Strip: Live Balance Projection or Pure Trading ROI */}
            <div className="pt-2.5 border-t border-dashed border-[#E4E4E7] dark:border-[#20252D] flex items-center justify-between gap-2 text-[11px]">
              {isValidAmount ? (
                <>
                  <span className="text-[#526071] dark:text-[#929BA9]">
                    {isDepositMode
                      ? tr('Proyeksi saldo setelah deposit', 'Projected balance after deposit')
                      : tr('Sisa saldo setelah penarikan', 'Remaining balance after withdrawal')}
                  </span>
                  <span className="font-mono-numbers tabular-nums font-bold text-[#0F172A] dark:text-[#F2F4F7]">
                    {formatCurrency(projectedBalance, settings, false)}
                  </span>
                </>
              ) : (
                <>
                  <span className="text-[#526071] dark:text-[#929BA9]">
                    {isDepositMode ? (
                      <>
                        {tr('Profit trading:', 'Trading profit:')}{' '}
                        <span
                          data-testid="cashflow-trading-profit"
                          className={`font-mono-numbers tabular-nums font-semibold ${
                            metrics.totalNetProfit >= 0
                              ? 'text-[#059669] dark:text-[#00A878]'
                              : 'text-[#E11D48] dark:text-[#E05260]'
                          }`}
                        >
                          {metrics.totalNetProfit >= 0 ? '+' : ''}
                          {formatCurrency(metrics.totalNetProfit, settings, false)}
                        </span>
                      </>
                    ) : (
                      tr(
                        'Profit masa lalu tetap utuh 100% di analitik',
                        'Historical profits stay 100% intact in analytics'
                      )
                    )}
                  </span>
                  <span
                    className={`font-mono-numbers tabular-nums font-semibold ${
                      pureTradingGrowthPercent >= 0
                        ? 'text-[#059669] dark:text-[#00A878]'
                        : 'text-[#E11D48] dark:text-[#E05260]'
                    }`}
                  >
                    {pureTradingGrowthPercent >= 0 ? '+' : ''}
                    {pureTradingGrowthPercent}% ROI
                  </span>
                </>
              )}
            </div>
          </div>

          {/* 3. Tailored Minimalist Form */}
          <form
            onSubmit={handleSubmit}
            className="space-y-3.5 pb-5 border-b border-[#E4E4E7] dark:border-[#20252D]"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-[#0F172A] dark:text-[#F2F4F7] mb-1.5">
                  {isDepositMode
                    ? tr(
                        `Nominal Setoran (${settings.currencySymbol})`,
                        `Deposit Amount (${settings.currencySymbol})`
                      )
                    : tr(
                        `Nominal Penarikan (${settings.currencySymbol})`,
                        `Withdrawal Amount (${settings.currencySymbol})`
                      )}
                </label>
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  required
                  data-testid="cashflow-amount-input"
                  value={amountInput}
                  onChange={(e) => {
                    setAmountInput(e.target.value);
                    setFormError(null);
                  }}
                  placeholder={isIdr ? '1000000' : isDepositMode ? '500.00' : '250.00'}
                  className={`${inputClass} font-mono-numbers tabular-nums font-semibold`}
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#0F172A] dark:text-[#F2F4F7] mb-1.5">
                  {tr('Tanggal & Waktu', 'Date & Time')}
                </label>
                <input
                  type="datetime-local"
                  required
                  data-testid="cashflow-datetime-input"
                  value={dateTimeInput}
                  onChange={(e) => {
                    setDateTimeInput(e.target.value);
                    setFormError(null);
                  }}
                  className={`${inputClass} font-mono-numbers tabular-nums`}
                />
              </div>
            </div>

            {/* Quick Monochrome Presets */}
            {quickPresets.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-[#526071] dark:text-[#8E98A8] mr-1">
                  {tr('Preset:', 'Quick:')}
                </span>
                {quickPresets.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setAmountInput(String(preset.value));
                      setFormError(null);
                    }}
                    className="px-3 py-1 rounded-full bg-[#FAFAFA] dark:bg-[#161A22] border border-[#E4E4E7] dark:border-[#20252D] hover:bg-[#0F172A] hover:text-white hover:border-[#0F172A] dark:hover:bg-white dark:hover:text-[#0F172A] dark:hover:border-white text-[11px] font-medium font-mono-numbers tabular-nums text-[#0F172A] dark:text-[#F2F4F7] transition-all duration-150 cursor-pointer active:scale-95"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            )}

            {/* Account Selector (when multi-account) & Note */}
            <div
              className={`grid gap-3 ${
                configuredAccounts.length > 1 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
              }`}
            >
              {configuredAccounts.length > 1 && (
                <div>
                  <label className="block text-[11px] font-semibold text-[#0F172A] dark:text-[#F2F4F7] mb-1.5">
                    {tr('Akun Trading', 'Trading Account')}
                  </label>
                  <select
                    value={targetAccountId}
                    onChange={(e) => setTargetAccountId(e.target.value)}
                    className={inputClass}
                  >
                    {configuredAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name} ({acc.accountType})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-semibold text-[#0F172A] dark:text-[#F2F4F7] mb-1.5">
                  {tr('Catatan (Opsional)', 'Note (Optional)')}
                </label>
                <input
                  type="text"
                  maxLength={80}
                  data-testid="cashflow-note-input"
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder={
                    isDepositMode
                      ? tr('Mis. Top up modal broker', 'e.g. Top up broker capital')
                      : tr('Mis. WD profit mingguan ke rekening', 'e.g. Weekly profit payout')
                  }
                  className={inputClass}
                />
              </div>
            </div>

            {exceedsBalanceWarning && (
              <p className="px-3 py-2 rounded-lg bg-[#FAFAFA] dark:bg-[#0B0E13] border border-[#E4E4E7] dark:border-[#20252D] text-[11px] text-[#526071] dark:text-[#A1AAB8] leading-snug">
                {tr(
                  'Nominal penarikan melebihi saldo aktif saat ini. Pastikan modal awal dan profit historis sudah sesuai.',
                  'Withdrawal exceeds current active balance. Verify your starting capital and historical profit.'
                )}
              </p>
            )}

            {formError && (
              <p className="text-[11px] font-medium text-[#0F172A] dark:text-[#F2F4F7]">
                {formError}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              {editingId && (
                <button
                  type="button"
                  onClick={() => resetForm(txType)}
                  className="min-h-[38px] px-4 py-1.5 rounded-full border border-[#E4E4E7] dark:border-[#20252D] bg-[#FAFAFA] hover:bg-[#F4F4F5] dark:bg-[#161A22] dark:hover:bg-[#1E2430] text-xs font-semibold text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7] transition-colors cursor-pointer"
                >
                  {tr('Batal Edit', 'Cancel Edit')}
                </button>
              )}
              <button
                type="submit"
                data-testid="cashflow-submit-button"
                className="min-h-[38px] px-5 py-2 rounded-full bg-[#0F172A] hover:bg-[#1E293B] dark:bg-white dark:hover:bg-[#E2E8F0] text-white dark:text-[#0F172A] text-xs font-semibold transition-all duration-150 active:scale-[0.98] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35"
              >
                {editingId
                  ? tr('Simpan Perubahan', 'Save Changes')
                  : isDepositMode
                  ? tr('Catat Deposit', 'Record Deposit')
                  : tr('Catat Penarikan', 'Record Withdrawal')}
              </button>
            </div>
          </form>

          {/* 4. Minimalist Monochrome Cashflow Ledger */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#526071] dark:text-[#8E98A8]">
                {tr('RIWAYAT ARUS DANA', 'CASHFLOW LEDGER')} · {filteredHistory.length}
              </span>

              <div className="flex items-center gap-1 p-0.5 rounded-full bg-[#F4F4F5] dark:bg-[#0B0E13] border border-[#E4E4E7] dark:border-[#20252D]">
                {(
                  [
                    { id: 'ALL', label: tr('Semua', 'All') },
                    { id: 'DEPOSIT', label: tr('Deposit', 'Deposit') },
                    { id: 'WITHDRAWAL', label: tr('WD', 'WD') },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setHistoryFilter(f.id)}
                    className={`px-3 py-1 rounded-full text-[11px] transition-colors cursor-pointer whitespace-nowrap ${
                      historyFilter === f.id
                        ? 'bg-[#0F172A] text-white dark:bg-white dark:text-[#0F172A] font-semibold'
                        : 'text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7] font-medium'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredHistory.length === 0 ? (
              <div className="py-7 px-4 text-center border-t border-b border-dashed border-[#E4E4E7] dark:border-[#20252D] text-xs text-[#526071] dark:text-[#929BA9]">
                {cashflowSummary.usesLedger
                  ? tr(
                      'Belum ada catatan deposit atau penarikan untuk filter ini.',
                      'No deposit or withdrawal entries match this filter.'
                    )
                  : tr(
                      'Belum ada riwayat deposit atau penarikan dana.',
                      'No deposit or withdrawal history recorded yet.'
                    )}
              </div>
            ) : (
              <div className="divide-y divide-[#E4E4E7] dark:divide-[#20252D] border-t border-b border-[#E4E4E7] dark:border-[#20252D]">
                {filteredHistory.map((tx) => {
                  const isDeposit = tx.type === 'DEPOSIT';
                  const accName = tx.accountId ? accountNameMap.get(tx.accountId) : null;
                  const isConfirming = confirmDeleteId === tx.id;
                  return (
                    <div
                      key={tx.id}
                      className="flex items-center justify-between gap-3 py-2.5 hover:bg-[#FAFAFA] dark:hover:bg-[#141922] px-1 -mx-1 rounded-lg transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F172A] dark:text-[#F2F4F7] truncate">
                          <span>
                            {isDeposit
                              ? tr('Deposit', 'Deposit')
                              : tr('Penarikan', 'Withdraw')}
                          </span>
                          {tx.note && (
                            <>
                              <span aria-hidden="true" className="text-[#929BA9]">
                                ·
                              </span>
                              <span className="font-normal text-[#526071] dark:text-[#929BA9] truncate">
                                {tx.note}
                              </span>
                            </>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] text-[#526071] dark:text-[#8E98A8] mt-0.5 font-mono-numbers tabular-nums">
                          <span>{formatTxDate(tx.dateTime)}</span>
                          {configuredAccounts.length > 1 && accName && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-sans truncate">{accName}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`text-xs sm:text-sm font-bold font-mono-numbers tabular-nums ${
                            isDeposit
                              ? 'text-[#059669] dark:text-[#00A878]'
                              : 'text-[#E11D48] dark:text-[#E05260]'
                          }`}
                        >
                          {isDeposit ? '+' : '-'}
                          {formatCurrency(tx.amount, settings, false)}
                        </span>

                        {isConfirming ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleDeleteTx(tx.id)}
                              className="px-2.5 py-1 rounded-full bg-[#0F172A] dark:bg-white text-white dark:text-[#0F172A] text-[10px] font-semibold cursor-pointer"
                            >
                              {tr('Hapus', 'Delete')}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2.5 py-1 rounded-full border border-[#E4E4E7] dark:border-[#20252D] text-[10px] font-medium text-[#526071] dark:text-[#929BA9] cursor-pointer"
                            >
                              {tr('Batal', 'Cancel')}
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => handleStartEdit(tx)}
                              aria-label={tr('Edit transaksi dana', 'Edit cashflow entry')}
                              className="p-1.5 rounded-full text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7] hover:bg-[#F4F4F5] dark:hover:bg-[#161A22] transition-colors cursor-pointer"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(tx.id)}
                              aria-label={tr('Hapus transaksi dana', 'Delete cashflow entry')}
                              className="p-1.5 rounded-full text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7] hover:bg-[#F4F4F5] dark:hover:bg-[#161A22] transition-colors cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
