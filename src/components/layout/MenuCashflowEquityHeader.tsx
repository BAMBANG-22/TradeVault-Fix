import React, { useState } from 'react';
import { CapitalTransactionType } from '../../types/settings';
import { useLanguage } from '../../utils/language';

interface MenuCashflowEquityHeaderProps {
  onSelectCashflow: (mode: CapitalTransactionType) => void;
  testIdPrefix?: string;
}

export const MenuCashflowEquityHeader: React.FC<MenuCashflowEquityHeaderProps> = ({
  onSelectCashflow,
  testIdPrefix = 'mobile-menu',
}) => {
  const { tr } = useLanguage();
  const [pressedAction, setPressedAction] = useState<CapitalTransactionType | null>(null);

  return (
    <section
      data-testid={`${testIdPrefix}-cashflow-section`}
      aria-label={tr('Deposit & Penarikan', 'Deposit & Withdraw')}
      className="pb-3.5 border-b border-[#E4E4E7] dark:border-[#20252D]"
    >
      <div className="grid grid-cols-2 items-center gap-1 p-1 rounded-full bg-[#F4F4F5] dark:bg-[#0B0E13] border border-[#E4E4E7] dark:border-[#20252D]">
        <button
          type="button"
          data-testid={`${testIdPrefix}-deposit-button`}
          onPointerDown={() => setPressedAction('DEPOSIT')}
          onPointerUp={() => setPressedAction(null)}
          onPointerLeave={() => setPressedAction(null)}
          onPointerCancel={() => setPressedAction(null)}
          onClick={() => onSelectCashflow('DEPOSIT')}
          className={`w-full min-h-[36px] px-3 py-1.5 rounded-full flex items-center justify-center text-[12px] font-semibold tracking-[-0.01em] bg-white dark:bg-[#161B24] text-[#0F172A] dark:text-[#F2F4F7] border border-[#E4E4E7]/85 dark:border-[#262C36] shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-none hover:bg-[#0F172A] hover:text-white hover:border-[#0F172A] dark:hover:bg-white dark:hover:text-[#0F172A] dark:hover:border-white transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer touch-manipulation select-none whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35 ${
            pressedAction === 'DEPOSIT' ? 'scale-[0.96]' : 'active:scale-[0.96]'
          }`}
        >
          <span className="truncate">{tr('Deposit', 'Deposit')}</span>
        </button>

        <button
          type="button"
          data-testid={`${testIdPrefix}-withdrawal-button`}
          onPointerDown={() => setPressedAction('WITHDRAWAL')}
          onPointerUp={() => setPressedAction(null)}
          onPointerLeave={() => setPressedAction(null)}
          onPointerCancel={() => setPressedAction(null)}
          onClick={() => onSelectCashflow('WITHDRAWAL')}
          className={`w-full min-h-[36px] px-3 py-1.5 rounded-full flex items-center justify-center text-[12px] font-semibold tracking-[-0.01em] bg-white dark:bg-[#161B24] text-[#0F172A] dark:text-[#F2F4F7] border border-[#E4E4E7]/85 dark:border-[#262C36] shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-none hover:bg-[#0F172A] hover:text-white hover:border-[#0F172A] dark:hover:bg-white dark:hover:text-[#0F172A] dark:hover:border-white transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer touch-manipulation select-none whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35 ${
            pressedAction === 'WITHDRAWAL' ? 'scale-[0.96]' : 'active:scale-[0.96]'
          }`}
        >
          <span className="truncate">{tr('Penarikan', 'Withdraw')}</span>
        </button>
      </div>
    </section>
  );
};
