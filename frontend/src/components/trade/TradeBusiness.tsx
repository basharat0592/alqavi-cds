"use client";

/*
 * Trade 1.0 — Business Position (Trade › Business).
 *
 * The owner's window: what is invested in the business and where it is.
 *   Business Summary  — stock + receivable + cash/bank − payable = the business worth.
 *   Balance Sheet     — assets, liabilities and equity, grouped the way a distributor reads them.
 *   Booker Credit     — each booker's credit in the market: his shops, their bills, how old, by company.
 *   Company Credit    — each company's goods still unpaid in the market: booker → shop → bills.
 *   Companies         — what to pay to (or take from) every supplier / company.
 *   Customers         — every customer's balance, credit limit, booker and last payment.
 *   Stock             — the stock left, company → product, at purchase rate and TP, and the margin.
 *   Booker Sale       — each booker's sale, profit and cartons, day by day.
 * Every figure is read from the same ledger / stock as the reports, so they agree.
 */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Loader2, Printer, RefreshCw, Search, AlertTriangle } from 'lucide-react';
import api from '@/lib/axios';
import { ConfirmBox, ACTION_BTN, guardWindowClose, closeTradeWindow } from '@/components/trade/TradeSaleInvoice';

/* ───────────────────────── types ───────────────────────── */
type Acc = { id?: number; acc_id?: string; name: string; amount: number };
type Head = { key: string; label: string; amount: number; rows?: Acc[]; count?: number };
type Pos = {
    upto: string;
    summary: { stock: number; stock_tp: number; receivable: number; payable: number; cash: number; bank: number; loan: number; cash_bank: number;
        sup_adv: number; cust_adv: number; other_rec: number; other_pay: number; worth: number; suppliers_owed: number; customers_owing: number; companies_in_stock: number };
    balance_sheet: { assets: Head[]; liabilities: Head[]; total_assets: number; total_liabilities: number; equity: number; capital: Acc[]; capital_total: number; gain: number; book_stock: number };
    suppliers: { id: number; acc_id: string; name: string; cell: string; to_pay: number; to_receive: number; last_paid: string | null; last_paid_amt: number; last_bill: string | null }[];
    customers: { id: number; acc_id: string; name: string; area: string; cell: string; balance: number; limit: number | null; booker: string; last_paid: string | null; last_paid_amt: number }[];
};
type Bill = { id: string; no: string; date: string; due: string; age: number; late_days: number; net: number; owed: number; companies: { name: string; amount: number }[] };
type Shop = { id: number; acc_id: string; name: string; area: string; cell: string; balance: number; limit: number | null; credit: number; late: number; oldest: number;
    last_paid: string | null; last_paid_amt: number; bills: Bill[] };
type Booker = { id: number | null; name: string; cell: string; active: boolean; credit: number; late: number; bills: number; shop_count: number; buckets: number[];
    companies: { name: string; amount: number }[]; shops: Shop[] };
type Credit = { upto: string; from: string | null; company: string; bucket_labels: string[]; total: number; bills_total: number; late: number; buckets: number[];
    bookers: Booker[]; old: { id: number; acc_id: string; name: string; area: string; cell: string; balance: number; amount: number }[]; old_total: number;
    companies: { name: string; amount: number; by_booker: { name: string; amount: number }[] }[] };
type SItem = { id: number; pid: string; name: string; per: number; qty: number; cost: number; tp: number; cost_value: number; tp_value: number; retail_value: number; min: number; expiry: string | null };
type SCo = { name: string; products: number; in_stock: number; finished: number; low: number; units: number; ctn: number; cost_value: number; tp_value: number; margin: number; items: SItem[] };
type Stock = { date: string; companies: SCo[]; total: { cost_value: number; tp_value: number; margin: number; units: number; products: number; low: number; finished: number } };
type Cell4 = [number, number, number, number];
type Sale = { from: string; to: string; company: string; bookers: { id: string; name: string }[]; days: { date: string; by: Record<string, Cell4>; total: Cell4 }[];
    totals: Record<string, Cell4>; grand: Cell4 };
type Tab = 'summary' | 'balance' | 'credit' | 'company_credit' | 'suppliers' | 'customers' | 'stock' | 'sale';

/* ───────────────────────── helpers ───────────────────────── */
const n0 = (v: number) => Math.round(v || 0).toLocaleString('en-US');
const n2 = (v: number) => (v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rs = (v: number) => `${v < 0 ? '−' : ''}Rs ${n0(Math.abs(v))}`;
const dmy = (iso: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('-') : '—');
const todayIso = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const monthStart = () => todayIso().slice(0, 8) + '01';
const pct = (a: number, b: number) => (b ? (a / b) * 100 : 0);
const ctnPcs = (q: number, per: number) => { if (!per || per <= 1) return n0(q); const c = Math.floor(q / per), p = q % per; return p ? `${c} + ${p}` : `${c}`; };
const AGE_COLORS = ['#16a34a', '#84cc16', '#f59e0b', '#f97316', '#dc2626'];
const AVATAR = ['#2B2F8F', '#0e7490', '#7c3aed', '#be185d', '#b45309', '#15803d', '#1d4ed8', '#9f1239'];
const initials = (s: string) => s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
const DATE = 'h-8 rounded-lg border border-slate-300 bg-white px-2 text-[13px] font-semibold text-slate-800 outline-none focus:border-[#2B2F8F] focus:ring-2 focus:ring-[#2B2F8F]/15';
const CARD = 'rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.06),0_8px_24px_-12px_rgba(43,47,143,0.18)]';
const TH = 'sticky top-0 z-10 whitespace-nowrap border-b border-slate-200 bg-slate-50 px-3 py-2 text-left text-[11.5px] font-bold uppercase tracking-wide text-slate-500';
const TD = 'whitespace-nowrap border-b border-slate-100 px-3 py-2';

const PRINT_CSS = `
.print-only{display:none}
@media print{
  @page{size:A4;margin:9mm}
  .no-print{display:none!important}
  .print-only{display:block!important}
  .biz-root{height:auto!important;background:#fff!important}
  .biz-scroll{overflow:visible!important;height:auto!important;max-height:none!important;flex:none!important}
  .biz-root *{box-shadow:none!important}
  thead th{position:static!important}
}`;

function Avatar({ name, i, size = 36 }: { name: string; i: number; size?: number }) {
    return <span className="flex shrink-0 items-center justify-center rounded-full font-black text-white" style={{ width: size, height: size, fontSize: size * 0.36, background: AVATAR[i % AVATAR.length] }}>{initials(name)}</span>;
}

function Spinner({ text = 'Working it out from the books…' }: { text?: string }) {
    return <div className="flex flex-1 items-center justify-center gap-2 py-16 text-[14px] font-semibold text-slate-500"><Loader2 className="animate-spin" size={18} /> {text}</div>;
}

function SearchBox({ value, onChange, placeholder = 'Enter text to search…' }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
    return (
        <label className="flex h-9 min-w-[240px] flex-1 items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 focus-within:border-[#2B2F8F] focus-within:ring-2 focus-within:ring-[#2B2F8F]/15">
            <Search size={15} className="text-slate-400" />
            <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="h-full flex-1 bg-transparent text-[13.5px] font-semibold outline-none placeholder:font-normal" />
            {value && <button type="button" onClick={() => onChange('')} className="text-[12px] font-bold text-slate-400 hover:text-slate-700">Clear</button>}
        </label>
    );
}

function AgeBar({ values, total, labels, tall }: { values: number[]; total: number; labels: string[]; tall?: boolean }) {
    return (
        <div>
            <div className={`flex w-full overflow-hidden rounded-full bg-slate-100 ${tall ? 'h-3.5' : 'h-2'}`}>
                {values.map((v, i) => v > 0 && <div key={i} title={`${labels[i]}: ${rs(v)}`} style={{ width: `${pct(v, total)}%`, background: AGE_COLORS[i] }} />)}
            </div>
            {tall && (
                <div className="mt-2 grid grid-cols-5 gap-2">
                    {values.map((v, i) => (
                        <div key={i} className="min-w-0 rounded-lg bg-slate-50 px-2 py-1.5">
                            <div className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wide text-slate-500"><span className="h-2 w-2 rounded-full" style={{ background: AGE_COLORS[i] }} />{labels[i]}</div>
                            <div className="truncate text-[14px] font-black tabular-nums text-slate-800">{n0(v)}</div>
                            <div className="text-[10.5px] font-semibold text-slate-400">{pct(v, total).toFixed(1)}%</div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

function ShareBar({ value, max, color = '#2B2F8F' }: { value: number; max: number; color?: string }) {
    return <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, pct(value, max)))}%`, background: color }} /></div>;
}

/* ═════════════════════════ window ═════════════════════════ */
export default function TradeBusiness() {
    const [ask, setAsk] = useState<null | { msg: string; yes: () => void }>(null);
    useEffect(() => { document.title = 'AL-QAVI TRADERS  Trade 1.0  ( Business Position )'; }, []);
    useEffect(() => guardWindowClose(), []);
    const [tab, setTab] = useState<Tab>(() => {
        if (typeof window === 'undefined') return 'summary';
        const t = new URLSearchParams(window.location.search).get('tab') as Tab | null;
        return t && ['summary', 'balance', 'credit', 'company_credit', 'suppliers', 'customers', 'stock', 'sale'].includes(t) ? t : 'summary';
    });

    // Filters.
    const [upto, setUpto] = useState(todayIso());
    const [cFrom, setCFrom] = useState('');
    const [company, setCompany] = useState('');
    const [sFrom, setSFrom] = useState(monthStart());
    const [sTo, setSTo] = useState(todayIso());
    const [nonce, setNonce] = useState(0);
    const [companies, setCompanies] = useState<{ id: number; name: string }[]>([]);
    useEffect(() => {
        (async () => {
            const all: any[] = [];
            try {
                for (let page = 1; page <= 20; page++) {
                    const { data } = await api.get('v1/company/companies/', { params: { page, page_size: 100 } });
                    if (Array.isArray(data)) { all.push(...data); break; }
                    all.push(...(data.results || [])); if (!data.next) break;
                }
            } catch { /* none */ }
            setCompanies(all.map((c) => ({ id: c.id, name: c.name })).sort((a, b) => a.name.localeCompare(b.name)));
        })();
    }, []);

    // Data, each loaded when a tab needs it.
    const [err, setErr] = useState('');
    const [pos, setPos] = useState<{ k: string; d: Pos } | null>(null);
    const [credit, setCredit] = useState<{ k: string; d: Credit } | null>(null);
    const [stock, setStock] = useState<{ k: string; d: Stock } | null>(null);
    const [sale, setSale] = useState<{ k: string; d: Sale } | null>(null);
    const needPos = ['summary', 'balance', 'suppliers', 'customers'].includes(tab);
    const needCredit = ['summary', 'credit', 'company_credit'].includes(tab);
    const posKey = `${upto}|${nonce}`;
    const creditKey = `${upto}|${cFrom}|${company}|${nonce}`;
    const stockKey = `${nonce}`;
    const saleKey = `${sFrom}|${sTo}|${company}|${nonce}`;
    // Only the answer for the latest choice is kept (an older, slower answer is dropped).
    const latest = useRef({ pos: '', credit: '', stock: '', sale: '' });
    latest.current = { pos: posKey, credit: creditKey, stock: stockKey, sale: saleKey };
    useEffect(() => { setErr(''); }, [tab]);
    const fail = (e: any) => setErr(e?.response?.status === 403 ? 'You have no right on Business Position (User Permissions).' : (e?.response?.data?.detail || 'Could not load — check the internet and Refresh.'));
    useEffect(() => {
        if (!needPos || pos?.k === posKey) return;
        setPos(null); setErr('');
        api.get('v1/sales/trade-business/position/', { params: { upto, fresh: nonce ? 1 : undefined } }).then(({ data }) => { if (latest.current.pos === posKey) setPos({ k: posKey, d: data }); }).catch((e) => { if (latest.current.pos === posKey) fail(e); });
    }, [tab, posKey]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => {
        if (!needCredit || credit?.k === creditKey) return;
        setCredit(null); setErr('');
        api.get('v1/sales/trade-business/credit/', { params: { upto, from: cFrom || undefined, company: company || undefined } }).then(({ data }) => { if (latest.current.credit === creditKey) setCredit({ k: creditKey, d: data }); }).catch((e) => { if (latest.current.credit === creditKey) fail(e); });
    }, [tab, creditKey]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => {
        if (tab !== 'stock' || stock?.k === stockKey) return;
        setStock(null); setErr('');
        api.get('v1/sales/trade-business/stock/').then(({ data }) => { if (latest.current.stock === stockKey) setStock({ k: stockKey, d: data }); }).catch((e) => { if (latest.current.stock === stockKey) fail(e); });
    }, [tab, stockKey]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => {
        if (tab !== 'sale' || sale?.k === saleKey) return;
        setSale(null); setErr('');
        api.get('v1/sales/trade-business/booker-sale/', { params: { from: sFrom, to: sTo, company: company || undefined } }).then(({ data }) => { if (latest.current.sale === saleKey) setSale({ k: saleKey, d: data }); }).catch((e) => { if (latest.current.sale === saleKey) fail(e); });
    }, [tab, saleKey]); // eslint-disable-line react-hooks/exhaustive-deps

    const tabs: { v: Tab; label: string }[] = [
        { v: 'summary', label: 'Business Summary' }, { v: 'balance', label: 'Balance Sheet' }, { v: 'credit', label: 'Booker Credit' },
        { v: 'company_credit', label: 'Company Credit' }, { v: 'suppliers', label: 'Companies (Pay / Take)' }, { v: 'customers', label: 'Customers' },
        { v: 'stock', label: 'Stock' }, { v: 'sale', label: 'Booker Sale & Profit' },
    ];
    const coSelect = (
        <select value={company} onChange={(e) => setCompany(e.target.value)} className={`${DATE} max-w-[220px]`} title="Only this company's goods">
            <option value="">All companies</option>
            {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
    );
    const posOk = needPos && pos?.k === posKey ? pos.d : null;
    const creditOk = needCredit && credit?.k === creditKey ? credit.d : null;

    return (
        <div className="biz-root flex h-screen flex-col bg-[#eef0fa] font-sans text-slate-900">
            <style>{PRINT_CSS}</style>
            <div className="no-print flex shrink-0 items-center gap-2 border-b border-[#9da1d8] bg-gradient-to-r from-[#c9d6f5] via-[#dfe7fb] to-[#c9d6f5] px-3 py-1">
                <span className="flex h-5 w-5 items-center justify-center rounded bg-emerald-600 text-[10px] font-black text-white">AQ</span>
                <span className="text-[13px] font-semibold text-slate-800">AL-QAVI TRADERS&nbsp;&nbsp;&nbsp;Trade 1.0&nbsp;&nbsp;( Business Position )</span>
            </div>

            {/* Tabs */}
            <div className="no-print flex shrink-0 items-end gap-1 overflow-x-auto border-b border-[#c5c9ee] bg-[#e3e6f8] px-3 pt-2">
                {tabs.map((t) => (
                    <button key={t.v} type="button" onClick={() => setTab(t.v)}
                        className={`relative -mb-px h-9 shrink-0 rounded-t-lg border px-3.5 text-[13.5px] font-bold transition ${tab === t.v
                            ? 'border-[#c5c9ee] border-b-[#eef0fa] bg-[#eef0fa] text-[#2B2F8F]'
                            : 'border-transparent text-slate-600 hover:bg-white/60 hover:text-slate-900'}`}>
                        {t.label}
                        {t.v === 'credit' && <span className="ml-1.5 rounded-full bg-amber-500 px-1.5 py-px text-[10px] font-black text-white">★</span>}
                    </button>
                ))}
            </div>

            {/* Filters */}
            <div className="no-print flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5">
                {(needPos || needCredit) && (
                    <label className="flex items-center gap-2 text-[12.5px] font-bold text-slate-600">As on <input type="date" value={upto} max={todayIso()} onChange={(e) => setUpto(e.target.value || todayIso())} className={DATE} /></label>
                )}
                {needCredit && tab !== 'summary' && (
                    <>
                        <label className="flex items-center gap-2 text-[12.5px] font-bold text-slate-600" title="Only the bills from this date (date-wise credit). Empty = all bills.">
                            Bills from <input type="date" value={cFrom} max={upto} onChange={(e) => setCFrom(e.target.value)} className={DATE} />
                            {cFrom && <button type="button" onClick={() => setCFrom('')} className="text-[11.5px] font-bold text-slate-400 hover:text-slate-700">all</button>}
                        </label>
                        {tab === 'credit' && coSelect}
                    </>
                )}
                {tab === 'sale' && (
                    <>
                        <label className="flex items-center gap-2 text-[12.5px] font-bold text-slate-600">From <input type="date" value={sFrom} onChange={(e) => setSFrom(e.target.value || monthStart())} className={DATE} /></label>
                        <label className="flex items-center gap-2 text-[12.5px] font-bold text-slate-600">To <input type="date" value={sTo} onChange={(e) => setSTo(e.target.value || todayIso())} className={DATE} /></label>
                        <div className="flex gap-1">
                            {[['This month', monthStart(), todayIso()], ['Last 7 days', new Date(Date.now() - 6 * 864e5).toISOString().slice(0, 10), todayIso()], ['Today', todayIso(), todayIso()]].map(([l, f, t]) => (
                                <button key={l} type="button" onClick={() => { setSFrom(f); setSTo(t); }} className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-[12px] font-bold text-slate-600 hover:border-[#2B2F8F] hover:text-[#2B2F8F]">{l}</button>
                            ))}
                        </div>
                        {coSelect}
                    </>
                )}
                <span className="flex-1" />
                <button type="button" onClick={() => setNonce((n) => n + 1)} title="Work the figures out again from the books"
                    className="flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-[13px] font-bold text-slate-700 hover:border-[#2B2F8F] hover:text-[#2B2F8F]"><RefreshCw size={14} /> Refresh</button>
                <button type="button" onClick={() => window.print()} className="flex h-9 items-center gap-1.5 rounded-lg border border-[#2B2F8F] bg-[#2B2F8F] px-3 text-[13px] font-bold text-white hover:bg-[#23277a]"><Printer size={14} /> Print</button>
                <button type="button" onClick={() => setAsk({ msg: 'Do you want to Close the Form ?', yes: closeTradeWindow })} className={ACTION_BTN}><span className="underline">C</span>lose</button>
            </div>

            <div className="biz-scroll flex min-h-0 flex-1 flex-col overflow-auto px-4 pb-4">
                {err ? <div className="m-auto flex items-center gap-2 rounded-xl bg-red-50 px-4 py-3 text-[14px] font-semibold text-red-700"><AlertTriangle size={18} /> {err}</div> : <>
                    {tab === 'summary' && (posOk ? <SummaryTab p={posOk} c={creditOk} go={setTab} /> : <Spinner />)}
                    {tab === 'balance' && (posOk ? <BalanceTab p={posOk} /> : <Spinner />)}
                    {tab === 'credit' && (creditOk ? <CreditTab c={creditOk} /> : <Spinner text="Working out every booker's credit…" />)}
                    {tab === 'company_credit' && (creditOk ? <CompanyCreditTab c={creditOk} /> : <Spinner text="Working out every company's credit…" />)}
                    {tab === 'suppliers' && (posOk ? <SuppliersTab p={posOk} /> : <Spinner />)}
                    {tab === 'customers' && (posOk ? <CustomersTab p={posOk} /> : <Spinner />)}
                    {tab === 'stock' && (stock?.k === stockKey ? <StockTab s={stock.d} /> : <Spinner text="Counting the stock…" />)}
                    {tab === 'sale' && (sale?.k === saleKey ? <SaleTab s={sale.d} /> : <Spinner text="Adding up every booker's sale…" />)}
                </>}
            </div>
            {ask && <ConfirmBox msg={ask.msg} onNo={() => setAsk(null)} onYes={() => { const fn = ask.yes; setAsk(null); fn(); }} />}
        </div>
    );
}

function PrintHead({ title, sub }: { title: string; sub: string }) {
    return (
        <div className="print-only mb-3 border-b-2 border-slate-800 pb-2">
            <div className="text-[22px] font-black text-[#2B2F8F]">AL-QAVI TRADERS</div>
            <div className="flex justify-between text-[13px] font-semibold"><span>{title}</span><span>{sub}</span></div>
        </div>
    );
}

/* ═════════════════════════ Business Summary ═════════════════════════ */
function SummaryTab({ p, c, go }: { p: Pos; c: Credit | null; go: (t: Tab) => void }) {
    const s = p.summary;
    const tiles: { label: string; value: number; sub: string; color: string; tab: Tab; sign: '+' | '−' }[] = [
        { label: 'Stock Value', value: s.stock, sub: `${s.companies_in_stock} companies · at purchase rate`, color: '#2B2F8F', tab: 'stock', sign: '+' },
        { label: 'Receivable Amount', value: s.receivable, sub: `${s.customers_owing} customers owe`, color: '#d97706', tab: 'credit', sign: '+' },
        { label: 'Petty Cash (cash in hand)', value: s.cash, sub: 'cash account', color: s.cash < 0 ? '#dc2626' : '#059669', tab: 'balance', sign: '+' },
        { label: 'Bank & Cheques', value: s.bank, sub: 'bank accounts, cheques in hand', color: '#0e7490', tab: 'balance', sign: '+' },
        { label: 'Payable Amount', value: s.payable, sub: `${s.suppliers_owed} companies to pay`, color: '#dc2626', tab: 'suppliers', sign: '−' },
    ];
    const extra: [string, number, '+' | '−'][] = [];
    if (s.sup_adv) extra.push(['Advance paid to companies', s.sup_adv, '+']);
    if (s.other_rec) extra.push(['Advances & other receivables', s.other_rec, '+']);
    if (s.cust_adv) extra.push(['Advance received from customers', s.cust_adv, '−']);
    if (s.loan) extra.push(['Bank loan / credit card', s.loan, '−']);
    if (s.other_pay) extra.push(['Other payables (freight etc.)', s.other_pay, '−']);
    const top = c ? c.bookers.filter((b) => b.credit > 0).slice(0, 7) : [];
    const maxB = top.length ? top[0].credit : 1;
    return (
        <div className="flex flex-col gap-4">
            <PrintHead title="Business Summary" sub={`As on ${dmy(p.upto)}`} />
            {/* Hero */}
            <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#2B2F8F] via-[#353aa6] to-[#4b3fb0] p-5 text-white shadow-[0_12px_32px_-12px_rgba(43,47,143,0.55)]">
                <div className="text-[12px] font-bold uppercase tracking-[0.18em] text-indigo-200">Investment in the business · as on {dmy(p.upto)}</div>
                <div className="mt-1 text-[40px] font-black leading-tight tabular-nums">{rs(s.worth)}</div>
                <div className="text-[13px] font-semibold text-indigo-100">Your money in the business after every company is paid and every customer has paid you.</div>
                <div className="mt-4 flex flex-wrap items-center gap-1.5 text-[12.5px] font-bold">
                    {[...tiles.map((t) => [t.label.split(' (')[0], t.value, t.sign] as [string, number, string]), ...extra].map(([l, v, sg], i) => (
                        <span key={l} className="flex items-center gap-1.5">
                            {(i > 0 || (sg === '−') !== (v < 0)) && <span className="text-indigo-300">{(sg === '−') !== (v < 0) ? '−' : '+'}</span>}
                            <span className="rounded-lg px-2.5 py-1 ring-1 ring-white/15" style={{ background: 'rgba(255,255,255,0.12)' }}>{l} <span className="tabular-nums text-white">{n0(Math.abs(v))}</span></span>
                        </span>
                    ))}
                    <span className="text-indigo-300">=</span>
                    <span className="rounded-lg bg-white px-2.5 py-1 tabular-nums text-[#2B2F8F]">{n0(s.worth)}</span>
                </div>
            </div>

            {/* Tiles */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                {tiles.map((t) => (
                    <button key={t.label} type="button" onClick={() => go(t.tab)}
                        className={`${CARD} group relative overflow-hidden px-4 py-3 text-left transition hover:-translate-y-0.5 hover:shadow-lg`}>
                        <span className="absolute inset-y-0 left-0 w-1" style={{ background: t.color }} />
                        <div className="text-[11.5px] font-bold uppercase tracking-wide text-slate-500">{t.label}</div>
                        <div className="mt-0.5 text-[24px] font-black tabular-nums" style={{ color: t.color }}>{n0(t.value)}</div>
                        <div className="flex items-center justify-between text-[11.5px] font-semibold text-slate-400"><span className="truncate">{t.sub}</span><ChevronRight size={14} className="opacity-0 transition group-hover:opacity-100" /></div>
                    </button>
                ))}
            </div>

            <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
                {/* Booker credit at a glance */}
                <div className={`${CARD} p-4`}>
                    <div className="mb-3 flex items-center justify-between">
                        <div><div className="text-[15px] font-black text-slate-800">Booker ka market credit</div><div className="text-[12px] font-semibold text-slate-400">Bills still owed by the shops, by booker</div></div>
                        <button type="button" onClick={() => go('credit')} className="rounded-lg bg-amber-50 px-3 py-1.5 text-[12.5px] font-bold text-amber-700 hover:bg-amber-100">Full detail →</button>
                    </div>
                    {!c ? <Spinner text="Loading booker credit…" /> : (
                        <div className="flex flex-col gap-2.5">
                            {top.map((b, i) => (
                                <div key={String(b.id)} className="flex items-center gap-3">
                                    <Avatar name={b.name} i={i} size={32} />
                                    <div className="min-w-0 flex-1">
                                        <div className="flex items-baseline justify-between gap-2"><span className="truncate text-[13.5px] font-bold">{b.name}</span><span className="text-[14px] font-black tabular-nums text-amber-600">{rs(b.credit)}</span></div>
                                        <ShareBar value={b.credit} max={maxB} color="#f59e0b" />
                                    </div>
                                </div>
                            ))}
                            {c.old_total > 0 && <div className="flex justify-between border-t border-dashed border-slate-200 pt-2 text-[12.5px] font-semibold text-slate-500"><span>Old balances (no booker)</span><span className="tabular-nums">{rs(c.old_total)}</span></div>}
                            <div className="flex justify-between border-t border-slate-200 pt-2 text-[14px] font-black"><span>Total market credit</span><span className="tabular-nums text-amber-700">{rs(c.total)}</span></div>
                        </div>
                    )}
                </div>
                {/* Stock and sale value */}
                <div className={`${CARD} flex flex-col gap-3 p-4`}>
                    <div className="text-[15px] font-black text-slate-800">Stock: bought at → will sell at</div>
                    <div className="grid grid-cols-3 gap-2">
                        <div className="rounded-xl bg-slate-50 p-3"><div className="text-[11px] font-bold uppercase text-slate-500">Purchase value</div><div className="text-[18px] font-black tabular-nums text-[#2B2F8F]">{n0(s.stock)}</div></div>
                        <div className="rounded-xl bg-slate-50 p-3"><div className="text-[11px] font-bold uppercase text-slate-500">Sale value (TP)</div><div className="text-[18px] font-black tabular-nums text-emerald-700">{n0(s.stock_tp)}</div></div>
                        <div className="rounded-xl bg-emerald-50 p-3"><div className="text-[11px] font-bold uppercase text-emerald-700">Margin in stock</div><div className="text-[18px] font-black tabular-nums text-emerald-700">{n0(s.stock_tp - s.stock)}</div><div className="text-[11px] font-bold text-emerald-600">{pct(s.stock_tp - s.stock, s.stock_tp).toFixed(1)}% of TP</div></div>
                    </div>
                    <button type="button" onClick={() => go('stock')} className="self-start rounded-lg bg-indigo-50 px-3 py-1.5 text-[12.5px] font-bold text-[#2B2F8F] hover:bg-indigo-100">Stock company-wise →</button>
                    {s.cash < 0 && (
                        <div className="mt-auto flex gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-[12.5px] font-semibold text-red-700">
                            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                            <span>Cash in hand is <b>negative ({n0(s.cash)})</b> in the books. Cash cannot be below zero, so some entries are posted wrong — often a bank deposit, or a payment from the bank, entered as from cash. Check Ledger 12040001 (Cash). Cash + bank together are {n0(s.cash_bank)}.</span>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

/* ═════════════════════════ Balance Sheet ═════════════════════════ */
function BalanceTab({ p }: { p: Pos }) {
    const b = p.balance_sheet;
    const [open, setOpen] = useState<Set<string>>(new Set());
    const toggle = (k: string) => setOpen((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
    const section = (title: string, heads: Head[], total: number, totalLabel: string) => (
        <>
            <tr><td colSpan={2} className="bg-indigo-50/70 px-4 py-2 text-[14px] font-black text-[#2B2F8F]">{title}</td></tr>
            {heads.map((h) => {
                const can = !!h.rows?.length;
                return [
                    <tr key={h.key} onClick={() => can && toggle(h.key)} className={can ? 'cursor-pointer hover:bg-slate-50' : ''}>
                        <td className="border-b border-slate-100 py-2 pl-8 pr-3 text-[13.5px] font-semibold text-slate-700">
                            <span className="inline-flex items-center gap-1">{can ? (open.has(h.key) ? <ChevronDown size={14} /> : <ChevronRight size={14} />) : <span className="w-3.5" />}{h.label}{h.count != null && <span className="text-[11.5px] font-semibold text-slate-400"> · {h.count} accounts</span>}</span>
                        </td>
                        <td className={`border-b border-slate-100 px-4 py-2 text-right text-[13.5px] font-bold tabular-nums ${h.amount < 0 ? 'text-red-600' : ''}`}>{n2(h.amount)}</td>
                    </tr>,
                    ...(open.has(h.key) ? (h.rows || []).map((r, i) => (
                        <tr key={`${h.key}-${i}`} className="bg-slate-50/60 text-[12.5px] text-slate-500">
                            <td className="border-b border-slate-100 py-1.5 pl-16 pr-3">{r.acc_id ? <span className="mr-2 font-mono text-slate-400">{r.acc_id}</span> : null}{r.name}</td>
                            <td className={`border-b border-slate-100 px-4 py-1.5 text-right tabular-nums ${r.amount < 0 ? 'text-red-600' : ''}`}>{n2(r.amount)}</td>
                        </tr>
                    )) : []),
                ];
            })}
            <tr><td className="px-4 py-2 text-right text-[13px] font-bold text-slate-600">{totalLabel}</td><td className="border-t-2 border-slate-700 px-4 py-2 text-right text-[14px] font-black tabular-nums">{n2(total)}</td></tr>
        </>
    );
    return (
        <div className={`${CARD} mx-auto w-full max-w-[880px] p-6`}>
            <div className="flex items-end justify-between border-b border-slate-200 pb-3">
                <div><div className="text-[26px] font-light text-[#4a64c8]">AL-QAVI TRADERS</div><div className="text-[15px] font-semibold text-slate-700">Balance Sheet</div><div className="text-[13px] text-slate-500">As on {dmy(p.upto)}</div></div>
                <div className="text-right text-[12px] text-slate-400">click a line to see its accounts</div>
            </div>
            <table className="mt-2 w-full border-collapse">
                <thead><tr><th className="border-b-2 border-slate-300 px-4 py-2 text-left text-[13px] font-bold">Account Title</th><th className="border-b-2 border-slate-300 px-4 py-2 text-right text-[13px] font-bold">Figures</th></tr></thead>
                <tbody>
                    {section('Assets', b.assets, b.total_assets, 'Total Assets')}
                    {section('Liabilities', b.liabilities, b.total_liabilities, 'Total Liabilities')}
                    <tr><td className="rounded-l-lg bg-[#2B2F8F] px-4 py-2.5 text-[15px] font-black text-white">Total Equity (business worth)</td><td className="rounded-r-lg bg-[#2B2F8F] px-4 py-2.5 text-right text-[16px] font-black tabular-nums text-white">{n2(b.equity)}</td></tr>
                </tbody>
            </table>
            <div className="mt-6 rounded-xl border border-slate-200 p-4">
                <div className="mb-2 text-[13.5px] font-black text-slate-700">Capital put in by the partners (books)</div>
                <table className="w-full text-[13px]"><tbody>
                    {b.capital.map((r) => <tr key={r.acc_id}><td className="py-1 text-slate-600"><span className="mr-2 font-mono text-slate-400">{r.acc_id}</span>{r.name}</td><td className={`py-1 text-right tabular-nums ${r.amount < 0 ? 'text-red-600' : ''}`}>{n2(r.amount)}</td></tr>)}
                    <tr className="font-bold"><td className="border-t border-slate-300 py-1.5">Total capital and retained earnings</td><td className="border-t border-slate-300 py-1.5 text-right tabular-nums">{n2(b.capital_total)}</td></tr>
                    <tr className={`font-black ${b.gain < 0 ? 'text-red-600' : 'text-emerald-700'}`}><td className="py-1.5">{b.gain < 0 ? 'Loss' : 'Gain'} on it (equity − capital)</td><td className="py-1.5 text-right tabular-nums">{n2(b.gain)}</td></tr>
                </tbody></table>
                {Math.abs(b.book_stock - (b.assets.find((a) => a.key === 'stock')?.amount || 0)) >= 1 && (
                    <div className="mt-2 text-[11.5px] font-semibold text-slate-400">Inventory is the stock counted in the godown (batches at purchase rate). The Inventory account in the books shows {n2(b.book_stock)}.</div>
                )}
            </div>
        </div>
    );
}

/* ═════════════════════════ Booker Credit ═════════════════════════ */
function CreditTab({ c }: { c: Credit }) {
    const list = c.bookers;
    const [sel, setSel] = useState<string>(() => String((list.find((b) => b.credit > 0) || list[0])?.id ?? 'old'));
    const [view, setView] = useState<'shops' | 'dates' | 'companies'>('shops');
    const [q, setQ] = useState('');
    const [open, setOpen] = useState<Set<number>>(new Set());
    const [lateOnly, setLateOnly] = useState(false);
    useEffect(() => { setOpen(new Set()); setQ(''); }, [sel]);
    const b = list.find((x) => String(x.id) === sel) || null;
    const max = Math.max(1, ...list.map((x) => x.credit));
    const shops = useMemo(() => {
        if (!b) return [];
        const t = q.trim().toLowerCase();
        return b.shops.filter((s) => (!t || `${s.acc_id} ${s.name} ${s.area} ${s.cell}`.toLowerCase().includes(t)) && (!lateOnly || s.late > 0));
    }, [b, q, lateOnly]);
    const byDate = useMemo(() => {
        if (!b) return [];
        const m = new Map<string, { n: number; owed: number; shops: Set<number> }>();
        b.shops.forEach((s) => s.bills.forEach((x) => { const e = m.get(x.date) || { n: 0, owed: 0, shops: new Set<number>() }; e.n++; e.owed += x.owed; e.shops.add(s.id); m.set(x.date, e); }));
        let run = 0;
        return [...m.entries()].sort((a, z) => a[0].localeCompare(z[0])).map(([d, e]) => { run += e.owed; return { d, n: e.n, owed: e.owed, shops: e.shops.size, run }; });
    }, [b]);
    const notDue = c.total - c.late;
    const kpis: [string, string, string][] = [
        ['Total market credit', rs(c.total), 'text-amber-600'],
        ['Late (more than 15 days)', rs(c.late), 'text-red-600'],
        ['Not due yet', rs(notDue), 'text-emerald-700'],
        ['Shops owing', String(list.reduce((s, x) => s + x.shop_count, 0) + c.old.length), 'text-[#2B2F8F]'],
    ];
    const filt = [c.company && `company ${c.company}`, c.from && `bills from ${dmy(c.from)}`].filter(Boolean).join(' · ');
    return (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
            <div className="no-print grid shrink-0 grid-cols-2 gap-3 lg:grid-cols-4">
                {kpis.map(([l, v, cl]) => (
                    <div key={l} className={`${CARD} px-4 py-3`}><div className="text-[11.5px] font-bold uppercase tracking-wide text-slate-500">{l}</div><div className={`text-[22px] font-black tabular-nums ${cl}`}>{v}</div></div>
                ))}
            </div>
            <div className={`${CARD} no-print shrink-0 px-4 py-3`}>
                <div className="mb-2 flex items-center justify-between text-[12.5px] font-bold text-slate-600"><span>How old is the credit (days since the bill)</span><span className="text-slate-400">As on {dmy(c.upto)}{filt ? ` · ${filt}` : ''}</span></div>
                <AgeBar values={c.buckets} total={c.bills_total} labels={c.bucket_labels} tall />
            </div>

            <div className="no-print grid min-h-[520px] flex-1 gap-3 lg:grid-cols-[340px_1fr]">
                {/* Bookers */}
                <div className={`${CARD} flex min-h-0 flex-col overflow-hidden`}>
                    <div className="border-b border-slate-100 px-4 py-3"><div className="text-[15px] font-black">Bookers</div><div className="text-[12px] font-semibold text-slate-400">click a booker for his shops and bills</div></div>
                    <div className="min-h-0 flex-1 overflow-auto p-2">
                        {list.map((x, i) => {
                            const on = String(x.id) === sel;
                            return (
                                <button key={String(x.id)} type="button" onClick={() => setSel(String(x.id))}
                                    className={`mb-1 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition ${on ? 'bg-[#2B2F8F] text-white shadow-md' : 'hover:bg-slate-50'}`}>
                                    <Avatar name={x.name} i={i} />
                                    <div className="min-w-0 flex-1">
                                        <div className="flex items-baseline justify-between gap-2">
                                            <span className="truncate text-[13.5px] font-bold">{x.name}</span>
                                            <span className={`shrink-0 text-[14px] font-black tabular-nums ${on ? 'text-amber-300' : x.credit ? 'text-amber-600' : 'text-slate-300'}`}>{n0(x.credit)}</span>
                                        </div>
                                        <div className={`mt-1 flex h-1.5 overflow-hidden rounded-full ${on ? 'bg-white/20' : 'bg-slate-100'}`}>
                                            <div style={{ width: `${pct(x.late, max)}%`, background: '#ef4444' }} />
                                            <div style={{ width: `${pct(x.credit - x.late, max)}%`, background: on ? '#fcd34d' : '#f59e0b' }} />
                                        </div>
                                        <div className={`mt-1 text-[11px] font-semibold ${on ? 'text-indigo-200' : 'text-slate-400'}`}>{x.shop_count} shops · {x.bills} bills{x.late ? ` · late ${n0(x.late)}` : ''}</div>
                                    </div>
                                </button>
                            );
                        })}
                        {c.old.length > 0 && (
                            <button type="button" onClick={() => setSel('old')}
                                className={`mt-1 flex w-full items-center gap-3 rounded-xl border border-dashed px-3 py-2.5 text-left ${sel === 'old' ? 'border-[#2B2F8F] bg-[#2B2F8F] text-white' : 'border-slate-300 hover:bg-slate-50'}`}>
                                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-200 text-[13px] font-black text-slate-500">OB</span>
                                <div className="min-w-0 flex-1"><div className="flex justify-between"><span className="text-[13px] font-bold">Old balances</span><span className="font-black tabular-nums">{n0(c.old_total)}</span></div>
                                    <div className={`text-[11px] font-semibold ${sel === 'old' ? 'text-indigo-200' : 'text-slate-400'}`}>{c.old.length} shops · before these bills, no booker</div></div>
                            </button>
                        )}
                    </div>
                    <div className="flex justify-between border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-[13.5px] font-black"><span>{list.length} bookers</span><span className="tabular-nums">SUM = {n2(c.total)}</span></div>
                </div>

                {/* Detail */}
                <div className={`${CARD} flex min-h-0 flex-col overflow-hidden`}>
                    {sel === 'old' ? <OldBalances c={c} /> : !b ? <div className="m-auto text-slate-400">Choose a booker.</div> : <>
                        <div className="flex flex-wrap items-center gap-4 border-b border-slate-100 bg-gradient-to-r from-indigo-50/80 to-white px-5 py-4">
                            <Avatar name={b.name} i={list.indexOf(b)} size={48} />
                            <div className="min-w-0">
                                <div className="text-[19px] font-black">{b.name}</div>
                                <div className="text-[12.5px] font-semibold text-slate-500">{b.cell || 'no cell no.'} · {b.shop_count} shops · {b.bills} bills owed</div>
                            </div>
                            <span className="flex-1" />
                            <div className="text-right"><div className="text-[11px] font-bold uppercase text-slate-500">Credit in market</div><div className="text-[26px] font-black tabular-nums text-amber-600">{rs(b.credit)}</div></div>
                            <div className="text-right"><div className="text-[11px] font-bold uppercase text-slate-500">Late</div><div className="text-[18px] font-black tabular-nums text-red-600">{n0(b.late)}</div></div>
                        </div>
                        <div className="grid gap-4 border-b border-slate-100 px-5 py-3 lg:grid-cols-2">
                            <div><div className="mb-1.5 text-[11.5px] font-bold uppercase text-slate-500">How old</div><AgeBar values={b.buckets} total={b.credit} labels={c.bucket_labels} />
                                <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11.5px] font-semibold text-slate-500">{b.buckets.map((v, i) => v > 0 && <span key={i}><span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: AGE_COLORS[i] }} />{c.bucket_labels[i]} <b className="tabular-nums text-slate-700">{n0(v)}</b></span>)}</div></div>
                            <div><div className="mb-1.5 text-[11.5px] font-bold uppercase text-slate-500">By company</div>
                                <div className="flex flex-col gap-1">{b.companies.slice(0, 4).map((co) => (
                                    <div key={co.name} className="grid grid-cols-[1fr_90px_80px] items-center gap-2 text-[12px]"><span className="truncate font-semibold">{co.name}</span><ShareBar value={co.amount} max={b.credit} color="#6366f1" /><span className="text-right font-bold tabular-nums">{n0(co.amount)}</span></div>
                                ))}{b.companies.length > 4 && <button type="button" onClick={() => setView('companies')} className="self-start text-[11.5px] font-bold text-[#2B2F8F]">+ {b.companies.length - 4} more</button>}</div></div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 px-5 py-2.5">
                            {([['shops', 'Shops'], ['dates', 'Bills by date'], ['companies', 'Companies']] as const).map(([v, l]) => (
                                <button key={v} type="button" onClick={() => setView(v)} className={`h-8 rounded-lg px-3 text-[12.5px] font-bold ${view === v ? 'bg-[#2B2F8F] text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>{l}</button>
                            ))}
                            {view === 'shops' && <>
                                <span className="w-2" />
                                <SearchBox value={q} onChange={setQ} placeholder="Search shop, area, cell…" />
                                <label className="flex items-center gap-1.5 text-[12.5px] font-bold text-slate-600"><input type="checkbox" checked={lateOnly} onChange={(e) => setLateOnly(e.target.checked)} className="h-4 w-4 accent-red-600" /> Late only</label>
                                <button type="button" onClick={() => setOpen(open.size ? new Set() : new Set(shops.map((s) => s.id)))} className="text-[12px] font-bold text-[#2B2F8F]">{open.size ? 'Close all' : 'Open all bills'}</button>
                            </>}
                        </div>
                        <div className="min-h-0 flex-1 overflow-auto">
                            {view === 'shops' && (
                                <table className="w-full border-collapse text-[13px]">
                                    <thead><tr>{['Shop', 'Bills', 'Credit', 'Late', 'Oldest', 'Last paid', 'Limit'].map((h, i) => <th key={h} className={`${TH} ${i >= 1 && i !== 5 ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
                                    <tbody>
                                        {shops.map((s) => [
                                            <tr key={s.id} onClick={() => setOpen((o) => { const n = new Set(o); n.has(s.id) ? n.delete(s.id) : n.add(s.id); return n; })} className="cursor-pointer hover:bg-indigo-50/50">
                                                <td className={`${TD} max-w-[330px]`}>
                                                    <div className="flex items-center gap-1 truncate font-semibold">{open.has(s.id) ? <ChevronDown size={14} className="shrink-0" /> : <ChevronRight size={14} className="shrink-0" />}<span className="font-mono text-[11.5px] text-slate-400">{s.acc_id}</span> <span className="truncate">{s.name}</span></div>
                                                    <div className="truncate pl-[18px] text-[11.5px] text-slate-400">{[s.area, s.cell].filter(Boolean).join(' · ') || '—'}</div>
                                                </td>
                                                <td className={`${TD} text-right`}>{s.bills.length}</td>
                                                <td className={`${TD} text-right font-black tabular-nums text-amber-700`}>{n0(s.credit)}</td>
                                                <td className={`${TD} text-right tabular-nums ${s.late ? 'font-bold text-red-600' : 'text-slate-300'}`}>{s.late ? n0(s.late) : '—'}</td>
                                                <td className={`${TD} text-right`}><span className="whitespace-nowrap rounded-full px-2 py-0.5 text-[11.5px] font-bold text-white" style={{ background: AGE_COLORS[s.oldest <= 15 ? 0 : s.oldest <= 30 ? 1 : s.oldest <= 60 ? 2 : s.oldest <= 90 ? 3 : 4] }}>{s.oldest} d</span></td>
                                                <td className={`${TD} text-slate-500`}>{s.last_paid ? <>{dmy(s.last_paid)} <span className="tabular-nums text-slate-400">({n0(s.last_paid_amt)})</span></> : 'never'}</td>
                                                <td className={`${TD} text-right tabular-nums ${s.limit && s.balance > s.limit ? 'font-bold text-red-600' : 'text-slate-400'}`}>{s.limit ? n0(s.limit) : '—'}</td>
                                            </tr>,
                                            open.has(s.id) && (
                                                <tr key={`${s.id}-b`}><td colSpan={7} className="border-b border-slate-200 bg-slate-50/80 px-8 py-2">
                                                    <BillsTable bills={s.bills} />
                                                    {Math.abs(s.balance - s.credit) >= 1 && <div className="mt-1 text-[11.5px] font-semibold text-slate-400">The shop&apos;s whole balance is {n2(s.balance)} (bills of other bookers or old balance too).</div>}
                                                </td></tr>
                                            ),
                                        ])}
                                        {!shops.length && <tr><td colSpan={7} className="py-10 text-center text-slate-400">{b.shops.length ? 'No shop matches.' : 'Nothing owed on his bills.'}</td></tr>}
                                    </tbody>
                                    <tfoot><tr className="sticky bottom-0 bg-slate-100 font-black"><td className="px-3 py-2">{shops.length} shops</td><td className="px-3 py-2 text-right">{shops.reduce((a, s) => a + s.bills.length, 0)}</td><td className="px-3 py-2 text-right tabular-nums text-amber-700">{n2(shops.reduce((a, s) => a + s.credit, 0))}</td><td className="px-3 py-2 text-right tabular-nums text-red-600">{n0(shops.reduce((a, s) => a + s.late, 0))}</td><td colSpan={3} /></tr></tfoot>
                                </table>
                            )}
                            {view === 'dates' && (
                                <table className="w-full border-collapse text-[13px]">
                                    <thead><tr>{['Bill date', 'Age', 'Bills', 'Shops', 'Credit', 'Running total'].map((h, i) => <th key={h} className={`${TH} ${i >= 1 ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
                                    <tbody>{byDate.map((r) => {
                                        const age = Math.round((+new Date(c.upto) - +new Date(r.d)) / 864e5);
                                        return <tr key={r.d} className="hover:bg-slate-50"><td className={`${TD} font-semibold`}>{dmy(r.d)}</td><td className={`${TD} text-right text-slate-500`}>{age} days</td><td className={`${TD} text-right`}>{r.n}</td><td className={`${TD} text-right`}>{r.shops}</td><td className={`${TD} text-right font-bold tabular-nums text-amber-700`}>{n0(r.owed)}</td><td className={`${TD} text-right tabular-nums text-slate-500`}>{n0(r.run)}</td></tr>;
                                    })}</tbody>
                                </table>
                            )}
                            {view === 'companies' && (
                                <table className="w-full border-collapse text-[13px]">
                                    <thead><tr>{['Company', 'Share', 'Credit', '%'].map((h, i) => <th key={h} className={`${TH} ${i >= 2 ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
                                    <tbody>{b.companies.map((co) => <tr key={co.name}><td className={`${TD} font-semibold`}>{co.name}</td><td className={`${TD} w-[40%]`}><ShareBar value={co.amount} max={b.companies[0]?.amount || 1} color="#6366f1" /></td><td className={`${TD} text-right font-bold tabular-nums`}>{n0(co.amount)}</td><td className={`${TD} text-right text-slate-500`}>{pct(co.amount, b.credit).toFixed(1)}%</td></tr>)}</tbody>
                                </table>
                            )}
                        </div>
                    </>}
                </div>
            </div>

            {/* Print: the booker's recovery list (every shop and bill). */}
            {b && sel !== 'old' && (
                <div className="print-only">
                    <PrintHead title={`Recovery List — ${b.name}`} sub={`As on ${dmy(c.upto)}${filt ? ` · ${filt}` : ''}`} />
                    <table className="w-full border-collapse text-[11px]">
                        <thead><tr>{['Shop / Bill', 'Area / Date', 'Cell / Age', 'Bill', 'Credit', 'Received'].map((h) => <th key={h} className="border border-slate-400 bg-slate-100 px-1.5 py-1 text-left">{h}</th>)}</tr></thead>
                        <tbody>{b.shops.map((s) => [
                            <tr key={s.id} className="font-bold"><td className="border border-slate-400 px-1.5 py-1">{s.acc_id} {s.name}</td><td className="border border-slate-400 px-1.5">{s.area}</td><td className="border border-slate-400 px-1.5">{s.cell}</td><td className="border border-slate-400 px-1.5" /><td className="border border-slate-400 px-1.5 text-right">{n2(s.credit)}</td><td className="border border-slate-400 px-1.5" /></tr>,
                            ...s.bills.map((x) => <tr key={x.id}><td className="border border-slate-300 py-0.5 pl-4">{x.no}</td><td className="border border-slate-300 px-1.5">{dmy(x.date)}</td><td className="border border-slate-300 px-1.5">{x.age} days</td><td className="border border-slate-300 px-1.5 text-right">{n2(x.net)}</td><td className="border border-slate-300 px-1.5 text-right">{n2(x.owed)}</td><td className="border border-slate-300 px-1.5" /></tr>),
                        ])}</tbody>
                        <tfoot><tr className="font-black"><td colSpan={4} className="border border-slate-400 px-1.5 py-1">Total — {b.shop_count} shops, {b.bills} bills</td><td className="border border-slate-400 px-1.5 text-right">{n2(b.credit)}</td><td className="border border-slate-400" /></tr></tfoot>
                    </table>
                    <div className="mt-6 flex justify-between text-[12px]"><span>Booker sign: __________________</span><span>Cash received: __________________</span></div>
                </div>
            )}
        </div>
    );
}

function BillsTable({ bills }: { bills: Bill[] }) {
    return (
        <table className="w-full border-collapse whitespace-nowrap text-[12px]">
            <thead><tr className="text-left text-[11px] font-bold uppercase text-slate-400"><th className="py-1">Bill No</th><th>Date</th><th>Due</th><th className="text-right">Age</th><th>Status</th><th className="text-right">Bill amount</th><th className="text-right">Owed</th><th className="pl-4">Company</th></tr></thead>
            <tbody>{bills.map((x) => (
                <tr key={x.id} className="border-t border-slate-200/70">
                    <td className="py-1 font-mono font-semibold text-[#2B2F8F]">{x.no}</td><td>{dmy(x.date)}</td><td>{dmy(x.due)}</td>
                    <td className="text-right tabular-nums">{x.age} d</td>
                    <td>{x.late_days > 0 ? <span className="rounded bg-red-100 px-1.5 py-px text-[11px] font-bold text-red-700">{x.late_days} days late</span> : <span className="rounded bg-emerald-100 px-1.5 py-px text-[11px] font-bold text-emerald-700">not due</span>}</td>
                    <td className="text-right tabular-nums text-slate-500">{n2(x.net)}</td><td className="text-right font-bold tabular-nums">{n2(x.owed)}</td>
                    <td className="max-w-[240px] truncate pl-4 text-slate-500" title={x.companies.map((co) => `${co.name}: ${n2(co.amount)}`).join(' · ')}>{x.companies.map((co) => co.name).join(', ')}</td>
                </tr>
            ))}</tbody>
        </table>
    );
}

function OldBalances({ c }: { c: Credit }) {
    return (
        <>
            <div className="border-b border-slate-100 px-5 py-4"><div className="text-[18px] font-black">Old balances</div><div className="text-[12.5px] font-semibold text-slate-500">Owed from before the bills in this system (opening / legacy balance) — no booker or company is known. Total {rs(c.old_total)}.</div></div>
            <div className="min-h-0 flex-1 overflow-auto">
                <table className="w-full border-collapse text-[13px]">
                    <thead><tr>{['Shop', 'Area', 'Cell', 'Whole balance', 'Old balance'].map((h, i) => <th key={h} className={`${TH} ${i >= 3 ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
                    <tbody>{c.old.map((s) => <tr key={s.id}><td className={`${TD} font-semibold`}><span className="font-mono text-[11.5px] text-slate-400">{s.acc_id}</span> {s.name}</td><td className={`${TD} text-slate-500`}>{s.area}</td><td className={`${TD} text-slate-500`}>{s.cell}</td><td className={`${TD} text-right tabular-nums text-slate-500`}>{n0(s.balance)}</td><td className={`${TD} text-right font-bold tabular-nums`}>{n0(s.amount)}</td></tr>)}</tbody>
                </table>
            </div>
        </>
    );
}

/* ═════════════════════════ Company Credit ═════════════════════════ */
type CoShop = { shop: Shop; amount: number; bills: { b: Bill; amount: number }[] };
type CoBooker = { name: string; amount: number; shops: Map<number, CoShop> };
function CompanyCreditTab({ c }: { c: Credit }) {
    const tree = useMemo(() => {
        const m = new Map<string, { amount: number; bookers: Map<string, CoBooker> }>();
        c.bookers.forEach((bk) => bk.shops.forEach((s) => s.bills.forEach((x) => x.companies.forEach((co) => {
            const e = m.get(co.name) || { amount: 0, bookers: new Map<string, CoBooker>() }; e.amount += co.amount;
            const kb = String(bk.id); const be = e.bookers.get(kb) || { name: bk.name, amount: 0, shops: new Map<number, CoShop>() }; be.amount += co.amount;
            const se = be.shops.get(s.id) || { shop: s, amount: 0, bills: [] }; se.amount += co.amount; se.bills.push({ b: x, amount: co.amount });
            be.shops.set(s.id, se); e.bookers.set(kb, be); m.set(co.name, e);
        }))));
        return [...m.entries()].map(([name, e]) => ({ name, amount: e.amount, bookers: [...e.bookers.values()].sort((a, z) => z.amount - a.amount) })).sort((a, z) => z.amount - a.amount);
    }, [c]);
    const [q, setQ] = useState('');
    const [sel, setSel] = useState<string>(tree[0]?.name || '');
    const [openB, setOpenB] = useState<Set<string>>(new Set());
    useEffect(() => setOpenB(new Set()), [sel]);
    const shown = tree.filter((t) => !q.trim() || t.name.toLowerCase().includes(q.trim().toLowerCase()));
    const co = tree.find((t) => t.name === sel) || null;
    const total = tree.reduce((s, t) => s + t.amount, 0);
    return (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
            <div className="no-print grid min-h-[560px] flex-1 gap-3 lg:grid-cols-[380px_1fr]">
                <div className={`${CARD} flex min-h-0 flex-col overflow-hidden`}>
                    <div className="flex flex-col gap-2 border-b border-slate-100 px-4 py-3"><div><div className="text-[15px] font-black">Company credit in the market</div><div className="text-[12px] font-semibold text-slate-400">their goods sold on credit and still unpaid</div></div><SearchBox value={q} onChange={setQ} /></div>
                    <div className="min-h-0 flex-1 overflow-auto p-2">
                        {shown.map((t) => (
                            <button key={t.name} type="button" onClick={() => setSel(t.name)} className={`mb-1 w-full rounded-xl px-3 py-2.5 text-left transition ${sel === t.name ? 'bg-[#2B2F8F] text-white shadow-md' : 'hover:bg-slate-50'}`}>
                                <div className="flex items-baseline justify-between gap-2"><span className="truncate text-[13.5px] font-bold">{t.name}</span><span className={`shrink-0 font-black tabular-nums ${sel === t.name ? 'text-amber-300' : 'text-amber-600'}`}>{n0(t.amount)}</span></div>
                                <div className={`mt-1 h-1.5 overflow-hidden rounded-full ${sel === t.name ? 'bg-white/20' : 'bg-slate-100'}`}><div className="h-full rounded-full" style={{ width: `${pct(t.amount, tree[0]?.amount || 1)}%`, background: sel === t.name ? '#fcd34d' : '#f59e0b' }} /></div>
                                <div className={`mt-1 text-[11px] font-semibold ${sel === t.name ? 'text-indigo-200' : 'text-slate-400'}`}>{t.bookers.length} bookers · {t.bookers.reduce((s, b) => s + b.shops.size, 0)} shops</div>
                            </button>
                        ))}
                    </div>
                    <div className="flex justify-between border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-[13.5px] font-black"><span>{tree.length} companies</span><span className="tabular-nums">SUM = {n2(total)}</span></div>
                </div>
                <div className={`${CARD} flex min-h-0 flex-col overflow-hidden`}>
                    {!co ? <div className="m-auto text-slate-400">Nothing owed.</div> : <>
                        <div className="flex items-center gap-4 border-b border-slate-100 bg-gradient-to-r from-amber-50 to-white px-5 py-4">
                            <div><div className="text-[19px] font-black">{co.name}</div><div className="text-[12.5px] font-semibold text-slate-500">As on {dmy(c.upto)}{c.from ? ` · bills from ${dmy(c.from)}` : ' · all bills'} — what the company can ask for</div></div>
                            <span className="flex-1" />
                            <div className="text-right"><div className="text-[11px] font-bold uppercase text-slate-500">Credit in market</div><div className="text-[26px] font-black tabular-nums text-amber-600">{rs(co.amount)}</div></div>
                        </div>
                        <div className="min-h-0 flex-1 overflow-auto p-4">
                            {co.bookers.map((bk, i) => {
                                const k = bk.name; const on = openB.has(k);
                                const shops = [...bk.shops.values()].sort((a, z) => z.amount - a.amount);
                                return (
                                    <div key={k} className="mb-2 overflow-hidden rounded-xl border border-slate-200">
                                        <button type="button" onClick={() => setOpenB((o) => { const n = new Set(o); n.has(k) ? n.delete(k) : n.add(k); return n; })} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-slate-50">
                                            {on ? <ChevronDown size={16} /> : <ChevronRight size={16} />}<Avatar name={bk.name} i={i} size={30} />
                                            <span className="flex-1 text-[14px] font-bold">{bk.name}<span className="ml-2 text-[12px] font-semibold text-slate-400">{shops.length} shops</span></span>
                                            <span className="w-[160px]"><ShareBar value={bk.amount} max={co.amount} color="#f59e0b" /></span>
                                            <span className="w-[110px] text-right text-[15px] font-black tabular-nums text-amber-700">{n0(bk.amount)}</span>
                                        </button>
                                        {on && (
                                            <table className="w-full border-collapse border-t border-slate-200 text-[12.5px]">
                                                <thead><tr className="bg-slate-50 text-left text-[11px] font-bold uppercase text-slate-500"><th className="px-4 py-1.5">Shop</th><th>Area</th><th>Cell</th><th>Bills</th><th className="text-right">Oldest</th><th className="px-4 text-right">Credit</th></tr></thead>
                                                <tbody>{shops.map((s) => (
                                                    <tr key={s.shop.id} className="border-t border-slate-100"><td className="px-4 py-1.5 font-semibold">{s.shop.name}</td><td className="text-slate-500">{s.shop.area}</td><td className="text-slate-500">{s.shop.cell}</td>
                                                        <td className="text-slate-500">{s.bills.map((x) => x.b.no).join(', ')}</td><td className="text-right">{Math.max(...s.bills.map((x) => x.b.age))} d</td><td className="px-4 text-right font-bold tabular-nums">{n0(s.amount)}</td></tr>
                                                ))}</tbody>
                                            </table>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    </>}
                </div>
            </div>
            {co && (
                <div className="print-only">
                    <PrintHead title={`Company Credit — ${co.name}`} sub={`As on ${dmy(c.upto)}${c.from ? ` · bills from ${dmy(c.from)}` : ''}`} />
                    <table className="w-full border-collapse text-[11px]">
                        <thead><tr>{['Booker / Shop / Bill', 'Area / Date', 'Cell / Age', 'Credit'].map((h) => <th key={h} className="border border-slate-400 bg-slate-100 px-1.5 py-1 text-left">{h}</th>)}</tr></thead>
                        <tbody>{co.bookers.map((bk) => [
                            <tr key={bk.name} className="bg-slate-100 font-black"><td colSpan={3} className="border border-slate-400 px-1.5 py-1">Booker: {bk.name}</td><td className="border border-slate-400 px-1.5 text-right">{n2(bk.amount)}</td></tr>,
                            ...[...bk.shops.values()].sort((a, z) => z.amount - a.amount).flatMap((s) => [
                                <tr key={`${bk.name}-${s.shop.id}`} className="font-bold"><td className="border border-slate-300 py-0.5 pl-3">{s.shop.acc_id} {s.shop.name}</td><td className="border border-slate-300 px-1.5">{s.shop.area}</td><td className="border border-slate-300 px-1.5">{s.shop.cell}</td><td className="border border-slate-300 px-1.5 text-right">{n2(s.amount)}</td></tr>,
                                ...s.bills.map((x) => <tr key={`${bk.name}-${x.b.id}`}><td className="border border-slate-300 py-0.5 pl-6">{x.b.no}</td><td className="border border-slate-300 px-1.5">{dmy(x.b.date)}</td><td className="border border-slate-300 px-1.5">{x.b.age} days</td><td className="border border-slate-300 px-1.5 text-right">{n2(x.amount)}</td></tr>),
                            ]),
                        ])}</tbody>
                        <tfoot><tr className="font-black"><td colSpan={3} className="border border-slate-400 px-1.5 py-1">Total {co.name}</td><td className="border border-slate-400 px-1.5 text-right">{n2(co.amount)}</td></tr></tfoot>
                    </table>
                </div>
            )}
        </div>
    );
}

/* ═════════════════════════ Companies: pay / take ═════════════════════════ */
function SuppliersTab({ p }: { p: Pos }) {
    const [q, setQ] = useState('');
    const t = q.trim().toLowerCase();
    const rows = p.suppliers.filter((s) => !t || `${s.acc_id} ${s.name} ${s.cell}`.toLowerCase().includes(t));
    const pay = rows.reduce((a, s) => a + s.to_pay, 0), take = rows.reduce((a, s) => a + s.to_receive, 0);
    const max = Math.max(1, ...p.suppliers.map((s) => s.to_pay));
    return (
        <div className="flex flex-col gap-3">
            <PrintHead title="Companies — to pay / to take" sub={`As on ${dmy(p.upto)}`} />
            <div className="no-print grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className={`${CARD} px-4 py-3`}><div className="text-[11.5px] font-bold uppercase text-slate-500">To pay (kis company ko dena)</div><div className="text-[24px] font-black tabular-nums text-red-600">{rs(p.summary.payable)}</div><div className="text-[11.5px] font-semibold text-slate-400">{p.summary.suppliers_owed} companies</div></div>
                <div className={`${CARD} px-4 py-3`}><div className="text-[11.5px] font-bold uppercase text-slate-500">To take back (advance paid)</div><div className="text-[24px] font-black tabular-nums text-emerald-700">{rs(p.summary.sup_adv)}</div></div>
                <div className={`${CARD} px-4 py-3`}><div className="text-[11.5px] font-bold uppercase text-slate-500">Net to pay</div><div className="text-[24px] font-black tabular-nums text-[#2B2F8F]">{rs(p.summary.payable - p.summary.sup_adv)}</div></div>
            </div>
            <div className={`${CARD} overflow-hidden`}>
                <div className="no-print flex items-center gap-3 border-b border-slate-100 px-4 py-3"><SearchBox value={q} onChange={setQ} /></div>
                <table className="w-full border-collapse text-[13px]">
                    <thead><tr>{['Supplier Name', 'Cell', 'Last bill', 'Last paid', '', 'To Pay', 'To Take'].map((h, i) => <th key={i} className={`${TH} ${i >= 5 ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
                    <tbody>{rows.map((s) => (
                        <tr key={s.id} className="hover:bg-slate-50">
                            <td className={`${TD} font-semibold`}><span className="font-mono text-[11.5px] text-slate-400">{s.acc_id}</span> {s.name}</td>
                            <td className={`${TD} text-slate-500`}>{s.cell}</td>
                            <td className={`${TD} text-slate-500`}>{dmy(s.last_bill)}</td>
                            <td className={`${TD} text-slate-500`}>{s.last_paid ? <>{dmy(s.last_paid)} <span className="text-slate-400">({n0(s.last_paid_amt)})</span></> : '—'}</td>
                            <td className={`${TD} w-[16%]`}>{s.to_pay > 0 && <ShareBar value={s.to_pay} max={max} color="#ef4444" />}</td>
                            <td className={`${TD} text-right font-black tabular-nums text-red-600`}>{s.to_pay ? n2(s.to_pay) : ''}</td>
                            <td className={`${TD} text-right font-bold tabular-nums text-emerald-700`}>{s.to_receive ? n2(s.to_receive) : ''}</td>
                        </tr>
                    ))}</tbody>
                    <tfoot><tr className="bg-slate-100 font-black"><td className="px-3 py-2" colSpan={5}>{rows.length} companies</td><td className="px-3 py-2 text-right tabular-nums text-red-600">SUM = {n2(pay)}</td><td className="px-3 py-2 text-right tabular-nums text-emerald-700">{n2(take)}</td></tr></tfoot>
                </table>
            </div>
        </div>
    );
}

/* ═════════════════════════ Customers ═════════════════════════ */
function CustomersTab({ p }: { p: Pos }) {
    const [q, setQ] = useState('');
    const [show, setShow] = useState<'owe' | 'adv' | 'over' | 'all'>('owe');
    const [booker, setBooker] = useState('');
    const bookers = useMemo(() => [...new Set(p.customers.map((c) => c.booker).filter(Boolean))].sort(), [p]);
    const t = q.trim().toLowerCase();
    const rows = p.customers.filter((c) => (!t || `${c.acc_id} ${c.name} ${c.area} ${c.cell}`.toLowerCase().includes(t)) && (!booker || c.booker === booker)
        && (show === 'all' || (show === 'owe' && c.balance > 0) || (show === 'adv' && c.balance < 0) || (show === 'over' && c.limit != null && c.balance > c.limit)));
    const owe = rows.filter((c) => c.balance > 0).reduce((a, c) => a + c.balance, 0), adv = rows.filter((c) => c.balance < 0).reduce((a, c) => a - c.balance, 0);
    return (
        <div className="flex flex-col gap-3">
            <PrintHead title="Customer balances" sub={`As on ${dmy(p.upto)}`} />
            <div className={`${CARD} overflow-hidden`}>
                <div className="no-print flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-3">
                    <SearchBox value={q} onChange={setQ} placeholder="Search customer, area, cell…" />
                    {([['owe', 'Owe us'], ['adv', 'Advance'], ['over', 'Over credit limit'], ['all', 'All']] as const).map(([v, l]) => (
                        <button key={v} type="button" onClick={() => setShow(v)} className={`h-8 rounded-lg px-3 text-[12.5px] font-bold ${show === v ? 'bg-[#2B2F8F] text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>{l}</button>
                    ))}
                    <select value={booker} onChange={(e) => setBooker(e.target.value)} className={DATE}><option value="">All bookers</option>{bookers.map((b) => <option key={b}>{b}</option>)}</select>
                </div>
                <table className="w-full border-collapse text-[13px]">
                    <thead><tr>{['Customer', 'Area', 'Booker (last bill)', 'Cell', 'Last paid', 'Credit limit', 'Balance'].map((h, i) => <th key={h} className={`${TH} ${i >= 5 ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
                    <tbody>{rows.map((c) => (
                        <tr key={c.id} className="hover:bg-slate-50">
                            <td className={`${TD} font-semibold`}><span className="font-mono text-[11.5px] text-slate-400">{c.acc_id}</span> {c.name}</td>
                            <td className={`${TD} text-slate-500`}>{c.area}</td><td className={`${TD} text-slate-600`}>{c.booker}</td><td className={`${TD} text-slate-500`}>{c.cell}</td>
                            <td className={`${TD} text-slate-500`}>{c.last_paid ? <>{dmy(c.last_paid)} <span className="text-slate-400">({n0(c.last_paid_amt)})</span></> : '—'}</td>
                            <td className={`${TD} text-right tabular-nums text-slate-400`}>{c.limit != null ? n0(c.limit) : '—'}</td>
                            <td className={`${TD} text-right font-black tabular-nums ${c.balance < 0 ? 'text-emerald-700' : c.limit != null && c.balance > c.limit ? 'text-red-600' : 'text-amber-700'}`}>{c.balance < 0 ? `${n2(-c.balance)} adv` : n2(c.balance)}</td>
                        </tr>
                    ))}{!rows.length && <tr><td colSpan={7} className="py-10 text-center text-slate-400">No customer.</td></tr>}</tbody>
                    <tfoot><tr className="bg-slate-100 font-black"><td className="px-3 py-2" colSpan={5}>{rows.length} customers</td><td className="px-3 py-2 text-right text-emerald-700">{adv ? `adv ${n2(adv)}` : ''}</td><td className="px-3 py-2 text-right tabular-nums text-amber-700">SUM = {n2(owe)}</td></tr></tfoot>
                </table>
            </div>
        </div>
    );
}

/* ═════════════════════════ Stock ═════════════════════════ */
function StockTab({ s }: { s: Stock }) {
    const [sel, setSel] = useState<string | null>(null);
    const [q, setQ] = useState('');
    const [show, setShow] = useState<'in' | 'low' | 'finished' | 'all'>('in');
    const co = s.companies.find((c) => c.name === sel) || null;
    const t = q.trim().toLowerCase();
    const T = s.total;
    const soon = new Date(Date.now() + 182 * 864e5).toISOString().slice(0, 10);   // expiring within 6 months
    const kpis: [string, string, string, string?][] = [
        ['Stock at purchase rate', n0(T.cost_value), 'text-[#2B2F8F]'], ['Stock at sale rate (TP)', n0(T.tp_value), 'text-emerald-700'],
        ['Margin in the stock', n0(T.margin), 'text-emerald-700', `${pct(T.margin, T.tp_value).toFixed(1)}% of TP`],
        ['Products in stock', n0(T.products), 'text-slate-800', `${n0(T.units)} pieces`], ['Low stock', n0(T.low), 'text-amber-600', 'at or below min qty'], ['Finished', n0(T.finished), 'text-red-600', 'zero stock'],
    ];
    if (co) {
        const items = co.items.filter((i) => (!t || `${i.pid} ${i.name}`.toLowerCase().includes(t))
            && (show === 'all' || (show === 'in' && i.qty > 0) || (show === 'low' && i.qty > 0 && i.qty <= i.min) || (show === 'finished' && i.qty <= 0)));
        const cv = items.reduce((a, i) => a + i.cost_value, 0), tv = items.reduce((a, i) => a + i.tp_value, 0);
        return (
            <div className={`${CARD} flex flex-col overflow-hidden`}>
                <PrintHead title={`Stock — ${co.name}`} sub={dmy(s.date)} />
                <div className="no-print flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-3">
                    <button type="button" onClick={() => { setSel(null); setQ(''); }} className="h-8 rounded-lg bg-slate-100 px-3 text-[12.5px] font-bold text-slate-600 hover:bg-slate-200">← All companies</button>
                    <div className="mr-2"><div className="text-[17px] font-black">{co.name}</div><div className="text-[12px] font-semibold text-slate-400">{co.in_stock} in stock · {co.low} low · {co.finished} finished</div></div>
                    <SearchBox value={q} onChange={setQ} placeholder="Search product…" />
                    {([['in', 'In stock'], ['low', 'Low'], ['finished', 'Finished'], ['all', 'All']] as const).map(([v, l]) => (
                        <button key={v} type="button" onClick={() => setShow(v)} className={`h-8 rounded-lg px-3 text-[12.5px] font-bold ${show === v ? 'bg-[#2B2F8F] text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>{l}</button>
                    ))}
                </div>
                <table className="w-full border-collapse text-[13px]">
                    <thead><tr>{['PID', 'Product', 'Pack', 'Stock (ctn + pcs)', 'Pcs', 'Pur. rate', 'TP', 'Margin / pc', 'Pur. value', 'TP value', 'Nearest expiry'].map((h, i) => <th key={h} className={`${TH} ${i >= 2 && i <= 9 ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
                    <tbody>{items.map((i) => {
                        const low = i.qty > 0 && i.qty <= i.min;
                        return (
                            <tr key={i.id} className="hover:bg-slate-50">
                                <td className={`${TD} font-mono text-[12px] text-slate-400`}>{i.pid}</td>
                                <td className={`${TD} font-semibold`}>{i.name}{low && <span className="ml-2 rounded bg-amber-100 px-1.5 py-px text-[10.5px] font-bold text-amber-700">LOW</span>}{i.qty <= 0 && <span className="ml-2 rounded bg-red-100 px-1.5 py-px text-[10.5px] font-bold text-red-700">FINISHED</span>}</td>
                                <td className={`${TD} text-right text-slate-500`}>{i.per || ''}</td>
                                <td className={`${TD} text-right font-bold tabular-nums`}>{i.per ? ctnPcs(i.qty, i.per) : ''}</td>
                                <td className={`${TD} text-right tabular-nums ${i.qty <= 0 ? 'text-red-600' : ''}`}>{n0(i.qty)}</td>
                                <td className={`${TD} text-right tabular-nums`}>{n2(i.cost)}</td><td className={`${TD} text-right tabular-nums`}>{n2(i.tp)}</td>
                                <td className={`${TD} text-right tabular-nums ${i.tp - i.cost < 0 ? 'font-bold text-red-600' : 'text-emerald-700'}`}>{n2(i.tp - i.cost)}</td>
                                <td className={`${TD} text-right font-bold tabular-nums text-[#2B2F8F]`}>{n0(i.cost_value)}</td><td className={`${TD} text-right tabular-nums text-emerald-700`}>{n0(i.tp_value)}</td>
                                <td className={`${TD} ${i.expiry && i.expiry < todayIso() ? 'font-bold text-red-600' : i.expiry && i.expiry < soon ? 'font-semibold text-amber-600' : 'text-slate-500'}`}>{dmy(i.expiry)}{i.expiry && i.expiry < todayIso() ? ' expired' : ''}</td>
                            </tr>
                        );
                    })}</tbody>
                    <tfoot><tr className="bg-slate-100 font-black"><td className="px-3 py-2" colSpan={4}>{items.length} products</td><td className="px-3 py-2 text-right">{n0(items.reduce((a, i) => a + Math.max(0, i.qty), 0))}</td><td colSpan={3} /><td className="px-3 py-2 text-right tabular-nums text-[#2B2F8F]">{n0(cv)}</td><td className="px-3 py-2 text-right tabular-nums text-emerald-700">{n0(tv)}</td><td /></tr></tfoot>
                </table>
            </div>
        );
    }
    const shown = s.companies.filter((c) => !t || c.name.toLowerCase().includes(t));
    return (
        <div className="flex flex-col gap-3">
            <PrintHead title="Stock company-wise" sub={dmy(s.date)} />
            <div className="no-print grid grid-cols-2 gap-3 lg:grid-cols-6">
                {kpis.map(([l, v, cl, sub]) => <div key={l} className={`${CARD} px-4 py-3`}><div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{l}</div><div className={`text-[21px] font-black tabular-nums ${cl}`}>{v}</div>{sub && <div className="text-[11px] font-semibold text-slate-400">{sub}</div>}</div>)}
            </div>
            <div className={`${CARD} overflow-hidden`}>
                <div className="no-print flex items-center gap-3 border-b border-slate-100 px-4 py-3"><SearchBox value={q} onChange={setQ} placeholder="Search company…" /><span className="text-[12px] font-semibold text-slate-400">click a company for its products</span></div>
                <table className="w-full border-collapse text-[13px]">
                    <thead><tr>{['Company', 'In stock', 'Low', 'Finished', 'Pieces', 'Cartons', 'Purchase value', 'Sale value (TP)', 'Margin', 'Margin %', 'Share'].map((h, i) => <th key={h} className={`${TH} ${i >= 1 && i <= 9 ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
                    <tbody>{shown.map((c) => (
                        <tr key={c.name} onClick={() => { setSel(c.name); setQ(''); setShow('in'); }} className="cursor-pointer hover:bg-indigo-50/50">
                            <td className={`${TD} font-bold text-[#2B2F8F]`}>{c.name}</td>
                            <td className={`${TD} text-right`}>{c.in_stock}</td><td className={`${TD} text-right ${c.low ? 'font-bold text-amber-600' : 'text-slate-300'}`}>{c.low || '—'}</td><td className={`${TD} text-right ${c.finished ? 'text-red-500' : 'text-slate-300'}`}>{c.finished || '—'}</td>
                            <td className={`${TD} text-right tabular-nums`}>{n0(c.units)}</td><td className={`${TD} text-right tabular-nums text-slate-500`}>{c.ctn ? c.ctn.toFixed(1) : ''}</td>
                            <td className={`${TD} text-right font-black tabular-nums text-[#2B2F8F]`}>{n0(c.cost_value)}</td><td className={`${TD} text-right tabular-nums text-emerald-700`}>{n0(c.tp_value)}</td>
                            <td className={`${TD} text-right tabular-nums text-emerald-700`}>{n0(c.margin)}</td><td className={`${TD} text-right text-slate-500`}>{pct(c.margin, c.tp_value).toFixed(1)}%</td>
                            <td className={`${TD} w-[12%]`}><ShareBar value={c.cost_value} max={s.companies[0]?.cost_value || 1} /></td>
                        </tr>
                    ))}</tbody>
                    <tfoot><tr className="bg-slate-100 font-black"><td className="px-3 py-2">{shown.length} companies</td><td className="px-3 py-2 text-right">{T.products}</td><td className="px-3 py-2 text-right">{T.low}</td><td className="px-3 py-2 text-right">{T.finished}</td><td className="px-3 py-2 text-right tabular-nums">{n0(T.units)}</td><td /><td className="px-3 py-2 text-right tabular-nums text-[#2B2F8F]">{n0(T.cost_value)}</td><td className="px-3 py-2 text-right tabular-nums text-emerald-700">{n0(T.tp_value)}</td><td className="px-3 py-2 text-right tabular-nums text-emerald-700">{n0(T.margin)}</td><td className="px-3 py-2 text-right">{pct(T.margin, T.tp_value).toFixed(1)}%</td><td /></tr></tfoot>
                </table>
            </div>
        </div>
    );
}

/* ═════════════════════════ Booker Sale & Profit ═════════════════════════ */
function SaleTab({ s }: { s: Sale }) {
    const [hide, setHide] = useState(false);
    const cols = hide ? 2 : 3;
    const cell = (v: Cell4 | undefined, x = '') => (
        <>
            <td className={`border-b border-l border-slate-200 px-2 py-1.5 text-right tabular-nums ${x}`}>{v ? n0(v[0]) : ''}</td>
            {!hide && <td className={`border-b border-slate-200 px-2 py-1.5 text-right tabular-nums ${v && v[1] < 0 ? 'text-red-600' : 'text-emerald-700'} ${x}`}>{v ? n0(v[1]) : ''}</td>}
            <td className={`border-b border-slate-200 px-2 py-1.5 text-right tabular-nums text-slate-500 ${x}`}>{v && v[2] ? v[2].toFixed(2) : ''}</td>
        </>
    );
    const g = s.grand;
    return (
        <div className="flex flex-col gap-3">
            <PrintHead title={`Booker-wise Daily Sale${hide ? '' : ' and Profit'}`} sub={`From ${dmy(s.from)} To ${dmy(s.to)}${s.company ? ` · ${s.company}` : ''}`} />
            <div className="no-print grid grid-cols-2 gap-3 lg:grid-cols-4">
                {s.bookers.map((b, i) => {
                    const v = s.totals[b.id];
                    return (
                        <div key={b.id} className={`${CARD} flex items-center gap-3 px-4 py-3`}>
                            <Avatar name={b.name} i={i} />
                            <div className="min-w-0 flex-1">
                                <div className="truncate text-[13.5px] font-bold">{b.name}</div>
                                <div className="text-[18px] font-black tabular-nums text-[#2B2F8F]">{n0(v[0])}</div>
                                {!hide && <div className="text-[11.5px] font-semibold text-emerald-700">profit {n0(v[1])} · {pct(v[1], v[0]).toFixed(1)}%</div>}
                                <div className="text-[11px] font-semibold text-slate-400">{v[3]} bills · {v[2].toFixed(1)} ctn</div>
                            </div>
                        </div>
                    );
                })}
            </div>
            <div className={`${CARD} overflow-hidden`}>
                <div className="no-print flex items-center gap-4 border-b border-slate-100 px-4 py-2.5">
                    <span className="text-[15px] font-black">Har booker ki sale — day by day</span>
                    <span className="flex-1" />
                    <label className="flex items-center gap-1.5 text-[12.5px] font-bold text-slate-600"><input type="checkbox" checked={hide} onChange={(e) => setHide(e.target.checked)} className="h-4 w-4" /> Hide profit</label>
                    <span className="text-[12px] font-semibold text-slate-400">returns are taken off on the day they came back</span>
                </div>
                {!s.days.length ? <div className="py-14 text-center text-slate-400">No sale in these dates.</div> : (
                    <div className="max-h-[calc(100vh-330px)] overflow-auto biz-scroll">
                        <table className="w-full border-collapse text-[12.5px]">
                            <thead className="sticky top-0 z-10">
                                <tr className="bg-[#2B2F8F] text-white">
                                    <th rowSpan={2} className="sticky left-0 z-20 bg-[#2B2F8F] px-3 py-2 text-left">Date</th>
                                    {s.bookers.map((b) => <th key={b.id} colSpan={cols} className="border-l border-white/20 px-2 py-1.5 text-center">{b.name}</th>)}
                                    <th colSpan={cols} className="border-l border-white/20 bg-[#1f2370] px-2 py-1.5 text-center">Total</th>
                                </tr>
                                <tr className="bg-indigo-50 text-[11px] uppercase text-slate-600">
                                    {[...s.bookers.map((b) => b.id), 'total'].map((k) => [
                                        <th key={`${k}s`} className="border-l border-slate-200 px-2 py-1 text-right">Sale</th>,
                                        ...(hide ? [] : [<th key={`${k}p`} className="px-2 py-1 text-right">Profit</th>]),
                                        <th key={`${k}c`} className="px-2 py-1 text-right">CTN</th>,
                                    ])}
                                </tr>
                            </thead>
                            <tbody>{s.days.map((d) => (
                                <tr key={d.date} className="hover:bg-indigo-50/40">
                                    <td className="sticky left-0 whitespace-nowrap border-b border-slate-200 bg-white px-3 py-1.5 font-semibold">{dmy(d.date)}</td>
                                    {s.bookers.map((b) => <Fragment key={b.id}>{cell(d.by[b.id])}</Fragment>)}
                                    {cell(d.total, 'bg-slate-50 font-bold')}
                                </tr>
                            ))}</tbody>
                            <tfoot className="sticky bottom-0">
                                <tr className="bg-slate-800 font-black text-white">
                                    <td className="sticky left-0 bg-slate-800 px-3 py-2">Total</td>
                                    {[...s.bookers.map((b) => s.totals[b.id]), g].map((v, k) => [
                                        <td key={`${k}s`} className="border-l border-white/15 px-2 py-2 text-right tabular-nums">{n0(v[0])}</td>,
                                        ...(hide ? [] : [<td key={`${k}p`} className="px-2 py-2 text-right tabular-nums text-emerald-300">{n0(v[1])}</td>]),
                                        <td key={`${k}c`} className="px-2 py-2 text-right tabular-nums text-slate-300">{v[2].toFixed(2)}</td>,
                                    ])}
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                )}
            </div>
            {!hide && <div className="text-right text-[12.5px] font-bold text-slate-600">All bookers: sale {rs(g[0])} · profit {rs(g[1])} ({pct(g[1], g[0]).toFixed(1)}%) · {g[3]} bills · {g[2].toFixed(1)} cartons</div>}
        </div>
    );
}
