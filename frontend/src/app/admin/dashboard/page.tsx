"use client";

/*
 * AL-QAVI TRADER'S — Admin Dashboard (Trade 2.1 style)
 * Rebuilt on the alqavi_old branch to mirror the legacy "Trade" desktop app:
 * a top menu bar, a big brand title and a grid of colour-coded action buttons.
 * The "Expiry List" and "Stock Minimum Range List" open as their own windows
 * from the two buttons at the right of the menu bar (with their counts).
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
    Package, Boxes, CalendarClock, ShoppingCart, ScanLine, RefreshCcw,
    TrendingUp, RotateCcw, ClipboardList, CreditCard, ArrowDownLeft, ArrowUpRight,
    BookOpen, Database, KeyRound, Receipt, Wallet, BarChart3, FileText, Users,
    ChevronDown, ChevronRight, X, Heart, PiggyBank, ShoppingBag } from 'lucide-react';
import { authService } from '@/lib/auth';
import { productService } from '@/lib/api';
import api from '@/lib/axios';
import { openPopup } from '@/lib/popup';
import FitStage from '@/components/trade/FitStage';
import { canOpen, loadMyPerms, type MyPerms } from '@/lib/tradePerms';

/* The signed-in login's Trade rights (User-Role Permissions): windows it may not open are greyed out. */
function usePerms() {
    const [p, setP] = useState<MyPerms | null>(null);
    useEffect(() => { loadMyPerms().then(setP); }, []);
    return p;
}

/* ───────────────────────── Top menu bar (File / Product / …) ───────────────────────── */
// `inPlace` links navigate this window; every other item opens its screen in a
// pop-up window, like the legacy desktop app.
type MenuLink = { label?: string; href?: string; action?: 'logon' | 'logoff' | 'exit' | 'about'; inPlace?: boolean; disabled?: boolean; sub?: boolean; sep?: boolean; children?: MenuLink[] };
type Menu = { title: string; items: MenuLink[] };

// Same menus as the legacy Trade 1.0 console. Screens not built yet are greyed out.
const SEP: MenuLink = { sep: true };
const MENUS: Menu[] = [
    { title: 'File', items: [
        { label: 'Sale Man', href: '/admin/trade/staff' },
        SEP,
        { label: 'Log On', action: 'logon' },
        { label: 'Log Off', action: 'logoff' },
        { label: 'Exit', action: 'exit' },
    ] },
    { title: 'Product', items: [
        { label: 'Companies', href: '/admin/trade/companies' },
        { label: 'Product Category', href: '/admin/trade/product-category' },
        { label: 'Product Detail', href: '/admin/trade/product-detail' },
        SEP,
        { label: 'Purchase Order', href: '/admin/trade/purchase-order' },
        SEP,
        { label: 'Purchase Stock', href: '/admin/trade/purchase' },
        { label: 'Purchase Return', href: '/admin/trade/purchase-return' },
        SEP,
        { label: 'Product Stock Damage', href: '/admin/trade/damage-stock' },
        { label: 'Product Stock Damage Reverse', href: '/admin/trade/damage-reverse' },
        SEP,
        { label: 'Update Rates /  Expiry Date', href: '/admin/trade/update-rates' },
    ] },
    { title: 'Sale', items: [
        { label: 'Sale Invoice', href: '/admin/trade/sale-invoice' },
        { label: 'Sale and Sale Return Records', href: '/admin/trade/sale-records' },
        SEP,
        { label: 'Sale Return', href: '/admin/trade/sale-return' },
    ] },
    { title: 'Accounts', items: [
        { label: 'District', href: '/admin/trade/district' },
        { label: 'Main Area', href: '/admin/trade/main-area' },
        { label: 'Sub Area', href: '/admin/trade/sub-area' },
        { label: 'Accounts 2nd Level', href: '/admin/trade/accounts-2nd-level' },
        { label: 'Accounts 3rd Level', href: '/admin/trade/accounts-3rd-level' },
        { label: 'Chart of Accounts', href: '/admin/trade/chart-of-account' },
        SEP,
        { label: 'Financial Year', href: '/admin/trade/financial-year' },
        SEP,
        { label: 'Opening entries', sub: true, children: [
            { label: 'Opening Stock ( Add )', href: '/admin/trade/opening-stock-add' },
            { label: 'Opening Stock ( Less )', href: '/admin/trade/opening-stock-less' },
            SEP,
            { label: 'Opening Assets', href: '/admin/trade/opening-assets' },
            { label: 'Opening Receivable', href: '/admin/trade/opening-receivable' },
            { label: 'Opening Liabilities', href: '/admin/trade/opening-liabilities' },
        ] },
        SEP,
        { label: 'Receipt Voucher', href: '/admin/trade/receipt-voucher' },
        SEP,
        { label: 'Payment Voucher', href: '/admin/trade/payment-voucher' },
        SEP,
        { label: 'Expense Voucher', href: '/admin/trade/expense-voucher' },
        SEP,
        { label: 'Credit Card Voucher', href: '/admin/trade/card-voucher' },
        SEP,
        { label: 'Short / Excess', sub: true, children: [
            { label: 'Stock Excess', href: '/admin/trade/stock-excess' },
            { label: 'Stock Short', href: '/admin/trade/stock-short' },
            { label: 'Cash Excess', href: '/admin/trade/cash-excess' },
            { label: 'Cash Short', href: '/admin/trade/cash-short' },
        ] },
        SEP,
        { label: 'Bank', sub: true, children: [
            { label: 'Bank Deposit', disabled: true },
            SEP,
            { label: 'Bank Withdrawal', href: '/admin/trade/bank-withdrawal' },
            SEP,
            { label: 'Cheque Management', href: '/admin/trade/cheque-management' },
        ] },
        { label: 'Add Credit Card', href: '/admin/trade/credit-card' },
        { label: 'Credit Card Report', href: '/admin/trade/credit-card-report' },
        SEP,
        { label: 'Post Voucher (Manually)', href: '/admin/trade/general-voucher' },
        { label: 'Forward the Profit and Loss', href: '/admin/trade/forward-profit-loss' },
        SEP,
        { label: 'Partnership', href: '/admin/trade/partnership' },
        { label: 'Investors', href: '/admin/trade/investors' },
        { label: 'Partners & Investors Report', href: '/admin/trade/partnership?tab=report&show=both' },
        SEP,
        { label: 'Online Orders (shop)', href: '/admin/trade/online-orders' },
        { label: 'Booked Orders (bookers)', href: '/admin/trade/bookers' },
        { label: 'Bookers — app logins, routes, map', href: '/admin/trade/bookers?tab=bookers' },
        { label: 'Donation', href: '/admin/trade/donation' },
    ] },
    { title: 'Setup', items: [
        { label: 'New User', href: '/admin/trade/new-user' },
        { label: 'Change Password', href: '/admin/trade/change-password' },
        SEP,
        { label: 'Backup Data Base', href: '/admin/trade/backup' },
        { label: 'Restore Data Base', disabled: true },
        SEP,
        { label: 'Distribution Setting', href: '/admin/trade/distribution-setting' },
        { label: 'User-Role Permissions', href: '/admin/trade/user-permissions' },
    ] },
    { title: 'Reports', items: [
        { label: 'Data Reports', href: '/admin/trade/reports' },
        SEP,
        { label: 'Business Position (summary, balance sheet)', href: '/admin/trade/business' },
        { label: 'Booker Credit in Market', href: '/admin/trade/business?tab=credit' },
        { label: 'Company Credit in Market', href: '/admin/trade/business?tab=company_credit' },
        { label: 'Companies — to pay / to take', href: '/admin/trade/business?tab=suppliers' },
        { label: 'Stock company-wise (pur. / sale value)', href: '/admin/trade/business?tab=stock' },
        { label: 'Booker Daily Sale & Profit', href: '/admin/trade/business?tab=sale' },
        SEP,
        { label: 'Business Summary (report)', href: '/admin/trade/reports?cat=408&report=business_summary' },
        { label: 'Load Sheet (Saleman)', href: '/admin/trade/reports?cat=408&report=load_sheet' },
        { label: 'Return Summary', href: '/admin/trade/reports?cat=408&report=return_summary' },
        { label: 'Saleman Day Closing', href: '/admin/trade/reports?cat=408&report=saleman_day_closing' },
        { label: 'Daily Cash Flow (Cash Closing)', href: '/admin/trade/reports?cat=408&report=daily_cash_flow' },
    ] },
    { title: 'About', items: [
        { label: 'About Me', action: 'about' },
    ] },
];

const num0 = (v: any) => { const n = parseFloat(v); return isFinite(n) ? n : 0; };

function MenuBar({ counts }: { counts?: { expiry: number; low: number } }) {
    const [cardDue, setCardDue] = useState<number | null>(null);
    const [shopNew, setShopNew] = useState<number | null>(null);   // shop orders waiting in Online Orders
    const [booked, setBooked] = useState<number | null>(null);     // bookers' orders waiting to be finalized
    useEffect(() => {
        const load = () => {
            api.get('v1/sales/trade-booked-orders/').then(({ data }) => setBooked(num0(data.waiting))).catch(() => setBooked(null));
            api.get('v1/sales/trade-cards/dues/').then(({ data }) => setCardDue(num0(data.alert))).catch(() => setCardDue(null));
            api.get('v1/sales/trade-online-orders/', { params: { show: 'new' } }).then(({ data }) => setShopNew(num0(data.waiting))).catch(() => setShopNew(null));
        };
        load();
        window.addEventListener('focus', load);
        return () => window.removeEventListener('focus', load);
    }, []);
    const [open, setOpen] = useState<string | null>(null);
    const router = useRouter();
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(null); };
        document.addEventListener('mousedown', h);
        return () => document.removeEventListener('mousedown', h);
    }, []);
    const [about, setAbout] = useState(false);
    const perms = usePerms();
    const off = (it: MenuLink) => !!it.disabled || (!!it.href && !canOpen(perms, it.href));
    const offTitle = (it: MenuLink) => (it.disabled ? 'Not available yet' : off(it) ? 'No permission' : undefined);
    const [flyout, setFlyout] = useState<string | null>(null);   // open sub-menu (Opening entries ›)
    useEffect(() => { setFlyout(null); }, [open]);
    const go = (it: MenuLink) => {
        if (off(it) || it.sep) return;
        if (it.children) { setFlyout((f) => (f === it.label ? null : it.label!)); return; }
        setOpen(null);
        if (it.action === 'about') { setAbout(true); return; }
        if (it.action === 'logon' || it.action === 'logoff') { authService.logout(); router.push('/login'); return; }
        if (it.action === 'exit') {
            authService.logout();
            window.close();                       // closes when the console was opened as its own window
            setTimeout(() => router.push('/login'), 300);
            return;
        }
        if (!it.href) return;
        if (it.inPlace) router.push(it.href);
        else openPopup(it.href);
    };
    return (
        <div ref={ref} className="sticky top-0 z-30 flex flex-wrap items-center gap-1 border-b-[3px] border-[#FFD21F] bg-[#2B2F8F] px-3 py-1.5">
            {MENUS.map((m) => (
                <div key={m.title} className="relative">
                    <button
                        type="button"
                        onClick={() => setOpen(open === m.title ? null : m.title)}
                        className={`flex items-center gap-1.5 rounded-lg px-4 py-2 text-[16px] font-semibold transition-colors ${open === m.title ? 'bg-[#FFD21F] text-[#1F2370]' : 'text-white hover:bg-white/15'}`}
                    >
                        {m.title}
                        <ChevronDown size={15} className={`transition-transform ${open === m.title ? 'rotate-180' : ''}`} />
                    </button>
                    {open === m.title && (
                        <div className="absolute left-0 top-full mt-1 w-72 rounded-xl border border-slate-100 bg-white py-1 shadow-[0_16px_40px_-12px_rgba(0,0,0,0.3)] animate-in fade-in zoom-in-95 duration-150">
                            {m.items.map((it, i) => (it.sep ? (
                                <div key={`sep${i}`} className="mx-3 my-1 border-t border-slate-200" />
                            ) : (
                                <div key={it.label} className="relative" onMouseEnter={() => setFlyout(it.children ? it.label! : null)}>
                                    <button
                                        type="button"
                                        onClick={() => go(it)}
                                        disabled={off(it)}
                                        title={offTitle(it)}
                                        className={`flex w-full items-center px-4 py-1.5 text-left text-[14px] font-normal hover:bg-[#2B2F8F]/5 hover:text-[#2B2F8F] disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent disabled:hover:text-slate-300 ${flyout === it.label ? 'bg-[#2B2F8F]/10 text-[#2B2F8F]' : 'text-slate-700'}`}
                                    >
                                        <span className="flex-1 whitespace-pre">{it.label}</span>
                                        {it.sub && <ChevronRight size={14} className="shrink-0" />}
                                    </button>
                                    {it.children && flyout === it.label && (
                                        <div className="absolute left-full top-0 z-40 ml-1 w-64 rounded-xl border border-slate-100 bg-white py-1 shadow-[0_16px_40px_-12px_rgba(0,0,0,0.3)]">
                                            {it.children.map((c, k) => (c.sep ? (
                                                <div key={`csep${k}`} className="mx-3 my-1 border-t border-slate-200" />
                                            ) : (
                                                <button key={c.label} type="button" onClick={() => go(c)} disabled={off(c)}
                                                    title={offTitle(c)}
                                                    className="flex w-full items-center px-4 py-1.5 text-left text-[14px] font-normal text-slate-700 hover:bg-[#2B2F8F]/5 hover:text-[#2B2F8F] disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent disabled:hover:text-slate-300">
                                                    <span className="flex-1 whitespace-pre">{c.label}</span>
                                                </button>
                                            )))}
                                        </div>
                                    )}
                                </div>
                            )))}
                        </div>
                    )}
                </div>
            ))}
            <div className="ml-auto flex items-center gap-2">
                {/* The shop's new orders, waiting to be confirmed in Online Orders. */}
                {shopNew !== null && (
                    <button type="button" onClick={() => openPopup('/admin/trade/online-orders')} title="Orders from the shop — confirm them into sale invoices"
                        className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[14px] font-semibold text-white ${shopNew ? 'animate-pulse border-emerald-300 bg-emerald-600 hover:bg-emerald-500' : 'border-white/30 bg-white/10 hover:bg-white/20'}`}>
                        <ShoppingBag size={15} /> Online Orders
                        <span className={`min-w-[26px] rounded-full px-1.5 text-center text-[12px] font-bold ${shopNew ? 'bg-white text-emerald-700' : 'bg-white/25'}`}>{shopNew}</span>
                    </button>
                )}
                {/* Orders the bookers booked at the shops, waiting to be finalized into sale invoices. */}
                {booked !== null && (
                    <button type="button" onClick={() => openPopup('/admin/trade/bookers')} title="Orders booked by the order bookers — finalize them into sale invoices"
                        className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[14px] font-semibold text-white ${booked ? 'animate-pulse border-sky-300 bg-sky-600 hover:bg-sky-500' : 'border-white/30 bg-white/10 hover:bg-white/20'}`}>
                        <ClipboardList size={15} /> Booked Orders
                        <span className={`min-w-[26px] rounded-full px-1.5 text-center text-[12px] font-bold ${booked ? 'bg-white text-sky-700' : 'bg-white/25'}`}>{booked}</span>
                    </button>
                )}
                {/* Credit card due dates: red from 4 days before (as the Expiry List). */}
                {cardDue !== null && (
                    <button type="button" onClick={() => openPopup('/admin/trade/card-due')} title="Credit card due dates — due within 4 days or late"
                        className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[14px] font-semibold text-white ${cardDue ? 'animate-pulse border-red-300 bg-red-600 hover:bg-red-500' : 'border-white/30 bg-white/10 hover:bg-white/20'}`}>
                        <CreditCard size={15} /> Card Due
                        <span className={`min-w-[26px] rounded-full px-1.5 text-center text-[12px] font-bold ${cardDue ? 'bg-white text-red-700' : 'bg-white/25'}`}>{cardDue}</span>
                    </button>
                )}
                {[
                    { label: 'Expiry List', href: '/admin/trade/expiry-list', n: counts?.expiry, Icon: CalendarClock },
                    { label: 'Stock Minimum List', href: '/admin/trade/stock-minimum', n: counts?.low, Icon: Boxes },
                ].map(({ label, href, n, Icon }) => (
                    <button key={href} type="button" onClick={() => openPopup(href)}
                        className="flex items-center gap-2 rounded-lg border border-white/30 bg-white/10 px-3 py-1.5 text-[14px] font-semibold text-white hover:bg-white/20">
                        <Icon size={15} /> {label}
                        {n !== undefined && <span className={`min-w-[26px] rounded-full px-1.5 text-center text-[12px] font-bold ${n ? 'bg-[#FFD21F] text-[#1F2370]' : 'bg-white/25'}`}>{n}</span>}
                    </button>
                ))}
            </div>
            {about && <AboutBox onClose={() => setAbout(false)} />}
        </div>
    );
}

/* About Me — who the program is for and who to call. */
function AboutBox({ onClose }: { onClose: () => void }) {
    useEffect(() => {
        const h = (e: KeyboardEvent) => { if (e.key === 'Escape' || e.key === 'Enter') onClose(); };
        window.addEventListener('keydown', h);
        return () => window.removeEventListener('keydown', h);
    }, [onClose]);
    return (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/40 p-6" onMouseDown={onClose}>
            <div className="w-full max-w-sm overflow-hidden rounded-xl border border-slate-300 bg-white shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
                <div className="flex items-center gap-2 bg-[#2B2F8F] px-4 py-2 text-[13px] font-semibold text-white">
                    <span className="flex-1">About AL-QAVI TRADERS</span>
                    <button type="button" onClick={onClose} aria-label="Close" className="rounded p-0.5 hover:bg-white/15"><X size={15} /></button>
                </div>
                <div className="flex flex-col items-center gap-2 px-6 py-5 text-center">
                    <img src="/brand/aqt-monogram-card.png" alt="Al-Qavi Traders" className="h-16 w-auto" />
                    <div className="text-[18px] font-bold text-[#1F2370]">AL-QAVI TRADERS</div>
                    <div className="text-[13px] text-slate-600">Trade 1.0 — Distribution Management</div>
                    <div className="text-[13px] text-slate-600">Gilgit-Baltistan · Contact 03138692190</div>
                    <div className="text-[12px] text-slate-400">old.alqavitraders.com</div>
                </div>
                <div className="flex justify-end border-t border-slate-200 bg-slate-50 px-4 py-2.5">
                    <button type="button" autoFocus onClick={onClose} className="h-8 min-w-[88px] rounded-md border border-[#2B2F8F] bg-[#2B2F8F] px-4 text-[13px] font-semibold text-white hover:bg-[#1F2370]">OK</button>
                </div>
            </div>
        </div>
    );
}

/* ───────────────────────── Action button grid ───────────────────────── */
type Btn = { name: string; href: string; icon: any; disabled?: boolean; menu?: Btn[]; alert?: 'card_bills' };
type Theme = { tile: string; icon: string; ring: string };
type Group = { theme: Theme; buttons: Btn[]; tall?: string };   // tall: the column it takes, all 4 rows

/* Colours of the Al-Qavi visiting card: royal blue, green, yellow, sky blue and
   the logo's orange. Each legacy column keeps its own colour. */
const THEMES: Record<string, Theme> = {
    product: { tile: 'bg-[#eef0fb] hover:bg-[#e2e5f8] border-[#c9cdf0] text-[#1F2370]', icon: 'bg-[#2B2F8F] text-white', ring: 'hover:ring-[#9aa0e3]' },
    purchase: { tile: 'bg-[#fff8d6] hover:bg-[#fff1b3] border-[#f1dd7a] text-[#5c4700]', icon: 'bg-[#FFD21F] text-[#1F2370]', ring: 'hover:ring-[#f1d24f]' },
    sale: { tile: 'bg-[#e7f6ee] hover:bg-[#d6efe2] border-[#b2e0c6] text-[#0b5e38]', icon: 'bg-[#14935C] text-white', ring: 'hover:ring-[#7fcca1]' },
    account: { tile: 'bg-[#e8f3fc] hover:bg-[#d8eafa] border-[#b8d9f3] text-[#124f80]', icon: 'bg-[#2F8FD8] text-white', ring: 'hover:ring-[#8cc0ea]' },
    backup: { tile: 'bg-[#fdeee7] hover:bg-[#fbe1d5] border-[#f2c6b2] text-[#8a3a1b]', icon: 'bg-[#E9825A] text-white', ring: 'hover:ring-[#eda98a]' },
    donation: { tile: 'bg-[#e9f7f3] hover:bg-[#d8f0e9] border-[#a9dcca] text-[#0d5a45]', icon: 'bg-[#0f8a69] text-white', ring: 'hover:ring-[#7fcab3]' },
    card: { tile: 'bg-[#f4eefc] hover:bg-[#eadffa] border-[#d8c6f1] text-[#4b2382]', icon: 'bg-[#7B3FC4] text-white', ring: 'hover:ring-[#b99be6]' },
    report: { tile: 'bg-white hover:bg-[#f3f4fc] border-[#c9cdf0] text-[#1F2370]', icon: 'bg-gradient-to-br from-[#2B2F8F] to-[#2F8FD8] text-white', ring: 'hover:ring-[#9aa0e3]' },
};

const COLUMNS: Group[] = [
    { theme: THEMES.product, buttons: [
        { name: 'Product Detail', href: '/admin/trade/product-detail', icon: Package },
        { name: 'Stock', href: '/admin/trade/purchase', icon: Boxes },
        { name: 'Update Rates / Expiry', href: '/admin/trade/update-rates', icon: CalendarClock },
    ] },
    { theme: THEMES.purchase, buttons: [
        { name: 'Purchase', href: '/admin/trade/purchase', icon: ShoppingCart },
        { name: 'Purchase Order', href: '/admin/trade/purchase-order', icon: ClipboardList },
        { name: 'Purchase Return', href: '/admin/trade/purchase-return', icon: RefreshCcw },
    ] },
    { theme: THEMES.sale, buttons: [
        { name: 'Sale', href: '/admin/trade/sale-invoice', icon: ScanLine },
        { name: 'Sale Records', href: '/admin/trade/sale-records', icon: TrendingUp },
        { name: 'Sale Return', href: '/admin/trade/sale-return', icon: RotateCcw },
    ] },
    { theme: THEMES.account, buttons: [
        { name: 'Chart of Account', href: '/admin/trade/chart-of-account', icon: BookOpen },
        { name: 'Vouchers', href: '/admin/trade/receipt-voucher', icon: Receipt, menu: [
            { name: 'Receipt Voucher', href: '/admin/trade/receipt-voucher', icon: ArrowDownLeft },
            { name: 'Payment Voucher', href: '/admin/trade/payment-voucher', icon: Wallet },
            { name: 'Expense Voucher', href: '/admin/trade/expense-voucher', icon: ArrowUpRight },
            { name: 'Credit Card Voucher', href: '/admin/trade/card-voucher', icon: CreditCard },
        ] },
    ], tall: 'lg:col-start-4' },
    { theme: THEMES.card, tall: 'lg:col-start-5', buttons: [
        { name: 'Credit Card & Reports', href: '/admin/trade/credit-card', icon: CreditCard, alert: 'card_bills' },
        { name: 'Partnership & Reports', href: '/admin/trade/partnership', icon: Users },
        { name: 'Investors & Reports', href: '/admin/trade/investors', icon: PiggyBank },
    ] },
];

/* Bottom row, as in the legacy console: Backup DataBase spans the Product and
   Purchase columns, then Change Password (Sale column) and Expense Voucher. */
const BOTTOM_ROW: { b: Btn; theme: Theme; span?: boolean }[] = [
    { b: { name: 'Backup Database', href: '/admin/trade/backup', icon: Database }, theme: THEMES.backup },
    { b: { name: 'Donation', href: '/admin/trade/donation', icon: Heart }, theme: THEMES.donation },
    { b: { name: 'Change Password', href: '/admin/trade/change-password', icon: KeyRound }, theme: THEMES.sale },
];

const REPORTS: Btn[] = [
    { name: 'Stock Reports', href: '/admin/trade/reports?cat=401', icon: Boxes },
    { name: 'Sale & Sale Return Reports', href: '/admin/trade/reports?cat=404', icon: TrendingUp },
    { name: 'Party Ledger & Recovery Reports', href: '/admin/trade/reports?cat=406&report=ledger', icon: Users },
    { name: 'Purchase Order / Detail / Return Reports', href: '/admin/trade/reports?cat=403', icon: FileText },
    { name: 'Sale Statements Reports', href: '/admin/trade/reports?cat=405', icon: Receipt },
    { name: 'Trial Balance / Income Statement', href: '/admin/trade/reports?cat=406&report=trial_balance', icon: BarChart3 },
];

/* A tile that opens a list (Vouchers): each item opens its window. */
function MenuTile({ b, theme, delay = 0 }: { b: Btn; theme: Theme; delay?: number }) {
    const Icon = b.icon;
    const perms = usePerms();
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!open) return;
        const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
        const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
        document.addEventListener('mousedown', off); document.addEventListener('keydown', esc);
        return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc); };
    }, [open]);
    const items = b.menu || [];
    return (
        <div ref={ref} className="relative lg:h-full">
            <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} style={{ animationDelay: `${delay}ms` }}
                className={`aq-tile group flex w-full items-center gap-3 rounded-xl border ${theme.tile} ${theme.ring} px-3 py-2 text-left lg:h-full shadow-[0_1px_2px_rgba(15,23,42,0.05)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_10px_24px_-10px_rgba(15,23,42,0.25)] hover:ring-2`}>
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${theme.icon} shadow-sm transition-transform duration-300 group-hover:rotate-[-6deg] group-hover:scale-110`}>
                    <Icon size={18} strokeWidth={1.9} />
                </span>
                <span className="min-w-0 flex-1 text-[14px] font-bold leading-tight tracking-tight">{b.name}</span>
                <ChevronDown size={16} className={`shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
            </button>
            {open && (
                <div className="absolute left-2 right-2 top-[calc(100%-6px)] z-30 overflow-hidden rounded-lg border border-slate-200 bg-white py-1 shadow-xl lg:top-1/2 lg:-translate-y-1/2">
                    {items.map((it) => {
                        const ItIcon = it.icon;
                        const ok = canOpen(perms, it.href);
                        return (
                            <button key={it.href} type="button" disabled={!ok} title={ok ? undefined : 'No permission'}
                                onClick={() => { setOpen(false); openPopup(it.href); }}
                                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[14px] font-semibold text-slate-800 hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-40">
                                <ItIcon size={16} className="shrink-0 text-[#2B2F8F]" /> {it.name}
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
}

/* Company card bills not paid by their due date (or due within 5 days): a red count on the tile. */
function CardBillBadge() {
    const [n, setN] = useState<{ late: number; due: number } | null>(null);
    useEffect(() => {
        api.get('v1/sales/trade-cards/bills/').then(({ data }) => setN({ late: data.late, due: data.due })).catch(() => setN(null));
    }, []);
    if (!n || !(n.late + n.due)) return null;
    return (
        <span title={`${n.late} card bill(s) not paid past the due date, ${n.due} due within 5 days`}
            className={`shrink-0 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-black text-white ${n.late ? 'animate-pulse' : ''}`}>
            {n.late ? `${n.late} late` : `${n.due} due`}
        </span>
    );
}

function ActionTile({ b, theme, big, delay = 0 }: { b: Btn; theme: Theme; big?: boolean; delay?: number }) {
    const Icon = b.icon;
    const perms = usePerms();
    if (b.menu) return <MenuTile b={b} theme={theme} delay={delay} />;
    const denied = !b.disabled && !canOpen(perms, b.href);
    if (b.disabled || denied) {
        // Not built yet / no permission — shown greyed out and does nothing.
        return (
            <div aria-disabled="true" title={denied ? "No permission" : "Not available yet"} style={{ animationDelay: `${delay}ms` }}
                className={`aq-tile flex cursor-not-allowed select-none items-center gap-3 rounded-xl border border-slate-200 bg-slate-100 px-3 ${big ? 'py-2.5' : 'py-2'} lg:h-full text-slate-400 opacity-70`}>
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-200 text-slate-400">
                    <Icon size={18} strokeWidth={1.9} />
                </span>
                <span className="min-w-0 flex-1 text-[14px] font-bold leading-tight tracking-tight">{b.name}</span>
            </div>
        );
    }
    return (
        <Link
            href={b.href}
            // Open in a pop-up window (legacy desktop behaviour); a modifier/middle
            // click still opens a normal tab via the href.
            onClick={(e) => {
                if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
                e.preventDefault();
                openPopup(b.href);
            }}
            style={{ animationDelay: `${delay}ms` }}
            className={`aq-tile group flex items-center gap-3 rounded-xl border ${theme.tile} ${theme.ring} px-3 ${big ? 'py-2.5' : 'py-2'} lg:h-full shadow-[0_1px_2px_rgba(15,23,42,0.05)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_10px_24px_-10px_rgba(15,23,42,0.25)] hover:ring-2`}
        >
            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${theme.icon} shadow-sm transition-transform duration-300 group-hover:rotate-[-6deg] group-hover:scale-110`}>
                <Icon size={18} strokeWidth={1.9} />
            </span>
            <span className="min-w-0 flex-1 text-[14px] font-bold leading-tight tracking-tight">{b.name}</span>
            {b.alert === 'card_bills' && <CardBillBadge />}
        </Link>
    );
}

/* ───────────────────────── Expiry count helper ───────────────────────── */
function parseExpiry(v: any): Date | null {
    if (!v) return null;
    const s = String(v).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) { const d = new Date(s); return isNaN(d.getTime()) ? null : d; }
    const m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (m) { const d = new Date(+m[1], +m[2] - 1, +m[3]); return isNaN(d.getTime()) ? null : d; }
    const d = new Date(s);
    return isNaN(d.getTime()) ? null : d;
}

/* Dashboard motion: hero entrance, a slow sheen, drifting blobs, staggered tiles. */
const DASH_CSS = `
@import url('https://fonts.googleapis.com/css2?family=Noto+Naskh+Arabic:wght@700&display=swap');
@keyframes aq-pop { 0% { opacity: 0; transform: scale(.6) rotate(-8deg); } 70% { transform: scale(1.06) rotate(1deg); } 100% { opacity: 1; transform: none; } }
@keyframes aq-float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-4px); } }
@keyframes aq-in-l { from { opacity: 0; transform: translateX(-24px); } to { opacity: 1; transform: none; } }
@keyframes aq-in-r { from { opacity: 0; transform: translateX(24px); } to { opacity: 1; transform: none; } }
@keyframes aq-line { from { width: 0; } to { width: 100%; } }
@keyframes aq-sheen { 0%, 70% { transform: translateX(0); } 100% { transform: translateX(450%); } }
@keyframes aq-drift { 0%, 100% { transform: translate(0, 0); } 50% { transform: translate(-30px, 18px); } }
@keyframes aq-rise { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
.aq-mono { animation: aq-pop .8s cubic-bezier(.2,.9,.3,1.2) both, aq-float 5s ease-in-out 1s infinite; }
.aq-rise-l { animation: aq-in-l .7s .15s ease-out both; }
.aq-rise-r { animation: aq-in-r .7s .25s ease-out both; }
.aq-line { animation: aq-line 1s .6s ease-out both; }
.aq-sheen { animation: aq-sheen 7s 1.2s ease-in-out infinite; }
.aq-blob { animation: aq-drift 14s ease-in-out infinite; }
.aq-blob-2 { animation-duration: 18s; animation-direction: reverse; }
.aq-tile { animation: aq-rise .45s ease-out both; }
.aq-hero:hover .aq-mono { animation-play-state: paused; }
@media (prefers-reduced-motion: reduce) {
  .aq-mono, .aq-rise-l, .aq-rise-r, .aq-line, .aq-sheen, .aq-blob, .aq-tile { animation: none !important; }
  .aq-line { width: 100%; }
}
`;

/* ───────────────────────── Page ───────────────────────── */
/* ───────────────────────── Today's figures ─────────────────────────
   Today's sale / recovery / profit and the business position (408 reports), each tile
   opening its report. Shown only to logins allowed the Business Summary. */
type Figs = {
    allowed: boolean; today_sale: number; today_bills: number; today_profit: number; today_recovery: number;
    market_credit: number; payable: number; stock: number; cash: number; worth: number;
    credit_by_saleman: { name: string; amount: number }[];
};
const money = (v: number) => Math.round(v || 0).toLocaleString('en-US');
function TodayFigures() {
    const [f, setF] = useState<Figs | null>(null);
    useEffect(() => {
        const load = () => api.get('v1/sales/trade-reports/dashboard/').then(({ data }) => setF(data)).catch(() => setF(null));
        load();
        window.addEventListener('focus', load);
        return () => window.removeEventListener('focus', load);
    }, []);
    if (!f || !f.allowed) return null;
    const rep = (key: string) => () => openPopup(`/admin/trade/reports?cat=408&report=${key}`);
    const biz = (tab: string) => () => openPopup(`/admin/trade/business?tab=${tab}`);
    const credit = f.credit_by_saleman.map((c) => `${c.name}: ${money(c.amount)}`).join('\n');
    const tiles: { label: string; value: number; sub?: string; tone: string; open: () => void; tip?: string }[] = [
        { label: "Today's Sale", value: f.today_sale, sub: `${f.today_bills} bills`, tone: 'text-[#2B2F8F]', open: biz('sale') },
        { label: "Today's Recovery", value: f.today_recovery, tone: 'text-emerald-700', open: rep('daily_cash_flow') },
        { label: "Today's Profit", value: f.today_profit, tone: f.today_profit < 0 ? 'text-red-600' : 'text-blue-700', open: biz('sale') },
        { label: 'Market Credit', value: f.market_credit, sub: 'to receive', tone: 'text-amber-700', open: biz('credit'), tip: credit ? `Credit by saleman\n${credit}` : undefined },
        { label: 'Payable to Suppliers', value: f.payable, sub: 'to pay', tone: 'text-red-600', open: biz('suppliers') },
        { label: 'Godown Stock', value: f.stock, sub: 'at pur. rate', tone: 'text-slate-800', open: biz('stock') },
        { label: 'Cash in Hand', value: f.cash, tone: f.cash < 0 ? 'text-red-600' : 'text-emerald-700', open: rep('daily_cash_flow') },
        { label: 'Business Worth', value: f.worth, sub: 'after all dues', tone: 'text-[#2B2F8F]', open: biz('summary') },
    ];
    return (
        <div className="mb-3 grid shrink-0 grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
            {tiles.map((t) => (
                <button key={t.label} type="button" onClick={t.open} title={t.tip || `Open the report — ${t.label}`}
                    className="flex min-w-0 flex-col items-start rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-[#2B2F8F]/40 hover:shadow-md">
                    <span className="w-full truncate text-[11px] font-bold uppercase tracking-wide text-slate-500">{t.label}</span>
                    <span className={`w-full truncate text-[19px] font-black tabular-nums leading-tight ${t.tone}`}>{money(t.value)}</span>
                    {t.sub && <span className="w-full truncate text-[10.5px] font-semibold text-slate-400">{t.sub}</span>}
                </button>
            ))}
        </div>
    );
}

export default function AdminDashboard() {
    // Cheques received and due to be cashed (cash date reached): a red alert.
    const [chq, setChq] = useState<{ due: number; amount: number; names: string[] }>({ due: 0, amount: 0, names: [] });
    useEffect(() => {
        const load = () => api.get('v1/sales/vouchers/pending_cheques/').then(({ data }) => {
            const due = (data.rows || []).filter((r: any) => r.due);
            setChq({ due: due.length, amount: due.reduce((s: number, r: any) => s + (parseFloat(r.amount) || 0), 0), names: due.slice(0, 3).map((r: any) => r.account) });
        }).catch(() => { /* no alert */ });
        load();
        window.addEventListener('focus', load);
        return () => window.removeEventListener('focus', load);
    }, []);

    const [counts, setCounts] = useState<{ expiry: number; low: number } | undefined>(undefined);
    useEffect(() => {
        let cancelled = false;
        // Expiry count: batches expiring within 6 months (the list window's default date).
        const until = new Date(); until.setMonth(until.getMonth() + 6); until.setHours(23, 59, 59, 999);
        productService.getDashboardLists().then((d) => {
            if (cancelled) return;
            const exp = (d.expiry || []).filter((it: any) => { const e = parseExpiry(it.exp); return e && e.getTime() <= until.getTime(); }).length;
            setCounts({ expiry: exp, low: (d.low_stock || []).length });
        }).catch(() => { /* no counts */ });
        return () => { cancelled = true; };
    }, []);

    return (
        // Desktop: scale the whole dashboard to the window in proportion to the
        // screen (same look on a laptop and a big monitor). Phones keep the
        // normal responsive layout.
        <FitStage width={1440} height={810} minViewport={1024}>
        <div className="flex min-h-full flex-col bg-white font-sans text-slate-800 lg:h-full lg:min-h-0 lg:overflow-hidden">
            <style>{DASH_CSS}</style>
            <MenuBar counts={counts} />
            {chq.due > 0 && (
                <button type="button" onClick={() => openPopup('/admin/trade/receipt-voucher?cheques=1')}
                    className="flex shrink-0 items-center justify-center gap-3 border-y border-red-700 bg-red-600 px-4 py-1.5 text-[14px] font-bold text-white hover:bg-red-700">
                    <span className="animate-pulse">⚠</span>
                    {chq.due} cheque{chq.due > 1 ? 's' : ''} due for cashing — {chq.amount.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                    {chq.names.length > 0 && <span className="font-semibold text-red-100">({chq.names.join(', ')}{chq.due > chq.names.length ? ' …' : ''})</span>}
                    <span className="underline">Show</span>
                </button>
            )}

            <div className="grid flex-1 grid-cols-1 gap-4 p-3 md:p-4 lg:min-h-0 lg:gap-6 lg:overflow-hidden lg:p-5">
                        {/* ─── Left: brand + action grid ─── */}
                        <div className="flex flex-col lg:min-h-0 lg:overflow-hidden">
                            {/* Brand hero in the visiting card's style */}
                            <div style={{ containerType: 'inline-size' }} className="aq-hero relative mb-3 flex shrink-0 flex-col items-stretch overflow-hidden rounded-[22px] bg-gradient-to-br from-[#2B2F8F] via-[#262a85] to-[#1A1D63] shadow-[0_18px_40px_-20px_rgba(31,35,112,0.9)] sm:flex-row lg:h-[138px]">
                                {/* drifting colour blobs + sheen */}
                                <span aria-hidden className="aq-blob pointer-events-none absolute -right-10 -top-16 h-48 w-48 rounded-full bg-[#2F8FD8]/35 blur-3xl" />
                                <span aria-hidden className="aq-blob aq-blob-2 pointer-events-none absolute bottom-[-70px] left-[42%] h-44 w-44 rounded-full bg-[#14935C]/35 blur-3xl" />
                                <span aria-hidden className="aq-sheen pointer-events-none absolute inset-y-0 -left-1/3 w-1/3 bg-gradient-to-r from-transparent via-white/15 to-transparent" />
                                {/* card's green strip */}
                                <span aria-hidden className="absolute inset-x-0 bottom-0 h-[6px] bg-gradient-to-r from-[#14935C] via-[#1fb070] to-[#14935C]" />

                                <div className="relative z-10 flex shrink-0 items-center justify-center bg-white px-6 py-3 shadow-[5px_0_0_0_#FFD21F] sm:w-[clamp(170px,23cqw,250px)] sm:rounded-r-[90px] sm:py-0 sm:pr-[3cqw]">
                                    <img src="/brand/aqt-monogram-card.png" alt="Al-Qavi Traders" className="aq-mono h-[64px] w-auto sm:h-[clamp(58px,8.6cqw,92px)]" />
                                </div>

                                <div className="relative z-10 flex min-w-0 flex-1 flex-col items-center justify-center gap-3 px-5 py-4 text-center sm:flex-row sm:justify-between sm:gap-[2.5cqw] sm:px-[3cqw] sm:py-0 sm:text-left">
                                    <div className="aq-rise-l min-w-0">
                                        <h1 className="text-[30px] font-black leading-[0.95] tracking-tight text-white drop-shadow-[0_3px_0_rgba(0,0,0,0.25)] sm:whitespace-nowrap sm:text-[clamp(22px,4.1cqw,46px)]">
                                            AL-QAVI <span className="text-[#FFD21F]">TRADER&apos;S</span>
                                        </h1>
                                        <span aria-hidden className="aq-line mt-2 block h-[4px] rounded-full bg-gradient-to-r from-[#FFD21F] via-[#ffe680] to-transparent" />
                                        <p className="mt-2 whitespace-nowrap text-[11px] font-semibold uppercase tracking-[0.28em] text-[#c9cdf0] sm:text-[clamp(8px,1.05cqw,12px)]">Trade 2.1 · Management Console</p>
                                    </div>
                                    <div className="aq-rise-r shrink-0 text-center sm:text-right" dir="rtl" style={{ fontFamily: "'Noto Naskh Arabic', serif" }}>
                                        <div className="text-[34px] font-bold leading-[1.1] text-white drop-shadow-[0_3px_0_rgba(0,0,0,0.25)] sm:text-[clamp(24px,4.1cqw,46px)]">القوی ٹریڈرز</div>
                                        <div className="mt-1 inline-block rounded-full bg-[#FFD21F] px-4 py-0.5 whitespace-nowrap text-[14px] font-bold leading-snug text-[#1F2370] sm:text-[clamp(11px,1.45cqw,16px)]">کاسمیٹکس ڈیلر گلگت بلتستان</div>
                                    </div>
                                </div>
                            </div>

                            <TodayFigures />

                            {/* Colour-coded button columns (matches the legacy layout) */}
                            <div className="grid shrink-0 grid-cols-2 gap-3 md:grid-cols-5 lg:min-h-0 lg:flex-[4] lg:grid-rows-4 lg:gap-3">
                                {COLUMNS.map((g, gi) => (
                                    <div key={gi} className={`flex flex-col gap-3 lg:grid lg:gap-3 ${g.buttons.length === 2 ? 'lg:grid-rows-2' : 'lg:grid-rows-3'} ${g.tall ? `${g.tall} lg:row-span-4 lg:row-start-1` : 'lg:row-span-3'}`}>
                                        {g.buttons.map((b) => (
                                            <ActionTile key={b.name + b.href} b={b} theme={g.theme} delay={gi * 60 + g.buttons.indexOf(b) * 90} />
                                        ))}
                                    </div>
                                ))}
                                {BOTTOM_ROW.map(({ b, theme, span }, bi) => (
                                    <div key={b.name} className={span ? 'col-span-2' : ''}>
                                        <ActionTile b={b} theme={theme} delay={300 + bi * 60} />
                                    </div>
                                ))}
                            </div>

                            {/* Reports row */}
                            <h2 className="mb-1.5 mt-3 flex shrink-0 items-center gap-2 text-[13px] font-bold uppercase tracking-[0.15em] text-[#2B2F8F]">
                                <BarChart3 size={15} /> Reports
                            </h2>
                            <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:min-h-0 lg:flex-[2] lg:grid-cols-3 lg:grid-rows-2 lg:gap-3">
                                {REPORTS.map((b, ri) => (
                                    <ActionTile key={b.name} b={b} theme={THEMES.report} big delay={420 + ri * 50} />
                                ))}
                            </div>
                        </div>

                    </div>
        </div>
        </FitStage>
    );
}
