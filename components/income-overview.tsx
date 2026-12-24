'use client';
import { Banknote, RefreshCw } from 'lucide-react';
import { IncomeSummary, money } from '@/lib/types';
import { syncTime } from '@/lib/client';
import { Notice } from './ui';

export default function IncomeOverview({ summary, error, refresh }: { summary: IncomeSummary | null; error?: string; refresh: () => void }) {
  const periods = [['day', '今日收入'], ['week', '本周收入'], ['month', '本月收入'], ['total', '累计收入']] as const;
  return <section className="income-overview" aria-label="收入统计">
    <div className="income-heading"><h2><Banknote size={19} />收入总览{summary?.is_test_mode && <span className="mode-badge">测试模式</span>}</h2><button type="button" className="text-button sync-label" onClick={refresh}><RefreshCw size={12}/>{summary?`${syncTime(Date.parse(summary.as_of))} · `:''}刷新收入</button></div>
    <div className="income-grid">{periods.map(([key, label]) => <article className={`card income-card ${key === 'total' ? 'income-total' : ''}`} key={key} aria-label={label}>
      <h3>{label}</h3><strong data-testid={`income-${key}`}>{summary ? <>¥ <span>{money(summary[key].amount)}</span></> : '—'}</strong><p>{summary ? `${summary[key].count} 笔已核实到账` : '正在同步…'}</p>
    </article>)}</div>
    <p className="income-note">只计旧版由总管理员收款的正式订单；配送员自收、买断、维护费不在这里统计。按北京时间统计，本周从周一开始。</p>
    {error && <Notice>{error}<button type="button" className="text-button" onClick={refresh}>重新同步</button></Notice>}
  </section>;
}
