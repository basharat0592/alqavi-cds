"use client";

/*
 * AL-QAVI TRADERS — Order Booker app (phone).
 * The booker signs in with the login the office gave him (Trade › Bookers), sees the shops
 * of his route with their balance, books orders at the trade price (they wait in Trade ›
 * Booked Orders until the office finalises them into sale invoices), marks a shop "no order"
 * or "closed", and sees today's orders. Every order / visit carries the phone's location,
 * and while the app is open it sends the location every 2 minutes.
 * Without internet the app keeps working: shops and products are kept on the phone, orders
 * and visits wait in a queue and go to the office as soon as the internet is back.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';

const API = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000/api').replace(/\/$/, '') + '/v1/';
const K = { access: 'bk_access', refresh: 'bk_refresh', shops: 'bk_shops', products: 'bk_products', me: 'bk_me', queue: 'bk_queue' };
const PING_MS = 120000;

type Shop = { id: number; acc_id: string; name: string; area: string; cell: string; address: string; balance: number; limit: number | null; today: string };
type Prod = { id: string; pid: string; name: string; company: string; tp: number; retail: number; stock: number; carton: number };
type Me = { id: number; name: string; companies: string[]; areas: string[]; today: { visits: number; shops: number; orders: number; booked: number; no_order: number } };
type Line = { qty: number; bonus: number };
type Job = { kind: 'order' | 'visit'; body: any; label: string };

const ls = {
    get<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) as T : d; } catch { return d; } },
    set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full / blocked */ } },
    del(k: string) { try { localStorage.removeItem(k); } catch { /* blocked */ } },
};
const money = (v: number) => Math.round(v || 0).toLocaleString('en-US');
const ref = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const http = axios.create({ baseURL: API, timeout: 20000 });
http.interceptors.request.use((c) => {
    const t = ls.get<string>(K.access, '');
    if (t) c.headers.Authorization = `Bearer ${t}`;
    return c;
});
http.interceptors.response.use((r) => r, async (err) => {
    const cfg = err.config || {};
    if (err.response?.status === 401 && !cfg._retry && ls.get<string>(K.refresh, '')) {
        cfg._retry = true;
        try {
            const { data } = await axios.post(API + 'users/token/refresh/', { refresh: ls.get<string>(K.refresh, '') });
            ls.set(K.access, data.access);
            if (data.refresh) ls.set(K.refresh, data.refresh);
            return http(cfg);
        } catch { /* fall through: sign in again */ }
    }
    return Promise.reject(err);
});

function where(): Promise<{ lat?: number; lng?: number; accuracy?: number }> {
    return new Promise((res) => {
        if (typeof navigator === 'undefined' || !navigator.geolocation) return res({});
        navigator.geolocation.getCurrentPosition(
            (p) => res({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), accuracy: Math.round(p.coords.accuracy) }),
            () => res({}), { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
    });
}
const errText = (e: any, d = 'Something went wrong.') => String(e?.response?.data?.detail || (e?.response ? d : 'No internet.'));

/* ───────────────────────── sign in ───────────────────────── */
function SignIn({ onDone }: { onDone: () => void }) {
    const [u, setU] = useState(''); const [p, setP] = useState(''); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState('');
    const go = async (e: React.FormEvent) => {
        e.preventDefault(); setBusy(true); setMsg('');
        try {
            const { data } = await axios.post(API + 'users/token/', { username: u.trim(), password: p });
            ls.set(K.access, data.access); ls.set(K.refresh, data.refresh);
            await http.get('sales/trade-booker/me/');
            onDone();
        } catch (er: any) {
            ls.del(K.access); ls.del(K.refresh);
            setMsg(er?.response?.status === 403 ? 'This login is not an order booker. Ask the office.' : er?.response ? 'Wrong login name or password.' : 'No internet.');
        } finally { setBusy(false); }
    };
    return (
        <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-br from-[#2B2F8F] to-[#1A1D63] p-5">
            <form onSubmit={go} className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl">
                <img src="/brand/aqt-monogram.png" alt="Al-Qavi Traders" className="mx-auto h-14 w-auto" />
                <h1 className="mt-3 text-center text-xl font-black text-[#2B2F8F]">Order Booker</h1>
                <p className="mb-5 text-center text-sm text-slate-500">AL-QAVI TRADERS</p>
                <label className="mb-1 block text-sm font-bold text-slate-700">Login name</label>
                <input value={u} onChange={(e) => setU(e.target.value)} autoCapitalize="none" autoComplete="username" className="mb-3 h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-[#2B2F8F]" />
                <label className="mb-1 block text-sm font-bold text-slate-700">Password</label>
                <input type="password" value={p} onChange={(e) => setP(e.target.value)} autoComplete="current-password" className="mb-4 h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-[#2B2F8F]" />
                {msg && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{msg}</p>}
                <button disabled={busy || !u || !p} className="h-12 w-full rounded-xl bg-[#2B2F8F] text-base font-bold text-white disabled:opacity-50">{busy ? 'Signing in…' : 'Sign in'}</button>
            </form>
        </div>
    );
}

/* ───────────────────────── the app ───────────────────────── */
export default function BookerApp() {
    const [ready, setReady] = useState(false);
    const [signed, setSigned] = useState(false);
    useEffect(() => { document.title = 'Order Booker — AL-QAVI TRADERS'; setSigned(!!ls.get<string>(K.access, '')); setReady(true); }, []);
    if (!ready) return null;
    if (!signed) return <SignIn onDone={() => setSigned(true)} />;
    return <Booker onSignOut={() => { [K.access, K.refresh, K.me].forEach(ls.del); setSigned(false); }} />;
}

function Booker({ onSignOut }: { onSignOut: () => void }) {
    const [me, setMe] = useState<Me | null>(() => ls.get<Me | null>(K.me, null));
    const [shops, setShops] = useState<Shop[]>(() => ls.get<Shop[]>(K.shops, []));
    const [prods, setProds] = useState<Prod[]>(() => ls.get<Prod[]>(K.products, []));
    const [queue, setQueue] = useState<Job[]>(() => ls.get<Job[]>(K.queue, []));
    const [online, setOnline] = useState(true);
    const [tab, setTab] = useState<'shops' | 'orders'>('shops');
    const [shop, setShop] = useState<Shop | null>(null);
    const [booking, setBooking] = useState(false);
    const [toast, setToast] = useState<{ t: string; ok: boolean } | null>(null);
    const [gps, setGps] = useState<'ok' | 'off' | '?'>('?');
    const say = (t: string, ok = true) => { setToast({ t, ok }); setTimeout(() => setToast(null), 3500); };

    const load = useCallback(async () => {
        try {
            const [m, s, p] = await Promise.all([http.get('sales/trade-booker/me/'), http.get('sales/trade-booker/shops/'), http.get('sales/trade-booker/products/')]);
            setMe(m.data); setShops(s.data); setProds(p.data);
            ls.set(K.me, m.data); ls.set(K.shops, s.data); ls.set(K.products, p.data);
            setOnline(true);
        } catch (e: any) {
            if (e?.response?.status === 401 || e?.response?.status === 403) { onSignOut(); return; }
            setOnline(false);
        }
    }, [onSignOut]);

    // Queue: orders / visits made without internet go when it is back.
    const flushing = useRef(false);
    const flush = useCallback(async () => {
        if (flushing.current) return;
        flushing.current = true;
        try {
            let q = ls.get<Job[]>(K.queue, []);
            while (q.length) {
                const j = q[0];
                try {
                    await http.post(j.kind === 'order' ? 'sales/trade-booker/order/' : 'sales/trade-booker/visit/', j.body);
                } catch (e: any) {
                    if (!e?.response) { setOnline(false); break; }   // still no internet
                    say(`Not sent: ${j.label} — ${errText(e)}`, false);   // refused: drop it, say why
                }
                q = q.slice(1); ls.set(K.queue, q); setQueue(q);
            }
            if (!q.length) setOnline(true);
        } finally { flushing.current = false; }
    }, []);

    useEffect(() => {
        load(); flush();
        const on = () => { setOnline(true); flush(); load(); };
        const off = () => setOnline(false);
        window.addEventListener('online', on); window.addEventListener('offline', off);
        const t = setInterval(flush, 30000);
        return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); clearInterval(t); };
    }, [load, flush]);

    // Live location while the app is open.
    useEffect(() => {
        const ping = async () => {
            const w = await where();
            if (w.lat == null) { setGps('off'); return; }
            setGps('ok');
            let battery: number | undefined;
            try { const b = await (navigator as any).getBattery?.(); if (b) battery = Math.round(b.level * 100); } catch { /* not offered */ }
            http.post('sales/trade-booker/ping/', { ...w, battery, at: new Date().toISOString() }).catch(() => { /* offline: next time */ });
        };
        ping();
        const t = setInterval(ping, PING_MS);
        return () => clearInterval(t);
    }, []);

    const send = async (job: Job) => {
        try {
            const { data } = await http.post(job.kind === 'order' ? 'sales/trade-booker/order/' : 'sales/trade-booker/visit/', job.body);
            setOnline(true);
            return data;
        } catch (e: any) {
            if (e?.response) throw e;   // refused by the office system: show why
            const q = [...ls.get<Job[]>(K.queue, []), job]; ls.set(K.queue, q); setQueue(q); setOnline(false);
            return { queued: true };
        }
    };
    const markShop = (id: number, today: string) => {
        setShops((s) => { const n = s.map((x) => (x.id === id ? { ...x, today: x.today === 'order' ? 'order' : today } : x)); ls.set(K.shops, n); return n; });
    };

    const visit = async (s: Shop, kind: 'no_order' | 'closed') => {
        const w = await where();
        try {
            const r = await send({ kind: 'visit', label: `${s.name} (${kind === 'closed' ? 'closed' : 'no order'})`,
                body: { account: s.id, kind, ...w, client_ref: ref(), at: new Date().toISOString() } });
            markShop(s.id, kind);
            say(r?.queued ? 'Saved on the phone — will be sent when the internet is back.' : kind === 'closed' ? 'Marked: shop closed.' : 'Marked: no order.');
            setShop(null);
        } catch (e) { say(errText(e), false); }
    };

    if (shop && booking) {
        return <OrderForm shop={shop} prods={prods} onBack={() => setBooking(false)} onSend={async (items, note) => {
            const w = await where();
            const r = await send({ kind: 'order', label: `order of ${shop.name}`,
                body: { account: shop.id, items, note, ...w, client_ref: ref(), at: new Date().toISOString() } });
            markShop(shop.id, 'order');
            say(r?.queued ? 'Order saved on the phone — it goes to the office when the internet is back.' : `Order booked: Rs ${money(r.total)}.`);
            setBooking(false); setShop(null); load();
        }} />;
    }

    return (
        <div className="mx-auto flex min-h-screen max-w-xl flex-col bg-slate-100">
            <header className="sticky top-0 z-10 bg-[#2B2F8F] px-4 pb-3 pt-3 text-white shadow">
                <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                        <div className="truncate text-lg font-black">{me?.name || 'Order Booker'}</div>
                        <div className="truncate text-xs text-indigo-200">{(me?.companies || []).join(', ')}</div>
                    </div>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${online ? 'bg-emerald-500' : 'bg-red-500'}`}>{online ? 'Online' : 'Offline'}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${gps === 'ok' ? 'bg-emerald-500' : gps === 'off' ? 'bg-amber-500' : 'bg-white/20'}`}>{gps === 'off' ? 'GPS off' : 'GPS'}</span>
                    <button onClick={() => { if (confirm('Sign out?')) onSignOut(); }} className="rounded-lg bg-white/15 px-2 py-1 text-xs font-bold">Sign out</button>
                </div>
                {me && (
                    <div className="mt-2 grid grid-cols-4 gap-1.5 text-center">
                        {[['Shops', me.today.shops], ['Orders', me.today.orders], ['Booked', money(me.today.booked)], ['No order', me.today.no_order]].map(([l, v]) => (
                            <div key={l as string} className="rounded-lg bg-white/10 py-1"><div className="text-[15px] font-black">{v}</div><div className="text-[10px] text-indigo-200">{l}</div></div>
                        ))}
                    </div>
                )}
                {gps === 'off' && <div className="mt-2 rounded-lg bg-amber-400 px-2 py-1 text-xs font-bold text-slate-900">Turn on Location (GPS) for this site — the office needs it.</div>}
                {queue.length > 0 && <div className="mt-2 rounded-lg bg-[#FFD21F] px-2 py-1 text-xs font-bold text-[#1F2370]">{queue.length} waiting to be sent (no internet)</div>}
                <div className="mt-2 grid grid-cols-2 gap-1 rounded-xl bg-white/10 p-1">
                    {(['shops', 'orders'] as const).map((t) => (
                        <button key={t} onClick={() => setTab(t)} className={`rounded-lg py-1.5 text-sm font-bold ${tab === t ? 'bg-white text-[#2B2F8F]' : 'text-white'}`}>{t === 'shops' ? 'My Shops' : "Today's Orders"}</button>
                    ))}
                </div>
            </header>

            {tab === 'shops' ? <ShopList shops={shops} onPick={setShop} /> : <TodayOrders />}

            {shop && !booking && (
                <div className="fixed inset-0 z-20 flex items-end bg-black/40" onClick={() => setShop(null)}>
                    <div className="mx-auto w-full max-w-xl rounded-t-3xl bg-white p-5 pb-8" onClick={(e) => e.stopPropagation()}>
                        <div className="mx-auto mb-3 h-1.5 w-12 rounded-full bg-slate-300" />
                        <div className="text-lg font-black text-slate-900">{shop.name}</div>
                        <div className="text-sm text-slate-500">{shop.acc_id} · {shop.area}{shop.cell ? ` · ${shop.cell}` : ''}</div>
                        {shop.address && <div className="mt-1 text-sm text-slate-500">{shop.address}</div>}
                        <div className="mt-3 flex gap-2">
                            <div className="flex-1 rounded-xl bg-slate-100 p-2.5"><div className="text-[11px] font-bold uppercase text-slate-500">Balance</div><div className={`text-lg font-black ${shop.balance > 0 ? 'text-red-600' : 'text-emerald-700'}`}>Rs {money(shop.balance)}</div></div>
                            {shop.limit ? <div className="flex-1 rounded-xl bg-slate-100 p-2.5"><div className="text-[11px] font-bold uppercase text-slate-500">Credit limit</div><div className="text-lg font-black text-slate-800">Rs {money(shop.limit)}</div></div> : null}
                        </div>
                        {shop.limit && shop.balance >= shop.limit ? <div className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-bold text-red-700">Over the credit limit — collect payment first.</div> : null}
                        <button onClick={() => setBooking(true)} className="mt-4 h-14 w-full rounded-2xl bg-emerald-600 text-lg font-black text-white">Book Order</button>
                        <div className="mt-2 grid grid-cols-2 gap-2">
                            <button onClick={() => visit(shop, 'no_order')} className="h-12 rounded-2xl bg-amber-100 font-bold text-amber-900">No Order</button>
                            <button onClick={() => visit(shop, 'closed')} className="h-12 rounded-2xl bg-slate-200 font-bold text-slate-800">Shop Closed</button>
                        </div>
                    </div>
                </div>
            )}
            {toast && <div className={`fixed inset-x-4 bottom-5 z-30 mx-auto max-w-md rounded-xl px-4 py-3 text-center text-sm font-bold text-white shadow-xl ${toast.ok ? 'bg-emerald-600' : 'bg-red-600'}`}>{toast.t}</div>}
        </div>
    );
}

function ShopList({ shops, onPick }: { shops: Shop[]; onPick: (s: Shop) => void }) {
    const [q, setQ] = useState('');
    const list = useMemo(() => {
        const t = q.trim().toLowerCase();
        return t ? shops.filter((s) => s.name.toLowerCase().includes(t) || s.acc_id.includes(t) || s.area.toLowerCase().includes(t)) : shops;
    }, [shops, q]);
    const done = shops.filter((s) => s.today).length;
    const chip: Record<string, [string, string]> = { order: ['Order ✓', 'bg-emerald-100 text-emerald-800'], no_order: ['No order', 'bg-amber-100 text-amber-800'], closed: ['Closed', 'bg-slate-200 text-slate-700'], visit: ['Visited', 'bg-sky-100 text-sky-800'] };
    return (
        <div className="flex-1 p-3">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search shop, code or area" className="mb-2 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base outline-none focus:border-[#2B2F8F]" />
            <div className="mb-2 text-xs font-bold text-slate-500">{done} of {shops.length} shops done today</div>
            <div className="flex flex-col gap-2">
                {list.map((s) => (
                    <button key={s.id} onClick={() => onPick(s)} className="flex items-center gap-3 rounded-2xl bg-white p-3 text-left shadow-sm active:scale-[0.99]">
                        <div className="min-w-0 flex-1">
                            <div className="truncate font-bold text-slate-900">{s.name}</div>
                            <div className="truncate text-xs text-slate-500">{s.acc_id} · {s.area}</div>
                        </div>
                        <div className="shrink-0 text-right">
                            <div className={`text-sm font-black ${s.balance > 0 ? 'text-red-600' : 'text-slate-400'}`}>{s.balance > 0 ? `Rs ${money(s.balance)}` : '—'}</div>
                            {s.today && <span className={`mt-0.5 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${chip[s.today]?.[1] || ''}`}>{chip[s.today]?.[0] || s.today}</span>}
                        </div>
                    </button>
                ))}
                {!list.length && <div className="p-8 text-center text-sm text-slate-500">{shops.length ? 'No shop matches.' : 'No shops on your route yet — ask the office.'}</div>}
            </div>
        </div>
    );
}

function OrderForm({ shop, prods, onBack, onSend }: { shop: Shop; prods: Prod[]; onBack: () => void; onSend: (items: any[], note: string) => Promise<void> }) {
    const [q, setQ] = useState('');
    const [lines, setLines] = useState<Record<string, Line>>({});
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const [showCart, setShowCart] = useState(false);
    const list = useMemo(() => {
        const t = q.trim().toLowerCase();
        const base = showCart ? prods.filter((p) => lines[p.id]) : prods;
        return t ? base.filter((p) => p.name.toLowerCase().includes(t) || p.pid.includes(t) || p.company.toLowerCase().includes(t)) : base;
    }, [prods, q, showCart, lines]);
    const set = (id: string, k: keyof Line, v: number) => setLines((l) => {
        const cur = l[id] || { qty: 0, bonus: 0 };
        const n = { ...cur, [k]: Math.max(0, v) };
        const out = { ...l };
        if (n.qty <= 0 && n.bonus <= 0) delete out[id]; else out[id] = n;
        return out;
    });
    const picked = prods.filter((p) => lines[p.id]);
    const total = picked.reduce((s, p) => s + p.tp * (lines[p.id]?.qty || 0), 0);
    const submit = async () => {
        if (!picked.length || busy) return;
        setBusy(true); setErr('');
        try { await onSend(picked.map((p) => ({ id: p.id, qty: lines[p.id].qty, bonus: lines[p.id].bonus })), note); }
        catch (e) { setErr(errText(e, 'The order was not saved.')); }
        finally { setBusy(false); }
    };
    return (
        <div className="mx-auto flex min-h-screen max-w-xl flex-col bg-slate-100">
            <header className="sticky top-0 z-10 bg-[#2B2F8F] px-4 py-3 text-white shadow">
                <div className="flex items-center gap-2">
                    <button onClick={() => { if (!picked.length || confirm('Leave this order?')) onBack(); }} className="rounded-lg bg-white/15 px-3 py-1.5 text-sm font-bold">‹ Back</button>
                    <div className="min-w-0 flex-1"><div className="truncate font-black">{shop.name}</div><div className="truncate text-xs text-indigo-200">New order · trade price</div></div>
                </div>
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search product, PID or company" className="mt-2 h-11 w-full rounded-xl px-3 text-base text-slate-900 outline-none" />
                <div className="mt-2 grid grid-cols-2 gap-1 rounded-xl bg-white/10 p-1">
                    <button onClick={() => setShowCart(false)} className={`rounded-lg py-1 text-sm font-bold ${!showCart ? 'bg-white text-[#2B2F8F]' : ''}`}>All products</button>
                    <button onClick={() => setShowCart(true)} className={`rounded-lg py-1 text-sm font-bold ${showCart ? 'bg-white text-[#2B2F8F]' : ''}`}>In order ({picked.length})</button>
                </div>
            </header>
            <div className="flex-1 p-3 pb-44">
                <div className="flex flex-col gap-2">
                    {list.slice(0, 200).map((p) => {
                        const l = lines[p.id];
                        return (
                            <div key={p.id} className={`rounded-2xl bg-white p-3 shadow-sm ${l ? 'ring-2 ring-emerald-500' : ''}`}>
                                <div className="flex items-start gap-2">
                                    <div className="min-w-0 flex-1">
                                        <div className="font-bold leading-tight text-slate-900">{p.name}</div>
                                        <div className="text-xs text-slate-500">{p.pid} · {p.company}{p.carton > 1 ? ` · ${p.carton}/ctn` : ''}</div>
                                    </div>
                                    <div className="shrink-0 text-right">
                                        <div className="font-black text-[#2B2F8F]">Rs {money(p.tp)}</div>
                                        <div className={`text-[11px] font-bold ${p.stock > 0 ? 'text-emerald-700' : 'text-red-600'}`}>Stock {p.stock}</div>
                                    </div>
                                </div>
                                <div className="mt-2 flex items-center gap-2">
                                    {(['qty', 'bonus'] as const).map((k) => (
                                        <div key={k} className="flex flex-1 items-center gap-1">
                                            <span className="w-11 text-[11px] font-bold uppercase text-slate-500">{k === 'qty' ? 'Qty' : 'Bonus'}</span>
                                            <button onClick={() => set(p.id, k, (l?.[k] || 0) - 1)} className="h-10 w-10 rounded-xl bg-slate-200 text-xl font-black">−</button>
                                            <input inputMode="numeric" value={l?.[k] || ''} placeholder="0" onChange={(e) => set(p.id, k, parseInt(e.target.value.replace(/\D/g, '') || '0', 10))}
                                                className="h-10 w-full min-w-0 rounded-xl border border-slate-300 text-center text-base font-bold outline-none" />
                                            <button onClick={() => set(p.id, k, (l?.[k] || 0) + 1)} className="h-10 w-10 rounded-xl bg-[#2B2F8F] text-xl font-black text-white">+</button>
                                        </div>
                                    ))}
                                </div>
                                {l && p.stock < l.qty + l.bonus && <div className="mt-1 text-xs font-bold text-red-600">More than the stock ({p.stock}).</div>}
                            </div>
                        );
                    })}
                    {!list.length && <div className="p-8 text-center text-sm text-slate-500">{showCart ? 'Nothing in the order yet.' : 'No product matches.'}</div>}
                </div>
            </div>
            <div className="fixed inset-x-0 bottom-0 z-10 mx-auto max-w-xl border-t border-slate-200 bg-white p-3 shadow-[0_-8px_20px_-12px_rgba(0,0,0,0.3)]">
                <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={250} placeholder="Note for the office (optional)" className="mb-2 h-10 w-full rounded-xl border border-slate-300 px-3 text-sm outline-none" />
                {err && <div className="mb-2 rounded-lg bg-red-50 px-3 py-1.5 text-sm font-bold text-red-700">{err}</div>}
                <button onClick={submit} disabled={!picked.length || busy} className="flex h-14 w-full items-center justify-between rounded-2xl bg-emerald-600 px-5 text-white disabled:opacity-50">
                    <span className="text-left text-sm font-bold">{picked.length} items</span>
                    <span className="text-lg font-black">{busy ? 'Sending…' : `Book · Rs ${money(total)}`}</span>
                </button>
            </div>
        </div>
    );
}

function TodayOrders() {
    const [d, setD] = useState<{ today: Me['today']; orders: any[] } | null>(null);
    const [msg, setMsg] = useState('');
    useEffect(() => { http.get('sales/trade-booker/orders/').then(({ data }) => setD(data)).catch((e) => setMsg(errText(e))); }, []);
    const label: Record<string, string> = { booked: 'Waiting for office', finalized: 'Invoiced', cancelled: 'Cancelled' };
    if (msg) return <div className="p-8 text-center text-sm text-slate-500">{msg}</div>;
    if (!d) return <div className="p-8 text-center text-sm text-slate-500">Loading…</div>;
    return (
        <div className="flex-1 p-3">
            <div className="mb-2 text-xs font-bold text-slate-500">{d.orders.length} orders · Rs {money(d.today.booked)}</div>
            <div className="flex flex-col gap-2">
                {d.orders.map((o) => (
                    <div key={o.id} className="rounded-2xl bg-white p-3 shadow-sm">
                        <div className="flex items-start gap-2">
                            <div className="min-w-0 flex-1"><div className="truncate font-bold">{o.shop.name}</div>
                                <div className="text-xs text-slate-500">{new Date(o.booked_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · {o.items.length} items</div></div>
                            <div className="text-right"><div className="font-black text-[#2B2F8F]">Rs {money(o.total)}</div>
                                <span className={`text-[11px] font-bold ${o.status === 'finalized' ? 'text-emerald-700' : o.status === 'cancelled' ? 'text-red-600' : 'text-amber-700'}`}>{label[o.status] || o.status}{o.invoices ? ` · ${o.invoices}` : ''}</span></div>
                        </div>
                    </div>
                ))}
                {!d.orders.length && <div className="p-8 text-center text-sm text-slate-500">No orders yet today.</div>}
            </div>
        </div>
    );
}
