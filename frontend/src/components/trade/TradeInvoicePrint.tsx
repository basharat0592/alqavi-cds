"use client";

/*
 * Trade 1.0 — printed Sale Invoice.
 *
 *   Paper (A4 / A5 / Letter / Legal / Custom W x H): the customer's legacy
 *   invoice layout, drawn at A4 width and scaled to the chosen paper.
 *   80 / 58  Thermal slip for a small receipt printer — the same content
 *   stacked in one narrow column.
 *   Half A4  that one-column layout, 95 mm wide, in the left half of an upright
 *   A4 sheet (the right half stays blank, to tear off); a long bill carries on
 *   to more sheets, always broken between lines.
 *
 * `@page` is document-wide, so only the chosen layout is rendered.
 *
 * Without prices (?prices=0, or the toolbar choice): products, cartons,
 * quantity and bonus only — no rates, amounts, discounts or balances.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Printer, X } from 'lucide-react';
import api from '@/lib/axios';
import { pn } from '@/lib/productName';
import { toJpeg } from 'html-to-image';
import { jsPDF } from 'jspdf';
import { guardWindowClose, closeTradeWindow } from '@/components/trade/TradeSaleInvoice';
import { printImages, PRINT_MARGIN_MM } from '@/lib/printWindow';

export type InvoiceSize = 'a4' | 'a5' | 'a5s' | 'a4half' | 'letter' | 'legal' | 'custom' | '80' | '58';
export const INVOICE_SIZES: { v: InvoiceSize; label: string }[] = [
    { v: 'a4', label: 'A4' },
    { v: 'a5', label: 'Half A4 upright (148×210)' },
    { v: 'a5s', label: 'Half A4 sideways (210×148)' },
    { v: 'a4half', label: 'A4 sheet, invoice on left half' },
    { v: 'letter', label: 'Letter' },
    { v: 'legal', label: 'Legal' },
    { v: 'custom', label: 'Custom size' },
    { v: '80', label: 'Slip 80 mm' },
    { v: '58', label: 'Slip 58 mm' },
];
const SIZE_KEY = 'trade.invoice.size.v2';   // v2: every print starts on half A4 upright
const CUSTOM_KEY = 'trade.invoice.custom';
const isSize = (v: any): v is InvoiceSize => INVOICE_SIZES.some((o) => o.v === v);
/* Every print is A5 portrait (148 × 210 mm) — the other sizes are no longer offered. */
export const savedInvoiceSize = (): InvoiceSize => 'a5';

/* Paper sizes, portrait, in mm. The layout is designed at A4 width. */
const PAPER: Record<string, { w: number; h: number; m: number }> = {
    a4: { w: 210, h: 297, m: 5 }, a5: { w: 148, h: 210, m: 1 },
    letter: { w: 216, h: 279, m: 5 }, legal: { w: 216, h: 356, m: 5 },
};
const DESIGN_W = 200; // A4 width less 5 mm margins
const A5_DESIGN_W = 190; // half A4: drawn narrower, so it prints larger on the small sheet

/* Business details (the customer's legacy invoice, letterhead and visiting card). */
const NAME_UR = 'القوی ٹریڈرز';
const SHOP_GILGIT_UR = 'قاسمی مارکیٹ CMH روڈ خومر گلگت';
const SHOP_SKARDU_UR = 'ابراہیم مارکیٹ کلفٹن پل سکردو';
const SLOGAN_UR = 'مشہور اور با اعتماد ملکی و غیر ملکی کاسمیٹکس کا مرکز';
/* Payment is due within this many days of the invoice date. */
const DUE_DAYS = 15;

type Line = {
    pid: string; name: string; expiry_date: string | null; unit: string; packing: number; carton: number;
    qty: number; bonus: number; tp: number; retail: number; gross: number; special: number; shelf: number; net: number;
    special_pct: number; shelf_pct: number;
};
function WaIcon() {
    return (
        <svg viewBox="0 0 24 24" aria-label="WhatsApp" style={{ width: '3.6mm', height: '3.6mm', flexShrink: 0, display: 'block' }}>
            <path fill="#25D366" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2z" />
            <path fill="#fff" d="M17.3 14.6c-.3-.1-1.7-.8-1.9-.9-.3-.1-.5-.1-.7.1l-.9 1.1c-.2.2-.3.2-.6.1a7.6 7.6 0 0 1-3.8-3.3c-.3-.5.3-.5.8-1.6.1-.2 0-.4 0-.5l-.9-2c-.2-.5-.4-.5-.6-.5h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2c0 1.3.9 2.5 1 2.7.1.2 1.8 2.8 4.4 3.9 1.6.7 2.3.8 3.1.6.5-.1 1.7-.7 1.9-1.4.2-.7.2-1.2.2-1.4-.1-.1-.3-.2-.6-.3z" />
        </svg>
    );
}
/* Easypaisa mark: its green rounded square with a white "e". */
function EpIcon() {
    return (
        <svg viewBox="0 0 24 24" aria-label="Easypaisa" style={{ width: '3.6mm', height: '3.6mm', flexShrink: 0, display: 'block' }}>
            <rect x="1" y="1" width="22" height="22" rx="6" fill="#00A651" />
            <path fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" d="M7.2 12.4h9.4a4.8 4.8 0 1 0-1.6 3.9" />
        </svg>
    );
}

type Profile = { proprietor: string; phones: string; easypaisa: string; contact_no: string; whatsapp: string; acct_no?: string;
    bank_name?: string; bank_title?: string; easypaisa_name?: string; distribution_detail?: string };
const DEFAULT_PROFILE: Profile = { proprietor: 'Syed Sakhawat & Associates', phones: '03351240190, 03138692190', easypaisa: '', contact_no: '', whatsapp: '', acct_no: '' };

type Invoice = {
    id: string; invoice_no: string; date: string; time: string; staff: string; staff_cell?: string;
    // One invoice per company: the company, free Seller / Buyer names, and the bill's other invoices.
    company?: string; seller?: string; buyer?: string; bill_ref?: string;
    parts?: { id: string; invoice_no: string; company: string }[];
    region?: { code: string; name: string };
    customer: { acc_id: string; name: string; contact?: string; address: string; area: string; phone: string };
    profile?: Profile;
    lines: Line[];
    totals: { pieces: number; bonus: number; gross: number; special: number; shelf: number; bill_disc: number;
        net: number; prev_balance: number; total: number; paid: number; balance: number };
};

const n = (v: any) => { const x = parseFloat(v); return isFinite(x) ? x : 0; };
const money = (v: any) => n(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtyFmt = (v: any) => n(v).toLocaleString('en-US', { maximumFractionDigits: 2 });
const pct = (v: any) => (n(v) ? `${qtyFmt(v)}%` : '');
const dmy = (iso: string | Date | null) => {
    if (!iso) return '';
    if (iso instanceof Date) return `${String(iso.getDate()).padStart(2, '0')}-${String(iso.getMonth() + 1).padStart(2, '0')}-${iso.getFullYear()}`;
    return String(iso).slice(0, 10).split('-').reverse().join('-');
};
const isCarton = (l: Line) => l.unit === 'CARTON' && l.carton > 0;
/* "2 Ctn" for whole cartons, "2 Ctn + 6" for a part carton. */
const cartonCount = (l: Line) => {
    const c = Math.floor(l.qty / l.carton);
    return l.qty % l.carton ? `${c} Ctn + ${l.qty % l.carton}` : `${c} Ctn`;
};

/* 15-day payment window, counted from the invoice date to today. */
function dueInfo(inv: Invoice) {
    const start = new Date(`${String(inv.date).slice(0, 10)}T00:00:00`);
    const due = new Date(start); due.setDate(due.getDate() + DUE_DAYS);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const left = Math.round((due.getTime() - today.getTime()) / 86400000);
    const owing = n(inv.totals.net) - n(inv.totals.paid) > 0.004;
    let text: string;
    if (!owing) text = 'Paid in full — no amount due on this invoice.';
    else if (left > 0) text = `Payment due within ${DUE_DAYS} days — by ${dmy(due)} · ${left} day${left === 1 ? '' : 's'} left`;
    else if (left === 0) text = `Payment due TODAY (${dmy(due)})`;
    else text = `OVERDUE by ${-left} day${left === -1 ? '' : 's'} — payment was due on ${dmy(due)}`;
    return { text, owing, overdue: owing && left < 0, dueDate: due };
}

const FONTS = `@import url('https://fonts.googleapis.com/css2?family=Noto+Naskh+Arabic:wght@700&family=Noto+Nastaliq+Urdu:wght@400;700&family=Inter:wght@400;500;600;700;800&display=swap');`;

/* `token`: the public shared link (no login) — read only, no admin buttons. */
/* Every sheet is captured as an image at ~300 dpi, so nothing can shift or be
   cut off (printing the web page directly let some printers / settings push
   the content down and drop the footer). Print fits the pictures to the
   printer's paper (printImages); Save PDF places them on pages of the chosen
   size; a slip prints as a PDF of its own roll length. */
const PX_PER_MM = 96 / 25.4;
/* Turn a page picture a quarter turn clockwise (its top ends up on the right). */
async function rotateCw(jpeg: string): Promise<string> {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = jpeg; });
    const c = document.createElement('canvas');
    c.width = img.height; c.height = img.width;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.translate(c.width, 0); ctx.rotate(Math.PI / 2); ctx.drawImage(img, 0, 0);
    return c.toDataURL('image/jpeg', 0.95);
}
/* `sideways`: the half sheet lies across the printer (210 x 148 mm), so each
   upright A5 invoice is turned a quarter turn onto a landscape page — the
   header runs down the right-hand edge. */
async function buildPdf(paperMm: { w: number; h: number } | null, sideways = false) {
    const sheets = Array.from(document.querySelectorAll<HTMLElement>('.inv-page'));
    if (!sheets.length) throw new Error('Nothing to print yet.');
    await (document as any).fonts?.ready;
    let pdf: jsPDF | null = null;
    for (const el of sheets) {
        const wMm = paperMm ? paperMm.w : el.offsetWidth / PX_PER_MM;
        const hMm = paperMm ? paperMm.h : el.offsetHeight / PX_PER_MM;
        let img = await toJpeg(el, {
            quality: 0.95, pixelRatio: 3, backgroundColor: '#ffffff', cacheBust: false,
            style: { margin: '0', boxShadow: 'none' },
        });
        let [pw, ph] = [wMm, hMm];
        if (sideways) { img = await rotateCw(img); [pw, ph] = [hMm, wMm]; }
        const orientation = pw > ph ? 'landscape' : 'portrait';
        if (!pdf) pdf = new jsPDF({ unit: 'mm', format: [pw, ph], orientation, compress: true });
        else pdf.addPage([pw, ph], orientation);
        if (paperMm) {   // A5: the sheet fitted inside the print margin, as it prints
            const m = PRINT_MARGIN_MM, k = Math.min((pw - 2 * m) / pw, (ph - 2 * m) / ph);
            pdf.addImage(img, 'JPEG', (pw - pw * k) / 2, m, pw * k, ph * k, undefined, 'FAST');
        } else pdf.addImage(img, 'JPEG', 0, 0, pw, ph, undefined, 'FAST');
    }
    return pdf!;
}
/* Half A4: the one-column invoice (95 mm) cut into pages between its lines and
   drawn on the left half of upright A4 sheets — page pictures for Print / PDF. */
const HALF = { w: 95, contentH: 285, margin: 6 };   // mm
async function halfA4Pages(): Promise<string[]> {
    const box = document.querySelector<HTMLElement>('.inv-half');
    const slip = box?.firstElementChild as HTMLElement | null;
    if (!box || !slip) throw new Error('Nothing to print yet.');
    await (document as any).fonts?.ready;
    const shot = await toJpeg(slip, { quality: 0.95, pixelRatio: 3, backgroundColor: '#ffffff', cacheBust: false, style: { margin: '0', boxShadow: 'none' } });
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = shot; });
    const k = img.height / slip.offsetHeight;                 // picture px per screen px
    const pageH = HALF.contentH * PX_PER_MM;                  // one sheet's height, screen px
    // Where a sheet may break: between the invoice's lines (never through one).
    const ends = Array.from(slip.children).map((c) => (c as HTMLElement).offsetTop + (c as HTMLElement).offsetHeight);
    // the content's end (the strip's bottom padding does not make a page of its own)
    const total = Math.min(slip.offsetHeight, Math.max(...ends) + 4);
    const cuts: [number, number][] = [];
    for (let start = 0; start < total - 6;) {
        const fit = ends.filter((e) => e > start + 1 && e - start <= pageH);
        const end = fit.length ? Math.max(...fit) : Math.min(total, start + pageH);
        cuts.push([start, end]);
        start = end;
    }
    const mm = img.width / HALF.w;                            // picture px per mm
    return cuts.map(([a, b], i) => {
        const c = document.createElement('canvas');
        c.width = Math.round(210 * mm); c.height = Math.round(297 * mm);
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        const sy = Math.round(a * k), sh = Math.round((b - a) * k);
        ctx.drawImage(img, 0, sy, img.width, sh, HALF.margin * mm, HALF.margin * mm, img.width, sh);
        if (cuts.length > 1) {   // page number under the strip
            ctx.fillStyle = '#333';
            ctx.font = `${Math.round(2.6 * mm)}px Inter, sans-serif`;
            ctx.textAlign = 'right';
            ctx.fillText(`P. No ${i + 1} of ${cuts.length}`, (HALF.margin + HALF.w) * mm, (HALF.margin + HALF.contentH + 3.5) * mm);
        }
        return c.toDataURL('image/jpeg', 0.95);
    });
}
async function halfA4Pdf() {
    const pages = await halfA4Pages();
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
    pages.forEach((src, i) => { if (i) pdf.addPage('a4', 'portrait'); pdf.addImage(src, 'JPEG', 0, 0, 210, 297, undefined, 'FAST'); });
    return pdf;
}

async function captureSheets() {
    const sheets = Array.from(document.querySelectorAll<HTMLElement>('.inv-page'));
    if (!sheets.length) throw new Error('Nothing to print yet.');
    await (document as any).fonts?.ready;
    const out: string[] = [];
    for (const el of sheets) {
        out.push(await toJpeg(el, { quality: 0.95, pixelRatio: 3, backgroundColor: '#ffffff', cacheBust: false, style: { margin: '0', boxShadow: 'none' } }));
    }
    return out;
}
function printPdfBlob(blob: Blob) {
    const url = URL.createObjectURL(blob);
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0';
    frame.src = url;
    frame.onload = () => {
        setTimeout(() => {
            try { frame.contentWindow?.focus(); frame.contentWindow?.print(); }
            catch { window.open(url, '_blank'); }
        }, 300);
    };
    document.body.appendChild(frame);
    setTimeout(() => { frame.remove(); URL.revokeObjectURL(url); }, 10 * 60 * 1000);
}

export default function TradeInvoicePrint({ id, token }: { id?: string; token?: string }) {
    const [inv, setInv] = useState<Invoice | null>(null);
    const [err, setErr] = useState('');
    const [size, setSize] = useState<InvoiceSize>('a5');
    const [custom, setCustom] = useState({ w: 210, h: 297 });
    const [autoPrint, setAutoPrint] = useState(false);
    const [prices, setPrices] = useState(() => typeof window === 'undefined' || new URLSearchParams(window.location.search).get('prices') !== '0');
    // A roll has no fixed page length: the slip's page is exactly as long as
    // its content (measured after layout), so the printer feeds no blank paper.
    const [slipH, setSlipH] = useState(0);
    // Proprietor block (Easypaisa, contact …) — edited here, kept on the server.
    const [editPf, setEditPf] = useState<Profile | null>(null);
    const [savingPf, setSavingPf] = useState(false);
    // Sharing: WhatsApp from the business number (when connected), else manual.
    const [sharing, setSharing] = useState(false);
    const [shareMsg, setShareMsg] = useState('');
    const shareInfo = async () => (await api.get(`v1/sales/orders/${id}/share_link/`, { params: { base: window.location.origin } })).data;
    const sendWhatsApp = async () => {
        if (!id || sharing) return;
        setSharing(true); setShareMsg('');
        try {
            const { data } = await api.post(`v1/sales/orders/${id}/send_whatsapp_invoice/`, { base: window.location.origin });
            setShareMsg(data.message);
        } catch (e: any) {
            const d = e?.response?.data || {};
            // Not connected / no number: open WhatsApp with the message ready to send.
            if (d.text) {
                window.open(`https://wa.me/${d.phone || ''}?text=${encodeURIComponent(d.text)}`, '_blank');
                setShareMsg(d.phone ? `${d.message} Opened WhatsApp to send it yourself.` : `${d.message} Opened WhatsApp — choose the contact.`);
            } else setShareMsg(d.detail || 'Could not share the invoice.');
        } finally { setSharing(false); }
    };
    const shareManual = async () => {
        if (!id) return;
        try {
            const d = await shareInfo();
            if ((navigator as any).share) { await (navigator as any).share({ title: `Invoice ${inv?.invoice_no}`, text: d.text, url: d.url }); return; }
            await navigator.clipboard.writeText(d.url);
            setShareMsg('Invoice link copied — paste it in any chat.');
        } catch { /* cancelled */ }
    };
    const savePf = async () => {
        if (!editPf || savingPf) return;
        setSavingPf(true);
        try {
            const { data } = await api.patch('v1/sales/orders/invoice_profile/', editPf);
            setInv((v) => (v ? { ...v, profile: data } : v));
            setEditPf(null);
        } catch (e: any) { alert(e?.response?.data?.error || 'Could not save the details.'); }
        finally { setSavingPf(false); }
    };

    useEffect(() => {
        const q = new URLSearchParams(window.location.search);
        const s = q.get('size');
        void s; void isSize; void SIZE_KEY;
        setSize('a5');   // A5 portrait, always
        try {
            const c = JSON.parse(localStorage.getItem(CUSTOM_KEY) || 'null');
            if (c && n(c.w) >= 50 && n(c.h) >= 50) setCustom({ w: n(c.w), h: n(c.h) });
        } catch { /* default */ }
        setAutoPrint(q.has('print'));
        api.get(token ? `v1/sales/public-invoice/${token}/` : `v1/sales/orders/${id}/trade_invoice/`)
            .then(({ data }) => setInv(data))
            .catch((e) => setErr(e?.response?.data?.detail || 'Could not load the invoice.'));
    }, [id, token]);

    useEffect(() => { if (inv) document.title = `Invoice ${inv.invoice_no}`; }, [inv]);
    useEffect(() => guardWindowClose(), []);

    const isSlip = size === '80' || size === '58';
    const isHalf = size === 'a4half';
    const [busy, setBusy] = useState(false);
    const makePdf = () => (isHalf ? halfA4Pdf() : buildPdf(isSlip ? null : { w: paper.w, h: paper.h }, size === 'a5s'));
    // Half A4 on screen: the very sheets that print — A4 pages with the invoice in the left half.
    const [halfPages, setHalfPages] = useState<string[] | null>(null);
    useEffect(() => {
        if (!isHalf || !inv) { setHalfPages(null); return; }
        let live = true;
        setHalfPages(null);
        const imgs = Array.from(document.images).map((im) => (im.complete ? Promise.resolve() : new Promise((r) => { im.onload = im.onerror = () => r(null); })));
        Promise.all([(document as any).fonts?.ready, ...imgs])
            .then(() => new Promise((r) => setTimeout(r, 250)))
            .then(() => halfA4Pages())
            .then((pages) => { if (live) setHalfPages(pages); })
            .catch(() => { if (live) setHalfPages([]); });
        return () => { live = false; };
    }, [isHalf, inv, prices]);
    const printNow = async () => {
        if (busy) return;
        setBusy(true);
        try {
            // Sheets print fitted to the printer's paper (and turned to suit it);
            // a slip keeps its own roll-length page.
            if (isSlip) printPdfBlob((await makePdf()).output('blob'));
            else if (isHalf) await printImages(await halfA4Pages(), 0.95, { w: 210, h: 297 });
            // The chosen paper is sent as that size (half A4 upright unless another is chosen).
            else await printImages(await captureSheets(), 0.95, size === 'a5s' ? { w: paper.h, h: paper.w } : { w: paper.w, h: paper.h }, size === 'a5s');
        }
        catch (e: any) { setErr(e?.message || 'Could not prepare the print.'); }
        finally { setBusy(false); }
    };
    const downloadPdf = async () => {
        if (busy || !inv) return;
        setBusy(true);
        try { (await makePdf()).save(`Invoice-${inv.invoice_no}${prices ? '' : '-no-prices'}.pdf`); }
        catch (e: any) { setErr(e?.message || 'Could not make the PDF.'); }
        finally { setBusy(false); }
    };
    // Print once the data and the Urdu fonts are in (else the first print shows fallbacks).
    useEffect(() => {
        if (!inv || !autoPrint || (isSlip && !slipH)) return;
        let done = false;
        const go = () => { if (!done) { done = true; setAutoPrint(false); printNow(); } };
        const imgs = Array.from(document.images).map((im) => (im.complete ? Promise.resolve() : new Promise((r) => { im.onload = im.onerror = () => r(null); })));
        Promise.all([(document as any).fonts?.ready, ...imgs]).then(() => setTimeout(go, 300));
        const t = setTimeout(go, 6000);
        return () => clearTimeout(t);
    }, [inv, autoPrint, isSlip, slipH]);

    const pick = (s: InvoiceSize) => {
        setSize(s);
        try { localStorage.setItem(SIZE_KEY, s); } catch { /* ignore */ }
    };
    const setCustomDim = (k: 'w' | 'h', v: string) => {
        const next = { ...custom, [k]: Math.max(0, Math.round(n(v))) };
        setCustom(next);
        try { localStorage.setItem(CUSTOM_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    };

    const paper = size === 'custom'
        ? { w: Math.max(80, custom.w || 210), h: Math.max(80, custom.h || 297), m: 5 }
        : PAPER[size === 'a5s' ? 'a5' : size] || PAPER.a4;
    const slipW = size === '58' ? 54 : 74; // printable width in mm
    const pageCss = isSlip
        ? `@page { size: ${size}mm ${Math.max(60, Math.ceil(slipH) + 6)}mm; margin: 3mm 0; }`
        : `@page { size: ${paper.w}mm ${paper.h}mm; margin: 0; }`;

    return (
        <div className="min-h-screen bg-slate-200 py-6 print:bg-white print:py-0">
            <style>{`${isSlip ? FONTS : ''}
                ${pageCss}
                .inv * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
                .inv { font-family: var(--font-inter), 'Inter', system-ui, sans-serif; color: #111; }
                .ur-name { font-family: 'Noto Naskh Arabic', serif; font-weight: 700; }
                .ur { font-family: 'Noto Nastaliq Urdu', serif; }
                .inv table { border-collapse: collapse; width: 100%; }
                .inv thead { display: table-header-group; }
                .inv tr { break-inside: avoid; }
                @media print {
                    .inv-page { margin: 0 !important; box-shadow: none !important; break-after: page; page-break-after: always; }
                    .inv-page:last-of-type { break-after: auto; page-break-after: auto; }
                    html, body { background: #fff !important; }
                    .no-print { display: none !important; }
                    .sheet { box-shadow: none !important; margin: 0 !important; }
                }
            `}</style>

            {/* Toolbar (screen only): every invoice prints on A5 portrait */}
            <div className="no-print mx-auto mb-4 flex w-fit flex-wrap items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 shadow-sm">
                <span className="text-[13px] font-bold text-slate-600">Paper</span>
                <span className="flex h-8 items-center rounded-md border border-[#3d3f95] bg-[#3d3f95] px-3 text-[13px] font-semibold text-white"
                    title="Every print is A5 portrait, 148 × 210 mm, with a 6 mm margin">A5 portrait (148 × 210 mm)</span>
                <span className="mx-1 h-6 w-px bg-slate-200" />
                {[true, false].map((v) => (
                    <button key={String(v)} type="button" onClick={() => setPrices(v)}
                        className={`h-8 rounded-md border px-3 text-[13px] font-semibold ${prices === v ? 'border-[#3d3f95] bg-[#3d3f95] text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>
                        {v ? 'With prices' : 'Without prices'}
                    </button>
                ))}
                <span className="mx-1 h-6 w-px bg-slate-200" />
                {!token && <>
                <button type="button" onClick={sendWhatsApp} disabled={!inv || sharing}
                    className="h-8 rounded-md bg-[#25D366] px-3 text-[13px] font-bold text-white hover:bg-[#1eb457] disabled:opacity-50">
                    {sharing ? 'Sending…' : 'WhatsApp'}
                </button>
                <button type="button" onClick={shareManual} disabled={!inv}
                    className="h-8 rounded-md border border-slate-300 bg-white px-3 text-[13px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                    Share
                </button>
                <button type="button" onClick={() => setEditPf({ ...DEFAULT_PROFILE, ...(inv?.profile || {}) })} disabled={!inv}
                    className="h-8 rounded-md border border-slate-300 bg-white px-3 text-[13px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                    Invoice details
                </button>
                </>}
                <button type="button" onClick={downloadPdf} disabled={!inv || busy}
                    className="h-8 rounded-md border border-slate-300 bg-white px-3 text-[13px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                    PDF
                </button>
                <button type="button" onClick={() => printNow()} disabled={!inv || busy}
                    className="flex h-8 items-center gap-1.5 rounded-md bg-emerald-600 px-3 text-[13px] font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
                    <Printer size={14} /> {busy ? 'Preparing…' : 'Print'}
                </button>
                <button type="button" onClick={() => { if (window.confirm('Do you want to Close the Form ?')) closeTradeWindow(); }} className="flex h-8 items-center gap-1 rounded-md border border-slate-300 px-3 text-[13px] font-semibold text-slate-700 hover:bg-slate-50">
                    <X size={14} /> Close
                </button>
            </div>

            {editPf && (
                <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
                    <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-2xl">
                        <h2 className="mb-3 text-[16px] font-bold text-slate-800">Invoice details (printed under Proprietor)</h2>
                        {([['proprietor', 'Proprietor'], ['bank_name', 'Bank (e.g. UBL)'], ['acct_no', 'Bank Account No'], ['bank_title', 'Account Title'], ['easypaisa', 'Easypaisa No'], ['easypaisa_name', 'Easypaisa Name'], ['contact_no', 'Contact (WhatsApp)']] as const).map(([k, label]) => (
                            <label key={k} className="mb-2.5 grid grid-cols-[110px_1fr] items-center gap-2 text-[13px] font-semibold text-slate-600">
                                {label}
                                <input value={editPf[k] || ''} onChange={(e) => setEditPf({ ...editPf, [k]: e.target.value })}
                                    className="h-9 rounded-md border border-slate-300 px-2.5 text-[14px] text-slate-900" />
                            </label>
                        ))}
                        <div className="mt-4 flex justify-end gap-2">
                            <button type="button" onClick={() => setEditPf(null)} className="h-9 rounded-md border border-slate-300 px-4 text-[13px] font-semibold">Cancel</button>
                            <button type="button" onClick={savePf} disabled={savingPf || !editPf.proprietor.trim()}
                                className="h-9 rounded-md bg-emerald-600 px-4 text-[13px] font-bold text-white disabled:opacity-50">{savingPf ? 'Saving…' : 'Save'}</button>
                        </div>
                    </div>
                </div>
            )}
            {!token && inv && (inv.parts?.length || 0) > 1 && (
                <div className="no-print mx-auto mb-4 flex w-fit flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[13px] font-semibold text-amber-900">
                    This bill was saved as {inv.parts!.length} invoices, one per company:
                    {inv.parts!.map((pt) => (
                        <a key={pt.id} href={`/admin/trade/invoice/${pt.id}?size=${size}${prices ? '' : '&prices=0'}`}
                            className={`rounded-md border px-2.5 py-1 ${pt.id === inv.id ? 'border-amber-700 bg-amber-700 text-white' : 'border-amber-400 bg-white text-amber-900 hover:bg-amber-100'}`}>
                            {pt.invoice_no}{pt.company ? ` · ${pt.company}` : ''}
                        </a>
                    ))}
                </div>
            )}
            {shareMsg && <p className="no-print -mt-2 mb-3 text-center text-[13px] font-semibold text-slate-700">{shareMsg}</p>}
            {err && <p className="no-print text-center text-[14px] font-semibold text-red-600">{err}</p>}
            {!inv && !err && <p className="no-print text-center text-[14px] text-slate-500">Loading invoice…</p>}

            {inv && !isSlip && !isHalf && <Sheet inv={inv} paper={paper} prices={prices} />}
            {inv && isHalf && (<>
                {/* The strip itself, off screen: the sheets below are made from it. */}
                <div aria-hidden className="inv-half no-print" style={{ position: 'absolute', left: -10000, top: 0, width: `${HALF.w}mm` }}>
                    <Slip inv={inv} widthMm={HALF.w} onHeight={() => { /* page length is A4 */ }} prices={prices} fontPt={9} />
                </div>
                {!halfPages && <p className="no-print text-center text-[14px] text-slate-500">Preparing the half-A4 sheets…</p>}
                {halfPages?.map((src, i) => (
                    <div key={i} className="mx-auto mb-6 bg-white shadow-xl" style={{ width: '210mm', height: '297mm' }}>
                        <img src={src} alt={`Sheet ${i + 1}`} style={{ width: '210mm', height: '297mm', display: 'block' }} />
                    </div>
                ))}
            </>)}
            {inv && isSlip && <Slip inv={inv} widthMm={slipW} onHeight={setSlipH} prices={prices} />}
        </div>
    );
}

/* ───────────────────────── Page invoice (the customer's layout) ─────────────────────────
   Fixed header (monogram | Urdu name + Sale Invoice | proprietor, Easypaisa,
   contact) at the top of every page, fixed footer (shops banner, sole
   distributors, terms, signatures) at the bottom of every page; the body
   between them holds the customer details, the product list (about 20 lines
   a page, carrying on to the next page under the same header / footer), the
   summary and the payment-due alert. Header and footer are `position: fixed`
   in print (repeated on each page); thead / tfoot spacers keep the body clear
   of them. Drawn at A4 width and scaled (CSS zoom) to the chosen paper. */
const B = '0.3mm solid #222';
export const SOLE_DISTRIBUTORS = 'SOLE DISTRIBUTORS of Mother Care, BNB Cosmetics, Baba Cosmetics, Doctor Paste, Bio Amla, Kidi Diapers, '
    + 'Santex Ladies Pads, Aish, Face Fresh, Luvel, Amour Diapers, Grace, Pink and White, Perfume — and products of all companies are available at reasonable prices.';

function Sheet({ inv, paper, prices = true }: { inv: Invoice; paper: { w: number; h: number; m: number }; prices?: boolean }) {
    const t = inv.totals;
    const c = inv.customer;
    const pf = inv.profile || DEFAULT_PROFILE;
    const region = inv.region || { code: 'GLT', name: 'Gilgit' };
    const contentW = paper.w - paper.m * 2;
    // Half A4 (A5, fed upright): a compact layout drawn narrower and with larger
    // type, so on the small sheet it reads like the A4 invoice instead of a
    // shrunken copy of it.
    const compact = paper.w < 170;
    const designW = compact ? A5_DESIGN_W : DESIGN_W;
    const zoom = contentW / designW;
    // A5: everything is scaled down (type, padding, spacing) until the invoice fits on a
    // single page; only a very long bill (below 55 %) still runs onto a second page.
    const [shrink, setShrink] = useState(1);
    // false while the size is still being worked out — the overflow safety net below waits for it.
    const fitted = useRef(false);
    useEffect(() => { fitted.current = false; setShrink(1); }, [inv, prices]);
    const k = (compact ? 1.1 : 1) * shrink;
    const fs = (pt: number) => `${+(pt * k).toFixed(2)}pt`;
    const mm = (a4: number, a5: number) => `${+((compact ? a5 : a4) * (compact ? Math.max(0.75, shrink) : 1)).toFixed(2)}mm`;
    const pageH = paper.h - 1; // a hair under the paper so a sheet never spills onto the next
    // Rows are split into sheets by their measured heights (a hidden copy is laid
    // out first): every sheet gets the header at the top and the footer at the
    // bottom, the first sheet the customer details, the last one the totals.
    const mRef = useRef<HTMLDivElement>(null);
    const [pages, setPages] = useState<number[][]>([inv.lines.map((_, i) => i)]);
    const [layoutTick, setLayoutTick] = useState(0);
    useLayoutEffect(() => {
        const el = mRef.current;
        if (!el) return;
        const h = (sel: string) => (el.querySelector(sel) as HTMLElement | null)?.getBoundingClientRect().height || 0;
        const pxPerMm = 96 / 25.4;
        const avail = (pageH - paper.m * 2) * pxPerMm - h('[data-m=head]') - h('[data-m=foot]') - 14;
        const thead = h('[data-m=mtable] thead');
        const details = h('[data-m=details]');
        const tail = h('[data-m=total]') + h('[data-m=summary]');
        const rows = Array.from(el.querySelectorAll('[data-m=row]')).map((r) => r.getBoundingClientRect().height);
        const out: number[][] = [];
        let i = 0;
        for (let guard = 0; guard < 500; guard++) {
            const cap = avail - thead - (out.length === 0 ? details : 0);
            const rest = rows.slice(i).reduce((a, b) => a + b, 0);
            if (rest + tail <= cap) { out.push(rows.slice(i).map((_, k) => i + k)); break; }
            let used = 0, j = i;
            while (j < rows.length && used + rows[j] <= cap) { used += rows[j]; j++; }
            if (j === i && i < rows.length) j = i + 1;
            out.push(Array.from({ length: j - i }, (_, k) => i + k));
            i = j;
            if (i >= rows.length) { out.push([]); break; } // totals alone on a last sheet
        }
        if (compact && out.length > 1 && shrink > 0.56) {   // more than one sheet — even the totals alone
            fitted.current = false;
            setShrink((x) => +(x - 0.05).toFixed(2));   // too long for one A5 page: a bit smaller, measured again
            return;
        }
        fitted.current = true;
        setPages(out.length ? out : [[]]);
    }, [inv, zoom, pageH, paper.m, layoutTick, prices, shrink]);
    // Fonts and images arriving can change heights: measure again when they do.
    useEffect(() => {
        const el = mRef.current;
        if (!el) return;
        const bump = () => setLayoutTick((t) => t + 1);
        (document as any).fonts?.ready?.then(bump);
        el.querySelectorAll('img').forEach((im) => { if (!im.complete) im.addEventListener('load', bump, { once: true }); });
        const ro = new ResizeObserver(bump);
        ro.observe(el);
        return () => ro.disconnect();
    }, [inv]);
    // Safety net: a sheet whose rows overflow its body passes its last row on to
    // the next sheet, until every sheet fits. Nothing can run into the footer.
    const bodyRefs = useRef<(HTMLDivElement | null)[]>([]);
    useLayoutEffect(() => {
        if (!fitted.current) return;   // the pages are still being measured
        for (let pi = 0; pi < pages.length; pi++) {
            const b = bodyRefs.current[pi];
            if (!b || b.scrollHeight <= b.clientHeight + 1) continue;
            if (!pages[pi].length) continue;
            // A5: still overflowing — make everything a bit smaller (to keep ONE page) before
            // passing a row on to another sheet.
            if (compact && shrink > 0.56) { fitted.current = false; setShrink((x) => +(x - 0.05).toFixed(2)); return; }
            const next = pages.map((x) => [...x]);
            const moved = next[pi].pop()!;
            if (pi + 1 < next.length) next[pi + 1].unshift(moved); else next.push([moved]);
            setPages(next);
            return;
        }
    }, [pages]);
    const d = inv.date ? new Date(`${String(inv.date).slice(0, 10)}T00:00:00`) : null;
    const longDate = d ? `${d.getDate()} - ${d.toLocaleDateString('en-GB', { month: 'long' })} - ${d.getFullYear()}` : '';
    const day = d ? d.toLocaleDateString('en-GB', { weekday: 'long' }) : '';
    const printTime = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: true });
    const due = dueInfo(inv);
    const remaining = n(t.prev_balance) + n(t.gross) - n(t.special) - n(t.shelf) - n(t.bill_disc) - n(t.paid);
    const cartons = inv.lines.reduce((s, l) => s + (isCarton(l) ? Math.floor(l.qty / l.carton) : 0), 0);
    const field = (k: string, v: React.ReactNode, kw = '24mm', prominent = false) => (
        <div className="flex min-w-0 items-baseline" style={{ gap: '1.5mm' }}>
            <span style={{ width: kw, flexShrink: 0, color: '#333' }}>{k}</span>
            <span className="min-w-0 flex-1" style={prominent ? { fontWeight: 800, fontSize: compact ? fs(9.2) : fs(10.5), lineHeight: 1.15 } : { fontWeight: 400 }}>{v || '—'}</span>
        </div>
    );
    const th = (h: string, right = false, w?: string) => (
        <th style={{ border: B, padding: compact ? `${+(0.7 * shrink).toFixed(2)}mm 0.8mm` : '0.8mm 1.1mm', fontWeight: 700, textAlign: right ? 'right' : 'left', width: w, lineHeight: 1.1 }}>{h}</th>
    );
    const td = (v: React.ReactNode, right = false, bold = false) => (
        <td style={{
            border: B, padding: compact ? `${+(0.5 * shrink).toFixed(2)}mm 0.8mm` : '0.5mm 1.1mm', textAlign: right ? 'right' : 'left', fontWeight: bold ? 600 : 400, verticalAlign: 'top', fontVariantNumeric: 'tabular-nums', lineHeight: 1.25,
            // Half A4: one line a row (a very long name ends in "…"), so more rows fit.
            ...(compact ? { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } : {}),
        }}>{v}</td>
    );
    const sum = (k: string, v: any, strong = false) => (
        <td style={{ border: B, padding: '1.1mm 2mm' }}>
            <div className="flex items-baseline justify-between" style={{ gap: '2mm' }}>
                <span style={{ color: '#333' }}>{k}</span>
                <span style={{ fontWeight: strong ? 800 : 600, fontSize: strong ? '9.5pt' : undefined, fontVariantNumeric: 'tabular-nums' }}>{money(v)}</span>
            </div>
        </td>
    );
    const part = { width: `${designW}mm`, zoom, fontSize: fs(8), color: '#111' } as React.CSSProperties;

    const Head = (pno: number, total: number) => (
            <div style={part}>
                <div style={{ textAlign: 'right', fontSize: fs(7.5), fontWeight: 700, lineHeight: 1, height: '3mm' }}>P. No {pno} of {total}</div>
                <div className="grid items-start" style={{ gridTemplateColumns: `${mm(56, 46)} 1fr ${mm(58, 52)}`, gap: '3mm' }}>
                    <div>
                        <img src="/brand/aqt-monogram.png" alt="Al-Qavi Traders" loading="eager" style={{ width: mm(44, 36), aspectRatio: '1137 / 571', height: 'auto', display: 'block', marginTop: '0.5mm' }} />
                        {pf.acct_no && <div style={{ fontSize: fs(7.6), marginTop: '1mm', lineHeight: 1.3 }}>
                            <span style={{ color: '#333' }}>{pf.bank_name || 'Bank'} Account Num: </span>
                            <b style={{ fontSize: fs(8.6), fontWeight: 800 }}>{pf.acct_no}</b>
                            {pf.bank_title && <div style={{ fontSize: fs(6.5), fontWeight: 400, color: '#444' }}>({pf.bank_title})</div>}
                        </div>}
                    </div>
                    <div className="flex flex-col items-center text-center">
                        <img src="/brand/aqt-name-ur.png" alt={NAME_UR} loading="eager" style={{ width: mm(64, 54), aspectRatio: '1398 / 486', height: 'auto', display: 'block' }} />
                        <div style={{ fontSize: fs(14), fontWeight: 800, marginTop: '0.8mm' }}>Sale Invoice</div>
                    </div>
                    <div style={{ fontSize: fs(7.8), lineHeight: 1.45 }}>
                        <div style={{ fontWeight: 800, fontSize: fs(8.5) }}>Proprietor:</div>
                        <div style={{ fontWeight: 600 }}>{pf.proprietor}</div>
                        <div>{region.name} Region</div>
                        <div style={{ marginTop: '0.8mm', fontVariantNumeric: 'tabular-nums', lineHeight: 1.5 }}>
                            {/* The Easypaisa mark hangs in the margin like the WhatsApp one; the name sits on the line below. */}
                            <div className="relative flex items-center">
                                <span style={{ position: 'absolute', right: '100%', marginRight: '1mm', top: '50%', transform: 'translateY(-50%)' }}><EpIcon /></span>
                                <span style={{ color: '#333' }}>Easypaisa:&nbsp;</span>
                                <b style={{ fontSize: fs(8.6), fontWeight: 800 }}>{pf.easypaisa || '—'}</b>
                            </div>
                            {pf.easypaisa_name && <div style={{ fontSize: fs(6.5), fontWeight: 400, color: '#444', lineHeight: 1.2 }}>({pf.easypaisa_name})</div>}
                            {/* The logo hangs in the margin so "Contact:" lines up with "Easypaisa:". */}
                            <div className="relative flex items-center">
                                <span style={{ position: 'absolute', right: '100%', marginRight: '1mm', top: '50%', transform: 'translateY(-50%)' }}><WaIcon /></span>
                                <span style={{ color: '#333' }}>Contact:&nbsp;</span>
                                <b style={{ fontSize: fs(8.6), fontWeight: 800 }}>{pf.contact_no || '—'}</b>
                            </div>
                        </div>
                    </div>
                </div>
                <div style={{ borderBottom: '0.4mm solid #222', margin: '1.5mm 0 0' }} />
            </div>
    );
    const Details = (
        <div className="grid" style={{ gridTemplateColumns: compact ? '1.4fr 1fr 0.85fr' : '1.05fr 1fr 1fr', columnGap: '4mm', rowGap: '0.7mm', margin: '2mm 0 1.6mm', fontSize: fs(7.8), lineHeight: 1.25 }}>
                            {field('Inv. No #:', inv.invoice_no)}
                            {field('Inv. Date:', longDate, '17mm')}
                            {field('Day:', day, '17mm')}
                            {field('Shop Name:', c.name, '24mm', true)}
                            {field('Area:', c.area, '17mm')}
                            {field('Address:', c.address, '17mm')}
                            {field('Customer Name:', c.contact)}
                            {field('C. Cell No:', c.phone, '17mm')}
                            {field('Print Time:', printTime, '17mm')}
                            {field('Saleman Name:', inv.staff)}
                            {field('Cell No:', inv.staff_cell, '17mm')}
                            {field('Due Date:', <span style={{ color: '#fff', background: due.owing ? '#c62828' : '#2e7d32', fontWeight: 800, fontSize: fs(9), padding: '0.2mm 1.6mm', borderRadius: '0.8mm' }}>{dmy(due.dueDate)}</span>, '17mm')}
                            {(inv.company || inv.seller || inv.buyer) && <>
                                {field('Company:', inv.company ? <b style={{ fontWeight: 800 }}>{inv.company}</b> : '')}
                                {field('Seller:', inv.seller, '17mm')}
                                {field('Buyer:', inv.buyer, '17mm')}
                            </>}
                        </div>
    );
    const Thead = (
                            <thead>
                                <tr style={{ background: '#ececec' }}>
                                    {th('S.No', false, mm(8, 8.5))}{th('PID', false, mm(11, 11.5))}{th('Product Name')}{th('Carton', true, prices ? mm(12, 11) : mm(16, 15))}{th('Qty', true, prices ? mm(10, 9) : mm(16, 15))}
                                    {th('Bon', true, prices ? mm(8, 7.5) : mm(14, 13))}
                                    {prices && <>{th('TP', true, mm(15, 15.5))}{th('Retail', true, mm(15, 15.5))}{th('Special Disc %', true, mm(13, 14))}
                                    {th('Shelf Rent %', true, mm(12, 13))}{th('Net Amount', true, mm(20, 21))}</>}
                                </tr>
                            </thead>
    );
    const Row = (l: Line, i: number) => (
                                    <tr key={i} data-m="row">
                                        {td(i + 1, true)}{td(l.pid)}
                                        {td(<>{pn(l.name, fs(5.8))}{l.expiry_date ? <span style={{ color: '#666', fontSize: compact ? fs(5.4) : fs(6.3) }}> · Exp {dmy(l.expiry_date)}</span> : null}</>)}
                                        {td(isCarton(l) ? cartonCount(l).replace(' Ctn', '') : '', true)}
                                        {td(qtyFmt(l.qty), true, !prices)}{td(qtyFmt(l.bonus), true)}
                                        {prices && <>{td(money(l.tp), true)}{td(money(l.retail), true)}
                                        {td(money(l.special_pct), true)}{td(money(l.shelf_pct), true)}{td(money(l.net), true, true)}</>}
                                    </tr>
    );
    const Total = (
                                <tr data-m="total" style={{ background: '#f4f4f4', fontWeight: 700 }}>
                                    <td colSpan={3} style={{ border: B, padding: '0.6mm 1.1mm' }}>Total ({inv.lines.length} item{inv.lines.length === 1 ? '' : 's'})</td>
                                    {td(cartons || '', true, true)}{td(qtyFmt(t.pieces), true, true)}{td(qtyFmt(t.bonus), true, true)}
                                    {prices && <><td colSpan={2} style={{ border: B }} />
                                    {td(<span style={compact ? { fontSize: fs(6.3) } : undefined}>{money(inv.lines.reduce((a, l) => a + n(l.special_pct), 0))}%</span>, true, true)}
                                    {td(<span style={compact ? { fontSize: fs(6.3) } : undefined}>{money(inv.lines.reduce((a, l) => a + n(l.shelf_pct), 0))}%</span>, true, true)}
                                    {td(money(n(t.gross) - n(t.special) - n(t.shelf)), true, true)}</>}
                                </tr>
    );
    const Summary = (
            <table style={{ marginTop: '1.5mm', fontSize: fs(6.8), width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
                <colgroup>{[19, 19.5, 15, 15, 31.5].map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}</colgroup>
                <tbody>
                    <tr>
                        {([['Prev Amount', t.prev_balance], ['Special Disc', n(t.special) + n(t.bill_disc)], ['Shelf Rent', t.shelf], ['Adv Amount', t.paid]] as const).map(([k, v]) => (
                            <td key={k} style={{ border: B, padding: '0.6mm 1.5mm', verticalAlign: 'middle' }}>
                                {/* The number never shrinks; the label gives way first. */}
                                <div className="flex items-baseline justify-between" style={{ gap: '1.2mm' }}>
                                    <span style={{ color: '#333', whiteSpace: 'nowrap', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{k}</span>
                                    <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', flexShrink: 0, fontWeight: 600 }}>{money(v)}</span>
                                </div>
                            </td>
                        ))}
                        <td style={{ border: B, padding: '0.5mm 1.5mm', verticalAlign: 'middle' }}>
                            <div className="flex items-center justify-between" style={{ gap: '1.5mm' }}>
                                <span style={{ fontWeight: 700, fontSize: fs(6.4), whiteSpace: 'nowrap', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>T. Remaining Balance</span>
                                <span style={{
                                    color: '#fff', background: remaining > 0.005 ? '#c62828' : '#2e7d32', fontWeight: 800, fontSize: fs(9),
                                    padding: '0.2mm 1.4mm', borderRadius: '0.8mm', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', lineHeight: 1.25, flexShrink: 0,
                                }}>{money(remaining)}</span>
                            </div>
                        </td>
                    </tr>
                </tbody>
            </table>
    );
    const Foot = (
            <div style={part}>
                <div style={{ border: '0.35mm solid #222', padding: '1.3mm 2mm', marginTop: '2mm' }}>
                    <img src="/brand/inv-shops-banner.png" alt="" style={{ width: '100%', aspectRatio: '2960 / 112', height: 'auto', display: 'block' }} />
                </div>
                <div style={{ border: '0.35mm solid #222', borderTop: 0, padding: '1mm 2mm', fontSize: fs(7.3), lineHeight: 1.35 }}>{pf.distribution_detail || SOLE_DISTRIBUTORS}</div>
                <img src={region.code === 'SKD' ? '/brand/inv-terms-skd.png' : '/brand/inv-terms-glt.png'} alt="" style={{ width: '100%', aspectRatio: '3024 / 216', height: 'auto', display: 'block', marginTop: '0.8mm' }} />
                <div className="flex justify-between" style={{ marginTop: mm(6, 4), fontSize: fs(8), fontWeight: 600 }}>
                    <div style={{ width: mm(58, 48), borderTop: '0.3mm solid #222', textAlign: 'center', paddingTop: '0.6mm' }}>Store Manager</div>
                    <div style={{ width: mm(58, 48), borderTop: '0.3mm solid #222', textAlign: 'center', paddingTop: '0.6mm' }}>Saleman</div>
                </div>
                <div style={{
                    marginTop: '1.5mm', padding: '1mm 2mm', borderRadius: '1mm', fontSize: fs(7.8), fontWeight: 600, textAlign: 'center',
                    border: `0.35mm solid ${due.owing ? '#c62828' : '#2e7d32'}`, color: due.owing ? '#c62828' : '#2e7d32',
                    background: due.owing ? (due.overdue ? '#ffe5e5' : '#fff3f3') : '#eef8ef',
                }}>
                    {due.owing ? '⚠ ' : '✓ '}{due.text}
                </div>
            </div>
    );
    const tbl = { fontSize: fs(7.5), width: '100%', borderCollapse: 'collapse', tableLayout: compact ? 'fixed' : undefined } as React.CSSProperties;

    return (
        <>
            {/* Hidden copy used only to measure heights for splitting into sheets */}
            <div ref={mRef} aria-hidden className="inv no-print" style={{ position: 'absolute', left: -10000, top: 0, visibility: 'hidden', width: `${contentW}mm` }}>
                <div data-m="head">{Head(1, 1)}</div>
                <div style={part}>
                    <div data-m="details">{Details}</div>
                    <table data-m="mtable" style={tbl}>{Thead}<tbody>{inv.lines.map(Row)}{Total}</tbody></table>
                    <div data-m="summary">{prices && Summary}</div>
                </div>
                <div data-m="foot">{Foot}</div>
            </div>

            {pages.map((idx, pi) => {
                const last = pi === pages.length - 1;
                return (
                    <div key={pi} className="inv sheet inv-page mx-auto mb-6 flex flex-col overflow-hidden bg-white shadow-xl"
                        style={{ width: `${paper.w}mm`, height: `${pageH}mm`, padding: `${paper.m}mm`, boxSizing: 'border-box' }}>
                        {Head(pi + 1, pages.length)}
                        <div ref={(el) => { bodyRefs.current[pi] = el; }} style={{ ...part, flex: 1, minHeight: 0, overflow: 'hidden' }}>
                            {pi === 0 && Details}
                            {(idx.length > 0 || last) && (
                                <table style={tbl}>
                                    {Thead}
                                    <tbody>{idx.map((i) => Row(inv.lines[i], i))}{last && Total}</tbody>
                                </table>
                            )}
                            {last && prices && <div>{Summary}</div>}
                        </div>
                        {Foot}
                    </div>
                );
            })}
        </>
    );
}

/* ───────────────────────── Thermal slip (80 / 58 mm) ─────────────────────────
   The same header and footer as the page invoice, stacked for a narrow roll:
   monogram, Urdu name, "Sale Invoice", proprietor + region + phones; invoice /
   customer details; lines; totals; the 15-day alert; shops, distributors,
   terms and signatures. Black only — thermal heads print no colour. */
function Slip({ inv, widthMm, onHeight, prices = true, fontPt }: { inv: Invoice; widthMm: number; onHeight: (mm: number) => void; prices?: boolean; fontPt?: number }) {
    const ref = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        const measure = () => onHeight(el.getBoundingClientRect().height * 25.4 / 96);
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        return () => ro.disconnect();
    }, [onHeight, widthMm]);
    const t = inv.totals;
    const c = inv.customer;
    const region = inv.region || { code: 'GLT', name: 'Gilgit' };
    const pf = inv.profile || DEFAULT_PROFILE;
    const small = widthMm < 60;
    const fs = fontPt ?? (small ? 7 : 8);
    const due = dueInfo(inv);
    const d = inv.date ? new Date(`${String(inv.date).slice(0, 10)}T00:00:00`) : null;
    const day = d ? d.toLocaleDateString('en-GB', { weekday: 'long' }) : '';
    const rule = <div style={{ borderTop: '0.3mm dashed #000', margin: '1.3mm 0' }} />;
    const kv = (k: string, v: React.ReactNode) => (
        <div className="flex" style={{ gap: '1.5mm' }}><span style={{ minWidth: small ? '15mm' : '19mm', color: '#333' }}>{k}</span><span className="min-w-0 flex-1">{v || '—'}</span></div>
    );
    const row = (k: string, v: any, bold = false) => (
        <div className="flex justify-between" style={{ fontWeight: bold ? 700 : 400, fontSize: bold ? `${fs + 1}pt` : `${fs}pt` }}>
            <span>{k}</span><span style={{ fontVariantNumeric: 'tabular-nums' }}>{money(v)}</span>
        </div>
    );
    const shop = (text: string) => (
        <div className="ur" dir="rtl" style={{ background: '#000', color: '#fff', fontSize: `${fs - 0.5}pt`, lineHeight: 1.9, padding: '0 2mm', textAlign: 'center', marginTop: '0.8mm' }}>{text}</div>
    );
    return (
        <div ref={ref} className="inv sheet inv-page mx-auto bg-white shadow-xl" style={{ width: `${widthMm}mm`, padding: '1mm 0', fontSize: `${fs}pt`, lineHeight: 1.35, color: '#000' }}>
            {/* Header — as on the page invoice */}
            <div className="flex flex-col items-center text-center">
                <img src="/brand/aqt-monogram-black.png" alt="Al-Qavi Traders" style={{ width: small ? '30mm' : '40mm', height: 'auto' }} />
                <img src="/brand/aqt-name-ur-black.png" alt={NAME_UR} style={{ width: small ? '40mm' : '52mm', height: 'auto', marginTop: '1mm' }} />
                <div style={{ fontSize: `${fs + 3}pt`, fontWeight: 800, marginTop: '0.6mm' }}>Sale Invoice</div>
                <div style={{ marginTop: '1mm', lineHeight: 1.4 }}>
                    <b>Proprietor:</b> {pf.proprietor}<br />
                    {region.name} Region<br />
                    <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                        Easypaisa: <b>{pf.easypaisa || '—'}</b> · Contact: <b>{pf.contact_no || '—'}</b>
                    </span>
                </div>
            </div>
            {rule}
            {kv('Inv. No #:', <b>{inv.invoice_no}</b>)}
            {kv('Inv. Date:', `${dmy(inv.date)} (${day})`)}
            {kv('Print Time:', new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: true }))}
            {kv('Acc. No #:', c.acc_id)}
            {kv('Shop Name:', c.name)}
            {kv('Customer:', c.contact)}
            {kv('Cell No:', c.phone)}
            {kv('Address:', c.address)}
            {kv('Area:', c.area)}
            {kv('Saleman:', inv.staff ? `${inv.staff}${inv.staff_cell ? ` · ${inv.staff_cell}` : ''}` : '')}
            {inv.company && kv('Company:', <b>{inv.company}</b>)}
            {inv.seller && kv('Seller:', inv.seller)}
            {inv.buyer && kv('Buyer:', inv.buyer)}
            {rule}
            {inv.lines.map((l, i) => (
                <div key={i} style={{ marginBottom: '1.1mm', breakInside: 'avoid' }}>
                    <div style={{ fontWeight: 600 }}>{i + 1}. {pn(l.name)}</div>
                    <div className="flex justify-between">
                        <span>
                            {isCarton(l) ? `Carton ${cartonCount(l)} = ${qtyFmt(l.qty)} pcs` : `Piece ${qtyFmt(l.qty)} pcs`}{prices ? ` × ${money(l.tp)}` : ''}
                            {l.bonus ? ` +${qtyFmt(l.bonus)} bon` : ''}
                        </span>
                        {prices && <span style={{ fontVariantNumeric: 'tabular-nums' }}>{money(l.gross)}</span>}
                    </div>
                    {prices && (n(l.special) > 0 || n(l.shelf) > 0) && (
                        <div className="flex justify-between" style={{ fontSize: `${fs - 0.5}pt` }}>
                            <span>{[n(l.special) > 0 ? `Special Disc ${pct(l.special_pct)}` : '', n(l.shelf) > 0 ? `Shelf Rent ${pct(l.shelf_pct)}` : ''].filter(Boolean).join(' · ')}</span>
                            <span>-{money(n(l.special) + n(l.shelf))}</span>
                        </div>
                    )}
                </div>
            ))}
            {rule}
            <div>Total Carton = {inv.lines.reduce((s2, l) => s2 + (isCarton(l) ? Math.floor(l.qty / l.carton) : 0), 0)} · Total Pcs = {qtyFmt(t.pieces)}{t.bonus ? ` (+${qtyFmt(t.bonus)} bonus)` : ''}</div>
            {prices && <>
            {row('Previous Amount', t.prev_balance)}
            {row('Total Amount', t.gross, true)}
            {row('Total Special Discount', n(t.special) + n(t.bill_disc))}
            {row('Shelf Rent', t.shelf)}
            {row('Advance Amount', t.paid)}
            <div style={{ borderTop: '0.4mm solid #000', marginTop: '0.8mm', paddingTop: '0.4mm' }}>
                {row('Total Remaining Balance', n(t.prev_balance) + n(t.gross) - n(t.special) - n(t.shelf) - n(t.bill_disc) - n(t.paid), true)}
            </div>
            </>}
            {rule}
            {/* Footer — as on the page invoice */}
            {shop(SHOP_GILGIT_UR)}
            <div className="ur" dir="rtl" style={{ fontSize: `${fs - 0.5}pt`, lineHeight: 1.9, textAlign: 'center' }}>{SLOGAN_UR}</div>
            {shop(SHOP_SKARDU_UR)}
            <div style={{ border: '0.3mm solid #000', padding: '0.6mm 1.4mm', marginTop: '1.2mm' }}>
                <div style={{ fontSize: `${fs - 1}pt`, lineHeight: 1.35 }}>{pf.distribution_detail || SOLE_DISTRIBUTORS}</div>
            </div>
            <div style={{ border: '0.4mm solid #000', padding: '0.9mm 1.4mm', fontWeight: 700, textAlign: 'center', marginTop: '1.4mm' }}>
                Due Date: {dmy(due.dueDate)}<br />{due.owing ? '⚠ ' : ''}{due.text}
            </div>
            <div className="flex justify-between" style={{ gap: '4mm', marginTop: '7mm', fontWeight: 600 }}>
                <div style={{ flex: 1, borderTop: '0.3mm solid #000', textAlign: 'center', paddingTop: '0.6mm' }}>Store Manager</div>
                <div style={{ flex: 1, borderTop: '0.3mm solid #000', textAlign: 'center', paddingTop: '0.6mm' }}>Saleman</div>
            </div>
        </div>
    );
}
