"use client";

/*
 * Trade 1.0 — Bookers (order bookers and their phone app).
 *
 * Booked Orders: the orders the bookers booked at the shops wait here. Check them, change a
 *   line or cancel one, then Finalize — each becomes Trade sale invoice(s) exactly as the Sale
 *   Invoice saves them (one per company, stock from the batches by earliest expiry, on the
 *   shop's account, the booker as saleman). A line under the purchase rate or a shop going
 *   over its credit limit asks first.
 * Bookers: every booker's work today (shops visited, orders, amount, no-order shops), when
 *   and where he was last seen, and Setup — his app login, the companies whose products he
 *   books and his route (areas).
 * Booker's Day: the map of the day — the location trail and every visit (order / no order /
 *   closed) — with the visits listed by time and the minutes between them.
 * The booker's app is at  <site>/booker  (phone).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '@/lib/axios';
import { ConfirmBox, LABEL, EDIT, ACTION_BTN, COA_SELECT, guardWindowClose, closeTradeWindow } from '@/components/trade/TradeSaleInvoice';

type Item = { id: string; pid: string; name: string; qty: number; bonus: number; price: number; discount: number; net: number; cost: number; stock: number };
type Booked = { id: number; status: string; booked_at: string; total: number; note: string; invoices: string; staff: string; staff_id: number;
    shop: { id: number; acc_id: string; name: string; area: string }; lat: number | null; lng: number | null; items: Item[] };
type Today = { visits: number; shops: number; orders: number; booked: number; no_order: number };
type BookerRow = { id: number; name: string; cell: string; status: string; login: string; companies: { id: number; name: string }[]; areas: { id: number; name: string }[];
    today: Today; last_seen: string | null; last_lat: number | null; last_lng: number | null; waiting: number };
type Visit = { at: string; kind: string; kind_label: string; note: string; shop: { acc_id: string; name: string; area: string }; lat: number | null; lng: number | null; order_total: number | null };
type Tab = 'orders' | 'bookers' | 'day';

const fmt = (n: number) => Math.round(n || 0).toLocaleString('en-US');
const fmt2 = (n: number) => (Math.round((n || 0) * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
const hm = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const when = (iso: string | null) => { if (!iso) return '—'; const d = new Date(iso); return `${d.toLocaleDateString('en-GB')} ${hm(iso)}`; };
const ago = (iso: string | null) => { if (!iso) return 'never'; const m = Math.round((Date.now() - +new Date(iso)) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
const today = () => new Date().toISOString().slice(0, 10);
const TH = 'sticky top-0 z-10 whitespace-nowrap border-b border-r border-slate-300 bg-slate-100 px-2 py-1.5 text-left font-bold text-slate-700';
const TD = 'truncate whitespace-nowrap border-b border-r border-slate-200 px-2 py-[5px]';
const KIND_COLOR: Record<string, string> = { order: '#16a34a', no_order: '#d97706', closed: '#64748b', visit: '#0284c7' };

/* Leaflet (OpenStreetMap) from the CDN, loaded once. */
let leafletP: Promise<any> | null = null;
function loadLeaflet(): Promise<any> {
    if ((window as any).L) return Promise.resolve((window as any).L);
    if (!leafletP) leafletP = new Promise((res, rej) => {
        const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'; document.head.appendChild(css);
        const s = document.createElement('script'); s.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'; s.onload = () => res((window as any).L); s.onerror = rej; document.head.appendChild(s);
    });
    return leafletP;
}

function DayMap({ pings, visits, last }: { pings: { lat: number; lng: number; at: string }[]; visits: Visit[]; last?: { lat: number; lng: number } | null }) {
    const el = useRef<HTMLDivElement>(null);
    const map = useRef<any>(null);
    const [err, setErr] = useState('');
    useEffect(() => {
        let gone = false;
        loadLeaflet().then((L) => {
            if (gone || !el.current) return;
            if (!map.current) {
                map.current = L.map(el.current, { zoomControl: true }).setView([35.92, 74.31], 13);   // Gilgit
                L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map.current);
            }
            const m = map.current;
            m.eachLayer((ly: any) => { if (!ly._url) m.removeLayer(ly); });
            const pts: [number, number][] = [];
            if (pings.length) {
                const line = pings.map((p) => [p.lat, p.lng] as [number, number]);
                L.polyline(line, { color: '#2B2F8F', weight: 3, opacity: 0.7 }).addTo(m);
                pts.push(...line);
                const end = pings[pings.length - 1];
                L.circleMarker([end.lat, end.lng], { radius: 8, color: '#fff', weight: 2, fillColor: '#2B2F8F', fillOpacity: 1 })
                    .bindTooltip(`Last seen ${hm(end.at)}`).addTo(m);
            }
            visits.filter((v) => v.lat != null).forEach((v, i) => {
                L.circleMarker([v.lat, v.lng], { radius: 9, color: '#fff', weight: 2, fillColor: KIND_COLOR[v.kind] || '#0284c7', fillOpacity: 1 })
                    .bindTooltip(`${i + 1}. ${hm(v.at)} ${v.shop.name} — ${v.kind_label}${v.order_total != null ? ` (Rs ${fmt(v.order_total)})` : ''}`).addTo(m);
                pts.push([v.lat as number, v.lng as number]);
            });
            if (!pts.length && last) { L.circleMarker([last.lat, last.lng], { radius: 8, fillColor: '#2B2F8F', fillOpacity: 1, color: '#fff' }).addTo(m); pts.push([last.lat, last.lng]); }
            if (pts.length) m.fitBounds(L.latLngBounds(pts).pad(0.2), { maxZoom: 16 });
            setTimeout(() => m.invalidateSize(), 50);
        }).catch(() => setErr('The map could not load (internet?).'));
        return () => { gone = true; };
    }, [pings, visits, last]);
    useEffect(() => () => { map.current?.remove(); map.current = null; }, []);
    return <div className="relative h-full min-h-[260px] w-full">{err && <div className="absolute inset-0 z-[500] flex items-center justify-center text-sm text-slate-500">{err}</div>}<div ref={el} className="h-full w-full" /></div>;
}

export default function TradeBookers() {
    const [ask, setAsk] = useState<null | { msg: string; yes: () => void; no?: () => void }>(null);
    const askClose = (fn: () => void, msg = 'Do you want to Close the Form ?') => setAsk({ msg, yes: fn });
    useEffect(() => { document.title = 'AL-QAVI TRADERS  Trade 1.0  ( Bookers )'; }, []);
    useEffect(() => guardWindowClose(), []);
    const [tab, setTab] = useState<Tab>(() => {
        if (typeof window === 'undefined') return 'orders';
        const t = new URLSearchParams(window.location.search).get('tab');
        return t === 'bookers' || t === 'day' ? t : 'orders';
    });
    const [bookers, setBookers] = useState<BookerRow[] | null>(null);
    const [waiting, setWaiting] = useState(0);
    const loadBookers = () => api.get('v1/sales/trade-bookers/').then(({ data }) => { setBookers(data.bookers); setWaiting(data.waiting); }).catch(() => setBookers([]));
    useEffect(() => { loadBookers(); }, []);
    const [dayBooker, setDayBooker] = useState<number | null>(null);

    const tabs: { v: Tab; label: string }[] = [
        { v: 'orders', label: `Booked Orders${waiting ? ` (${waiting})` : ''}` }, { v: 'bookers', label: 'Bookers' }, { v: 'day', label: "Booker's Day (map)" },
    ];
    return (
        <div className="flex h-screen flex-col bg-[#dcdcf7] font-sans text-slate-900">
            <div className="flex shrink-0 items-center gap-2 border-b border-[#9da1d8] bg-gradient-to-r from-[#c9d6f5] via-[#dfe7fb] to-[#c9d6f5] px-3 py-1">
                <span className="flex h-5 w-5 items-center justify-center rounded bg-emerald-600 text-[10px] font-black text-white">AQ</span>
                <span className="text-[13px] font-semibold text-slate-800">AL-QAVI TRADERS&nbsp;&nbsp;&nbsp;Trade 1.0&nbsp;&nbsp;( Bookers )</span>
            </div>
            <div className="flex shrink-0 items-center gap-2 px-3 pt-2">
                {tabs.map((t) => (
                    <button key={t.v} type="button" onClick={() => setTab(t.v)}
                        className={`h-9 border px-4 text-[14px] font-bold ${tab === t.v ? 'border-[#3b3f8f] bg-[#3b3f8f] text-white' : 'border-[#9da1d8] bg-[#ececfd] text-slate-800 hover:bg-white'}`}>{t.label}</button>
                ))}
                <span className="flex-1" />
                <span className="text-[12px] font-semibold text-slate-600">Booker app: <span className="font-mono text-[#2B2F8F]">{typeof window !== 'undefined' ? window.location.origin : ''}/booker</span></span>
                <button type="button" onClick={() => askClose(closeTradeWindow)} className={ACTION_BTN}><span className="underline">C</span>lose</button>
            </div>
            {tab === 'orders' && <OrdersTab bookers={bookers || []} setAsk={setAsk} onChange={loadBookers} />}
            {tab === 'bookers' && <BookersTab bookers={bookers} reload={loadBookers} onDay={(id) => { setDayBooker(id); setTab('day'); }} />}
            {tab === 'day' && <DayTab bookers={bookers || []} id={dayBooker} setId={setDayBooker} />}
            {ask && <ConfirmBox msg={ask.msg} onNo={() => { const fn = ask.no; setAsk(null); fn?.(); }} onYes={() => { const fn = ask.yes; setAsk(null); fn(); }} />}
        </div>
    );
}

/* ───────────────────────── Booked orders ───────────────────────── */
function OrdersTab({ bookers, setAsk, onChange }: { bookers: BookerRow[]; setAsk: (a: { msg: string; yes: () => void; no?: () => void }) => void; onChange: () => void }) {
    const [status, setStatus] = useState('booked');
    const [staff, setStaff] = useState('');
    const [from, setFrom] = useState(''); const [to, setTo] = useState('');
    const [rows, setRows] = useState<Booked[] | null>(null);
    const [selId, setSelId] = useState<number | null>(null);
    const [ticked, setTicked] = useState<Set<number>>(new Set());
    const [busy, setBusy] = useState(false);
    const [edit, setEdit] = useState<Item[] | null>(null);
    const load = () => {
        setRows(null);
        api.get('v1/sales/trade-booked-orders/', { params: { status, staff: staff || undefined, date_from: from || undefined, date_to: to || undefined } })
            .then(({ data }) => setRows(data.rows)).catch(() => setRows([]));
    };
    useEffect(() => { load(); setTicked(new Set()); }, [status, staff, from, to]); // eslint-disable-line react-hooks/exhaustive-deps
    const list = rows || [];
    const sel = list.find((r) => r.id === selId) || null;
    useEffect(() => { setEdit(null); }, [selId]);
    const total = list.reduce((s, r) => s + r.total, 0);

    // Finalize one order; on a 409 asking for an OK it asks and goes again.
    const finalizeOne = async (r: Booked, allow: Record<string, boolean> = {}): Promise<'ok' | 'stop' | 'asked'> => {
        try {
            const { data } = await api.post(`v1/sales/trade-booked-orders/${r.id}/finalize/`, allow);
            toast.success(`${r.shop.name} → ${data.invoices.map((i: any) => i.tracking_id).join(', ')}`);
            return 'ok';
        } catch (e: any) {
            const d = e?.response?.data;
            if (e?.response?.status === 409 && d?.confirm) {
                const flag = d.confirm === 'below_cost' ? 'allow_below_cost' : 'allow_over_limit';
                return new Promise<'ok' | 'stop'>((res) => setAsk({
                    msg: String(d.detail),
                    yes: async () => { res(await finalizeOne(r, { ...allow, [flag]: true }) === 'ok' ? 'ok' : 'stop'); },
                    no: () => { toast(`${r.shop.name}: left waiting.`); res('stop'); },
                }));
            }
            toast.error(`${r.shop.name}: ${d?.detail || 'Could not finalize.'}`, { duration: 8000 });
            return 'stop';
        }
    };
    const finalize = (targets: Booked[]) => setAsk({
        msg: `Finalize ${targets.length} booked order${targets.length > 1 ? 's' : ''} (Rs ${fmt(targets.reduce((s, r) => s + r.total, 0))}) into sale invoices? Stock is taken and the shops' balances go up.`,
        yes: async () => {
            setBusy(true);
            let n = 0;
            for (const r of targets) { if (await finalizeOne(r) === 'ok') n++; }
            setBusy(false); setTicked(new Set()); setSelId(null); load(); onChange();
            if (targets.length > 1) toast.success(`${n} of ${targets.length} orders finalized.`);
        },
    });
    const cancel = (r: Booked) => setAsk({
        msg: `Cancel the order of ${r.shop.name} (Rs ${fmt(r.total)}) booked by ${r.staff}?`,
        yes: async () => {
            try { await api.post(`v1/sales/trade-booked-orders/${r.id}/cancel/`); toast.success('Order cancelled.'); setSelId(null); load(); onChange(); }
            catch (e: any) { toast.error(e?.response?.data?.detail || 'Could not cancel.'); }
        },
    });
    const saveEdit = async () => {
        if (!sel || !edit) return;
        setBusy(true);
        try {
            const { data } = await api.patch(`v1/sales/trade-booked-orders/${sel.id}/`, { items: edit.map((i) => ({ id: i.id, qty: i.qty, bonus: i.bonus, price: i.price, discount: i.discount })) });
            setRows((rs) => (rs || []).map((x) => (x.id === data.id ? data : x))); setEdit(null); toast.success('Order changed.');
        } catch (e: any) { toast.error(e?.response?.data?.detail || 'Could not save.'); }
        finally { setBusy(false); }
    };
    const IN = `${EDIT} h-8 !text-[13px] !font-normal`;
    const lines = edit || sel?.items || [];
    return (
        <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
            <div className="flex shrink-0 flex-wrap items-center gap-2">
                <select value={status} onChange={(e) => setStatus(e.target.value)} className={`${COA_SELECT} h-8 w-40 !text-[13px]`}>
                    <option value="booked">Waiting (booked)</option><option value="finalized">Finalized</option><option value="cancelled">Cancelled</option><option value="all">All</option>
                </select>
                <select value={staff} onChange={(e) => setStaff(e.target.value)} className={`${COA_SELECT} h-8 w-48 !text-[13px]`}>
                    <option value="">All bookers</option>{bookers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
                <span className={`${LABEL} text-[13px]`}>From</span><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={`${IN} w-36`} />
                <span className={`${LABEL} text-[13px]`}>To</span><input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={`${IN} w-36`} />
                <button type="button" onClick={load} title="Refresh" className={`${ACTION_BTN} !min-w-0 !px-3`}><RefreshCw size={14} /></button>
                <span className="flex-1" />
                {status === 'booked' && <>
                    <span className="text-[13px] font-semibold text-slate-700">{ticked.size ? `${ticked.size} ticked` : `${list.length} orders · Rs ${fmt(total)}`}</span>
                    <button type="button" disabled={busy || !list.length} onClick={() => finalize(ticked.size ? list.filter((r) => ticked.has(r.id)) : list)} className={`${ACTION_BTN} !bg-emerald-600 !text-white`}>
                        {busy ? <Loader2 size={14} className="animate-spin" /> : ticked.size ? `Finalize ticked (${ticked.size})` : 'Finalize all'}</button>
                </>}
            </div>
            <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] gap-3">
                <section className="flex min-h-0 flex-col overflow-hidden border border-[#c9cdf0] bg-white">
                    <div className="min-h-0 flex-1 overflow-auto">
                        <table className="w-full table-fixed border-collapse text-[13px] leading-tight">
                            <colgroup>{[5, 16, 17, 30, 12, 20].map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}</colgroup>
                            <thead><tr>
                                <th className={TH}>{status === 'booked' && <input type="checkbox" checked={!!list.length && ticked.size === list.length} onChange={(e) => setTicked(e.target.checked ? new Set(list.map((r) => r.id)) : new Set())} />}</th>
                                {['Booked', 'Booker', 'Shop', 'Items', status === 'finalized' ? 'Invoices' : 'Amount'].map((h, k) => <th key={k} className={`${TH} ${k === 4 && status !== 'finalized' ? '!text-right' : ''}`}>{h}</th>)}
                            </tr></thead>
                            <tbody>
                                {!rows ? <tr><td colSpan={6} className="px-3 py-8 text-center text-slate-400">Loading…</td></tr>
                                    : !list.length ? <tr><td colSpan={6} className="px-3 py-8 text-center text-slate-400">{status === 'booked' ? 'No orders waiting.' : 'Nothing here.'}</td></tr>
                                        : list.map((r) => (
                                            <tr key={r.id} onClick={() => setSelId(r.id)} className={`cursor-pointer ${selId === r.id ? 'bg-[#2f5bd3] text-white' : 'hover:bg-indigo-50'}`}>
                                                <td className={TD} onClick={(e) => e.stopPropagation()}>{status === 'booked' && <input type="checkbox" checked={ticked.has(r.id)} onChange={(e) => setTicked((t) => { const n = new Set(t); if (e.target.checked) n.add(r.id); else n.delete(r.id); return n; })} />}</td>
                                                <td className={TD}>{when(r.booked_at)}</td>
                                                <td className={TD}>{r.staff}</td>
                                                <td className={TD} title={`${r.shop.acc_id} ${r.shop.name} · ${r.shop.area}`}>{r.shop.name} <span className="opacity-60">· {r.shop.area}</span></td>
                                                <td className={TD}>{r.items.length}</td>
                                                <td className={`${TD} ${status !== 'finalized' ? 'text-right font-semibold tabular-nums' : ''}`}>{status === 'finalized' ? r.invoices : fmt2(r.total)}</td>
                                            </tr>
                                        ))}
                            </tbody>
                        </table>
                    </div>
                </section>
                <section className="flex min-h-0 flex-col overflow-hidden border border-[#c9cdf0] bg-white">
                    {!sel ? <div className="flex flex-1 items-center justify-center px-6 text-center text-[14px] text-slate-500">Click an order to see its lines, change it, cancel it or finalize it.</div> : (
                        <div className="flex min-h-0 flex-1 flex-col">
                            <div className="shrink-0 border-b border-slate-200 bg-[#f2f2fa] px-3 py-2 text-[13px] leading-snug">
                                <div className="text-[15px] font-black text-[#1f2bd6]">{sel.shop.acc_id} {sel.shop.name}</div>
                                <div className="text-slate-600">{sel.shop.area} · booked by <b>{sel.staff}</b> at {when(sel.booked_at)}{sel.lat != null ? ' · location recorded' : ' · no location'}</div>
                                {sel.note && <div className="mt-1 rounded bg-amber-50 px-2 py-1 font-semibold text-amber-900">Note: {sel.note}</div>}
                                {sel.invoices && <div className="mt-1 font-bold text-emerald-700">Invoices: {sel.invoices}</div>}
                            </div>
                            <div className="min-h-0 flex-1 overflow-auto">
                                <table className="w-full table-fixed border-collapse text-[12.5px] leading-tight">
                                    <colgroup>{[30, 10, 10, 13, 12, 13, 12].map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}</colgroup>
                                    <thead><tr>{['Product', 'Qty', 'Bonus', 'TP', 'Disc', 'Net', 'Stock'].map((h, k) => <th key={k} className={`${TH} ${k ? '!text-right' : ''}`}>{h}</th>)}</tr></thead>
                                    <tbody>
                                        {lines.map((it, i) => {
                                            const loss = it.qty > 0 && (it.price * it.qty - it.discount) / it.qty < it.cost;
                                            const short = it.qty + it.bonus > it.stock;
                                            const cell = (k: 'qty' | 'bonus' | 'price' | 'discount') => edit
                                                ? <input value={String(it[k])} onChange={(e) => setEdit((ls) => (ls || []).map((x, j) => (j === i ? { ...x, [k]: parseFloat(e.target.value.replace(/[^\d.]/g, '')) || 0 } : x)))} className="h-7 w-full rounded border border-slate-300 px-1 text-right" />
                                                : fmt2(it[k]);
                                            return (
                                                <tr key={it.id + i} className={loss ? 'bg-red-50' : ''} title={loss ? `Below the purchase rate (${fmt2(it.cost)})` : ''}>
                                                    <td className={TD} title={it.name}>{it.pid} {it.name}</td>
                                                    <td className={`${TD} text-right`}>{cell('qty')}</td>
                                                    <td className={`${TD} text-right`}>{cell('bonus')}</td>
                                                    <td className={`${TD} text-right ${loss ? 'font-bold text-red-600' : ''}`}>{cell('price')}</td>
                                                    <td className={`${TD} text-right`}>{cell('discount')}</td>
                                                    <td className={`${TD} text-right font-semibold`}>{fmt2(it.price * it.qty - it.discount)}</td>
                                                    <td className={`${TD} text-right ${short ? 'font-bold text-red-600' : ''}`}>{it.stock}</td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                            <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-slate-200 bg-[#f2f2fa] px-3 py-2">
                                <span className="text-[14px] font-black">Total Rs {fmt2(lines.reduce((s, it) => s + it.price * it.qty - it.discount, 0))}</span>
                                <span className="flex-1" />
                                {sel.status === 'booked' && (edit ? <>
                                    <button type="button" onClick={() => setEdit(null)} className={ACTION_BTN}>Undo</button>
                                    <button type="button" disabled={busy} onClick={saveEdit} className={ACTION_BTN}><span className="underline">S</span>ave changes</button>
                                </> : <>
                                    <button type="button" onClick={() => setEdit(sel.items.map((x) => ({ ...x })))} className={ACTION_BTN}>Change</button>
                                    <button type="button" onClick={() => cancel(sel)} className={ACTION_BTN}>Cancel order</button>
                                    <button type="button" disabled={busy} onClick={() => finalize([sel])} className={`${ACTION_BTN} !bg-emerald-600 !text-white`}>Finalize</button>
                                </>)}
                            </div>
                        </div>
                    )}
                </section>
            </div>
        </div>
    );
}

/* ───────────────────────── Bookers ───────────────────────── */
function BookersTab({ bookers, reload, onDay }: { bookers: BookerRow[] | null; reload: () => void; onDay: (id: number) => void }) {
    const [setup, setSetup] = useState<BookerRow | null>(null);
    return (
        <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
            <p className="shrink-0 text-[13px] text-slate-700">Give each booker a login for the phone app (<b>Setup</b>), the companies whose products he books and his route (areas). Bookers are the salemen of <b>Sale Man</b> (File menu).</p>
            <section className="min-h-0 flex-1 overflow-auto border border-[#c9cdf0] bg-white">
                <table className="w-full table-fixed border-collapse text-[13px] leading-tight">
                    <colgroup>{[14, 11, 17, 15, 7, 7, 10, 7, 12].map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}</colgroup>
                    <thead><tr>{['Booker', 'App login', 'Companies', 'Route (areas)', 'Shops', 'Orders', 'Booked', 'No order', 'Last seen'].map((h, k) => <th key={k} className={`${TH} ${k >= 4 && k <= 7 ? '!text-right' : ''}`}>{h}</th>)}</tr></thead>
                    <tbody>
                        {!bookers ? <tr><td colSpan={9} className="px-3 py-8 text-center text-slate-400">Loading…</td></tr> : bookers.map((b) => (
                            <tr key={b.id} className={`hover:bg-indigo-50 ${b.status !== 'active' ? 'text-slate-400' : ''}`}>
                                <td className={`${TD} font-bold`}>{b.name}</td>
                                <td className={TD}>{b.login ? <span className="font-mono text-emerald-700">{b.login}</span> : <span className="text-slate-400">none</span>}</td>
                                <td className={TD} title={b.companies.map((c) => c.name).join(', ')}>{b.companies.map((c) => c.name).join(', ') || 'All'}</td>
                                <td className={TD} title={b.areas.map((a) => a.name).join(', ')}>{b.areas.map((a) => a.name).join(', ') || 'All shops'}</td>
                                <td className={`${TD} text-right`}>{b.today.shops}</td>
                                <td className={`${TD} text-right`}>{b.today.orders}</td>
                                <td className={`${TD} text-right font-semibold`}>{fmt(b.today.booked)}</td>
                                <td className={`${TD} text-right`}>{b.today.no_order}</td>
                                <td className={TD}>
                                    <div className="flex items-center gap-1">
                                        <span className="flex-1 truncate" title={when(b.last_seen)}>{ago(b.last_seen)}</span>
                                        <button type="button" onClick={() => onDay(b.id)} className="rounded border border-slate-300 px-1.5 text-[11px] font-bold hover:bg-white">Map</button>
                                        <button type="button" onClick={() => setSetup(b)} className="rounded border border-[#c9a77a] bg-[#fff3e2] px-1.5 text-[11px] font-bold">Setup</button>
                                    </div>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </section>
            {setup && <SetupBox b={setup} onClose={() => setSetup(null)} onSaved={() => { setSetup(null); reload(); }} />}
        </div>
    );
}

function SetupBox({ b, onClose, onSaved }: { b: BookerRow; onClose: () => void; onSaved: () => void }) {
    const [login, setLogin] = useState(b.login);
    const [pw, setPw] = useState('');
    const [cos, setCos] = useState<Set<number>>(new Set(b.companies.map((c) => c.id)));
    const [ars, setArs] = useState<Set<number>>(new Set(b.areas.map((a) => a.id)));
    const [companies, setCompanies] = useState<{ id: number; name: string }[]>([]);
    const [areas, setAreas] = useState<{ id: number; name: string; main_name: string }[]>([]);
    const [q, setQ] = useState('');
    const [busy, setBusy] = useState(false);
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
        api.get('v1/sales/trade-areas/', { params: { level: 'sub' } }).then(({ data }) => setAreas(data)).catch(() => {});
    }, []);
    const areaList = useMemo(() => { const t = q.trim().toLowerCase(); return t ? areas.filter((a) => `${a.name} ${a.main_name}`.toLowerCase().includes(t)) : areas; }, [areas, q]);
    const tog = (set: Set<number>, fn: (s: Set<number>) => void, id: number) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); fn(n); };
    const save = async () => {
        if (login.trim() && !b.login && pw.length < 6) { toast.error('Give a password of at least 6 characters.'); return; }
        setBusy(true);
        try {
            await api.post(`v1/sales/trade-bookers/${b.id}/setup/`, { username: login.trim(), password: pw, companies: [...cos], areas: [...ars] });
            toast.success(login.trim() ? `${b.name} can sign in to the booker app as "${login.trim()}".` : `${b.name}: saved.`, { duration: 7000 });
            onSaved();
        } catch (e: any) { toast.error(e?.response?.data?.detail || 'Could not save.'); }
        finally { setBusy(false); }
    };
    const IN = `${EDIT} h-8 w-full !text-[13px] !font-normal`;
    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
            <div className="flex max-h-[92vh] w-[860px] max-w-full flex-col overflow-hidden rounded-lg border border-[#9da1d8] bg-[#ececfd] shadow-2xl">
                <div className="flex items-center gap-2 bg-[#3b3f8f] px-4 py-2 text-[14px] font-bold text-white"><span className="flex-1">Setup — {b.name}</span><button onClick={onClose} className="text-white/80 hover:text-white">✕</button></div>
                <div className="grid grid-cols-[150px_minmax(0,1fr)_150px_minmax(0,1fr)] items-center gap-x-3 gap-y-2 p-4">
                    <span className={`${LABEL} text-[13px]`}>App login name</span>
                    <input value={login} onChange={(e) => setLogin(e.target.value.replace(/\s/g, ''))} placeholder="e.g. jawad" className={IN} />
                    <span className={`${LABEL} text-[13px]`}>{b.login ? 'New password' : 'Password'}</span>
                    <input value={pw} onChange={(e) => setPw(e.target.value)} placeholder={b.login ? 'leave blank to keep' : 'at least 6 characters'} className={IN} />
                    <span className="col-span-4 text-[12px] text-slate-600">Tell the booker his login and password; he opens <b>{typeof window !== 'undefined' ? window.location.origin : ''}/booker</b> on his phone. Clear the login name to stop his access.</span>
                </div>
                <div className="grid min-h-0 flex-1 grid-cols-2 gap-3 px-4 pb-3">
                    <div className="flex min-h-0 flex-col">
                        <div className={`${LABEL} mb-1 text-[13px]`}>Companies he books ({cos.size || 'all'})</div>
                        <div className="h-[300px] overflow-auto border border-slate-300 bg-white p-1 text-[13px]">
                            {companies.map((c) => <label key={c.id} className="flex items-center gap-2 px-1 py-0.5 hover:bg-indigo-50"><input type="checkbox" checked={cos.has(c.id)} onChange={() => tog(cos, setCos, c.id)} />{c.name}</label>)}
                        </div>
                    </div>
                    <div className="flex min-h-0 flex-col">
                        <div className="mb-1 flex items-center gap-2"><span className={`${LABEL} text-[13px]`}>Route — areas ({ars.size || 'all shops'})</span><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="search" className="h-7 flex-1 rounded border border-slate-300 px-2 text-[12px]" /></div>
                        <div className="h-[300px] overflow-auto border border-slate-300 bg-white p-1 text-[13px]">
                            {areaList.map((a) => <label key={a.id} className="flex items-center gap-2 px-1 py-0.5 hover:bg-indigo-50"><input type="checkbox" checked={ars.has(a.id)} onChange={() => tog(ars, setArs, a.id)} />{a.name}<span className="text-slate-400">· {a.main_name}</span></label>)}
                        </div>
                    </div>
                </div>
                <div className="flex justify-end gap-2 border-t border-[#c9cdf0] px-4 py-2.5">
                    <button type="button" onClick={onClose} className={ACTION_BTN}>Cancel</button>
                    <button type="button" disabled={busy} onClick={save} className={ACTION_BTN}>{busy ? <Loader2 size={14} className="animate-spin" /> : <><span className="underline">S</span>ave</>}</button>
                </div>
            </div>
        </div>
    );
}

/* ───────────────────────── Booker's day ───────────────────────── */
function DayTab({ bookers, id, setId }: { bookers: BookerRow[]; id: number | null; setId: (n: number | null) => void }) {
    const [date, setDate] = useState(today());
    const [d, setD] = useState<any>(null);
    useEffect(() => { if (!id && bookers.length) setId(bookers.find((b) => b.login)?.id || bookers[0].id); }, [bookers, id, setId]);
    useEffect(() => {
        if (!id) return;
        setD(null);
        const load = () => api.get(`v1/sales/trade-bookers/${id}/day/`, { params: { date } }).then(({ data }) => setD(data)).catch(() => setD({ error: true }));
        load();
        const t = date === today() ? setInterval(load, 120000) : null;   // today: follows him live
        return () => { if (t) clearInterval(t); };
    }, [id, date]);
    const b = bookers.find((x) => x.id === id);
    const visits: Visit[] = d?.visits || [];
    return (
        <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
            <div className="flex shrink-0 flex-wrap items-center gap-2">
                <select value={id ?? ''} onChange={(e) => setId(Number(e.target.value) || null)} className={`${COA_SELECT} h-8 w-56 !text-[13px]`}>
                    {bookers.map((x) => <option key={x.id} value={x.id}>{x.name}{x.login ? '' : ' (no app login)'}</option>)}
                </select>
                <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className={`${EDIT} h-8 w-40 !text-[13px] !font-normal`} />
                {d?.today && <span className="text-[13px] font-semibold text-slate-700">
                    {d.today.shops} of {d.route_shops} shops visited · {d.today.orders} orders · Rs {fmt(d.today.booked)} · {d.today.no_order} no order/closed · {d.pings.length} location points
                </span>}
                <span className="flex-1" />
                <span className="flex items-center gap-3 text-[12px] font-semibold">
                    {Object.entries({ order: 'Order', no_order: 'No order', closed: 'Closed' }).map(([k, l]) => <span key={k} className="flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-full" style={{ background: KIND_COLOR[k] }} />{l}</span>)}
                    <span className="flex items-center gap-1"><span className="inline-block h-1 w-5 bg-[#2B2F8F]" />Route</span>
                </span>
            </div>
            <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-3">
                <section className="min-h-0 overflow-hidden border border-[#c9cdf0] bg-white">
                    {d && !d.error ? <DayMap pings={d.pings} visits={visits} last={b && b.last_lat != null ? { lat: b.last_lat, lng: b.last_lng as number } : null} />
                        : <div className="flex h-full items-center justify-center text-sm text-slate-500">{d?.error ? 'Could not load.' : 'Loading…'}</div>}
                </section>
                <section className="flex min-h-0 flex-col overflow-hidden border border-[#c9cdf0] bg-white">
                    <div className="min-h-0 flex-1 overflow-auto">
                        <table className="w-full table-fixed border-collapse text-[12.5px] leading-tight">
                            <colgroup>{[6, 11, 39, 18, 13, 13].map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}</colgroup>
                            <thead><tr>{['#', 'Time', 'Shop', 'Result', 'Order', 'Gap'].map((h, k) => <th key={k} className={`${TH} ${k >= 4 ? '!text-right' : ''}`}>{h}</th>)}</tr></thead>
                            <tbody>
                                {!visits.length ? <tr><td colSpan={6} className="px-3 py-8 text-center text-slate-400">{d ? 'No visits this day.' : ''}</td></tr> : visits.map((v, i) => {
                                    const gap = i ? Math.round((+new Date(v.at) - +new Date(visits[i - 1].at)) / 60000) : null;
                                    return (
                                        <tr key={i}>
                                            <td className={TD}>{i + 1}</td>
                                            <td className={TD}>{hm(v.at)}</td>
                                            <td className={TD} title={`${v.shop.acc_id} ${v.shop.name} · ${v.shop.area}${v.note ? ` · ${v.note}` : ''}`}>{v.shop.name} <span className="text-slate-400">· {v.shop.area}</span></td>
                                            <td className={TD}><span className="font-bold" style={{ color: KIND_COLOR[v.kind] }}>{v.kind_label}</span>{v.lat == null ? <span className="text-slate-400"> · no GPS</span> : ''}</td>
                                            <td className={`${TD} text-right`}>{v.order_total != null ? fmt(v.order_total) : ''}</td>
                                            <td className={`${TD} text-right ${gap != null && gap > 45 ? 'font-bold text-red-600' : ''}`}>{gap != null ? `${gap} min` : ''}</td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </section>
            </div>
        </div>
    );
}
