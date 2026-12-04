"""Trade 1.0 — 408 Day Closing / Business reports and the dashboard figures.

The distributor's day, from the morning stock to the evening cash:
  * Business Summary — what the suppliers are owed, what the market owes, the stock in the
    godown, cash and bank, and what the business is worth after paying and receiving it all.
  * Market Credit by Saleman — each saleman's bills still owed by the customers.
  * Load Sheet by Saleman — the products of the bills to load (cartons / pieces), with the
    stock left in the godown, for the godown in-charge.
  * Return Summary — what came back, product by product, to be signed by the godown in-charge.
  * Saleman Day Closing — a saleman's day: products sold / returned, bills on cash and on
    credit, old recovery, road expenses, and the cash to take from him.
  * Daily Cash Flow — the cash in the morning, every rupee in (cash sales, each saleman's
    recovery) and out (suppliers, expenses, returns), and the cash that must be in hand.
  * Saleman Sale & Profit — each saleman's sale, returns, cost and profit.

They read the same ledger as the accounting reports (vouchers plus the sales / returns made
in this system), so every figure matches the Ledger, Trial Balance and Balance Sheet.
"""
import datetime
from collections import defaultdict
from decimal import Decimal

from django.core.cache import cache
from rest_framework import permissions
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from .trade_reports import (CASH_ACC, INV_ACC, R, Z, _batches, _company, _cust_accounts, _cust_name, _d, _dmy, _f, _ledger,
                            _odate, _order_lines, _orders, _out, Ctx)

HALF = Decimal('0.5')


def _today_if_open(ctx):
    """A day report with no dates chosen is today's."""
    if not ctx.dfrom and not ctx.dto:
        ctx.dfrom = ctx.dto = datetime.date.today()


def _staff_names(ctx):
    from .models import SalesStaff
    return {str(s.id): s.name for s in ctx.scope(SalesStaff.objects.all())}


def _ctn_pcs(units, per):
    """'3 + 4' cartons + pieces (just the pieces when the carton size is not known)."""
    units = int(units or 0)
    if not per or per <= 1:
        return str(units) if units else ''
    c, p = divmod(units, per)
    if not units:
        return ''
    return f'{c} + {p}' if p else f'{c}'


def _per(p):
    """Pieces in a carton: the product's Carton, else the Packing on its stock."""
    if not p:
        return 0
    st = getattr(p, 'stock', None) if p.stock_id else None
    return int(p.carton_qty or (getattr(st, 'items_per_carton', 0) if st else 0) or 0)


def _returns(ctx):
    from .models import TradeSaleReturn
    qs = ctx.scope(TradeSaleReturn.objects.all())
    if ctx.dfrom:
        qs = qs.filter(return_date__gte=ctx.dfrom)
    if ctx.dto:
        qs = qs.filter(return_date__lte=ctx.dto)
    if ctx.staff:
        qs = qs.filter(staff_id=ctx.staff)
    return qs


def _ret_net(r):
    return _d(r.net_amount) - _d(r.less_amount)


# ───────────────────────── Business Summary ─────────────────────────

def _position(ctx, upto):
    """{payable, sup_adv, receivable, cust_adv, cash: [(acc, bal)], suppliers: [(acc, owed)], stock, stock_co}"""
    bal = defaultdict(lambda: Z)
    for d, no, acc, det, dr, cr, st in _ledger(ctx, upto=upto):
        bal[acc] += dr - cr
    out = {'payable': Z, 'sup_adv': Z, 'receivable': Z, 'cust_adv': Z, 'cash': [], 'suppliers': [], 'other_rec': [], 'other_pay': []}
    for acc, b in bal.items():
        code = acc.group.code if acc.group_id else None
        if acc.supplier_id:
            owed = -b   # a supplier's credit balance is what we owe him
            if owed > 0:
                out['payable'] += owed; out['suppliers'].append((acc, owed))
            elif owed < 0:
                out['sup_adv'] += -owed
        elif code == 1202 or acc.customer_id:
            if b > 0:
                out['receivable'] += b
            else:
                out['cust_adv'] += -b
        elif code in (1204, 2203):   # cash, cheques in hand, banks (and bank overdrafts)
            if abs(b) >= HALF:
                out['cash'].append((acc, b))
        elif abs(b) >= HALF and acc.acc_id != INV_ACC and code != 1201:
            top = str(code or '')[:1]
            if top == '1':   # advances, other receivables / assets
                out['other_rec'].append((acc, b))
            elif top == '2':   # freight and other payables
                out['other_pay'].append((acc, -b))
    stock_co = defaultdict(lambda: Z)
    for b in _batches(ctx):
        stock_co[_company(b.product) or '(No company)'] += _d(b.cost_price or b.product.cost_price) * b.quantity
    out['stock'] = sum(stock_co.values(), Z)
    out['stock_co'] = stock_co
    out['cash_total'] = sum((b for _, b in out['cash']), Z)
    out['other_rec_total'] = sum((b for _, b in out['other_rec']), Z)
    out['other_pay_total'] = sum((b for _, b in out['other_pay']), Z)
    out['worth'] = (out['receivable'] + out['sup_adv'] + out['stock'] + out['cash_total'] + out['other_rec_total']
                    - out['payable'] - out['cust_adv'] - out['other_pay_total'])
    return out


def r_business_summary(ctx):
    upto = ctx.dto or datetime.date.today()
    p = _position(ctx, upto)
    rows = [R('Business Summary', t='g'),
            R('1', 'Payable to suppliers, companies and loans', f'{len(p["suppliers"])} suppliers', _f(-p['payable'])),
            R('2', 'Receivable from the market (customers)', '', _f(p['receivable'])),
            R('3', 'Stock in the godown (at purchase rate)', f'{len(p["stock_co"])} companies', _f(p['stock'])),
            R('4', 'Cash and bank', f'{len(p["cash"])} accounts', _f(p['cash_total']))]
    if p['sup_adv'] >= HALF:
        rows.append(R('5', 'Advance paid to suppliers', '', _f(p['sup_adv'])))
    if p['cust_adv'] >= HALF:
        rows.append(R('6', 'Advance received from customers', '', _f(-p['cust_adv'])))
    for acc, b in sorted(p['other_rec'], key=lambda x: x[0].acc_id):
        rows.append(R(acc.acc_id, acc.name, 'advance / other receivable', _f(b)))
    for acc, b in sorted(p['other_pay'], key=lambda x: x[0].acc_id):
        rows.append(R(acc.acc_id, acc.name, 'other payable', _f(-b)))
    rows.append(R('', 'Business worth (after paying and receiving everything)', '', _f(p['worth']), t='s'))
    rows.append(R('Payable (suppliers, companies, loans)', t='g'))
    for acc, owed in sorted(p['suppliers'], key=lambda x: -x[1]):
        rows.append(R(acc.acc_id, acc.name, '', _f(owed)))
    rows.append(R('Cash and bank', t='g'))
    for acc, b in sorted(p['cash'], key=lambda x: x[0].acc_id):
        rows.append(R(acc.acc_id, acc.name, '', _f(b)))
    rows.append(R('Stock by company (at purchase rate)', t='g'))
    for co, v in sorted(p['stock_co'].items(), key=lambda x: -x[1]):
        rows.append(R('', co, '', _f(v)))
    return _out('Business Summary', ctx, [('Acc ID', 'l'), ('Item', 'l'), ('Detail', 'l'), ('Amount', 'r')], rows,
                ['', 'Business worth', '', _f(p['worth'])], subtitle=f'As on {_dmy(upto)}')


# ───────────────────────── Market credit by saleman ─────────────────────────

def r_credit_saleman(ctx):
    from .trade_dues import customer_dues
    upto = ctx.dto or datetime.date.today()
    names = _staff_names(ctx)
    agg = defaultdict(lambda: [set(), 0, Z, Z])   # customers, bills, owed, late
    old = [set(), Z]
    for d in customer_dues(ctx.user, upto=upto).values():
        if ctx.areas and d['acc'].area_id not in ctx.areas:
            continue
        for b in d['bills']:
            a = agg[b['staff']]
            a[0].add(d['acc'].pk); a[1] += 1; a[2] += b['owed']
            if b['late_days'] > 0:
                a[3] += b['owed']
        if d['opening'] > 0:
            old[0].add(d['acc'].pk); old[1] += d['opening']
    rows, tot = [], [0, 0, Z, Z]
    for sid, (cs, n, owed, late) in sorted(agg.items(), key=lambda x: -x[1][2]):
        if ctx.staff and str(sid) != str(ctx.staff):
            continue
        rows.append(R(names.get(str(sid), '(no saleman)'), len(cs), n, _f(owed), _f(late), _f(owed - late)))
        tot[0] += len(cs); tot[1] += n; tot[2] += owed; tot[3] += late
    if old[1] > 0 and not ctx.staff:
        rows.append(R('Old balances (before these bills)', len(old[0]), '', _f(old[1]), _f(old[1]), '', t='p'))
        tot[2] += old[1]; tot[3] += old[1]
    return _out('Market Credit by Saleman', ctx,
                [('Saleman', 'l'), ('Customers', 'r'), ('Bills', 'r'), ('Credit', 'r'), ('Late (15+ days)', 'r'), ('Not due yet', 'r')],
                rows or [R('Nothing owed.', '', '', '', '', '')], ['Total', tot[0], tot[1], _f(tot[2]), _f(tot[3]), _f(tot[2] - tot[3])],
                subtitle=f'As on {_dmy(upto)}' + (' · selected areas' if ctx.areas else ''))


# ───────────────────────── Company credit (company × saleman × shop) ─────────────────────────
# What the market still owes for each company's goods — the companies ask for it. Each bill
# owed is shared out to the companies by the value of its lines; the From date limits the
# bills by their date ("date-wise"), the To date is the day the dues are worked out on.

def _company_credit(ctx):
    """[(company, saleman_id, acc, bill, owed_for_company)] and the old balances (no bill / company)."""
    from .models import OrderItem
    from .trade_dues import customer_dues
    upto = ctx.dto or datetime.date.today()
    dues = customer_dues(ctx.user, upto=upto)
    if ctx.areas:
        dues = {k: v for k, v in dues.items() if v['acc'].area_id in ctx.areas}
    bills = [(d['acc'], b) for d in dues.values() for b in d['bills']
             if (not ctx.dfrom or b['date'] >= ctx.dfrom) and (not ctx.staff or str(b['staff']) == str(ctx.staff))]
    tot, part = defaultdict(lambda: Z), defaultdict(lambda: defaultdict(lambda: Z))
    co = 'product__stock__product__company'
    for oid, cname, pr, q, disc in OrderItem.objects.filter(order_id__in=[b['id'] for _, b in bills]).values_list(
            'order_id', f'{co}__name', 'price', 'quantity', 'discount'):
        v = _d(pr) * (q or 0) - _d(disc)
        tot[str(oid)] += v
        part[str(oid)][cname or '(No company)'] += v
    out = []
    for acc, b in bills:
        t = tot.get(b['id'], Z)
        shares = part.get(b['id']) or {'(No company)': t or Decimal('1')}
        for cname, v in shares.items():
            if ctx.company_name and cname != ctx.company_name:
                continue
            owed = (b['owed'] * (v / (t or v or Decimal('1')))).quantize(Decimal('0.01'))
            if owed >= HALF:
                out.append((cname, b['staff'], acc, b, owed))
    old = [] if (ctx.company or ctx.staff or ctx.dfrom) else [(d['acc'], d['opening']) for d in dues.values() if d['opening'] >= HALF]
    return out, old, upto


def _credit_sub(ctx, upto):
    return (f'Credit as on {_dmy(upto)}' + (f' · bills from {_dmy(ctx.dfrom)}' if ctx.dfrom else ' · all bills')
            + (f' · {ctx.company_name}' if ctx.company_name else '') + (' · selected areas' if ctx.areas else ''))


def r_credit_company(ctx):
    """Company → saleman: shops, bills, credit (late / not due)."""
    names = _staff_names(ctx)
    rows_in, old, upto = _company_credit(ctx)
    agg = defaultdict(lambda: defaultdict(lambda: [set(), 0, Z, Z]))
    for cname, sid, acc, b, owed in rows_in:
        a = agg[cname][sid]
        a[0].add(acc.pk); a[1] += 1; a[2] += owed
        if b['late_days'] > 0:
            a[3] += owed
    rows, T = [], [0, Z, Z]
    for cname in sorted(agg, key=lambda c: -sum(x[2] for x in agg[c].values())):
        rows.append(R(cname, '', '', '', '', t='g'))
        s = [set(), 0, Z, Z]
        for sid, (cs, n, owed, late) in sorted(agg[cname].items(), key=lambda x: -x[1][2]):
            rows.append(R(names.get(str(sid), '(no saleman)'), len(cs), n, _f(owed), _f(late)))
            s[0] |= cs; s[1] += n; s[2] += owed; s[3] += late
        rows.append(R(f'Total {cname}', len(s[0]), s[1], _f(s[2]), _f(s[3]), t='s'))
        T[0] += s[1]; T[1] += s[2]; T[2] += s[3]
    if old:
        v = sum((x for _, x in old), Z)
        rows.append(R('Old balances (before these bills, company not known)', len(old), '', _f(v), _f(v), t='p'))
        T[1] += v; T[2] += v
    return _out('Company Credit (Saleman-wise)', ctx, [('Company / Saleman', 'l'), ('Shops', 'r'), ('Bills', 'r'), ('Credit', 'r'), ('Late (15+ days)', 'r')],
                rows or [R('Nothing owed.', '', '', '', '')], ['Grand Total', '', T[0], _f(T[1]), _f(T[2])], subtitle=_credit_sub(ctx, upto))


def r_credit_company_detail(ctx):
    """Company → saleman → shop → each bill (date-wise), for the company or the booker to see."""
    names = _staff_names(ctx)
    rows_in, old, upto = _company_credit(ctx)
    tree = defaultdict(lambda: defaultdict(lambda: defaultdict(list)))
    for cname, sid, acc, b, owed in rows_in:
        tree[cname][sid][acc].append((b, owed))
    rows, T = [], Z
    for cname in sorted(tree, key=str.lower):
        rows.append(R(cname, '', '', '', '', '', t='g'))
        ct = Z
        for sid in sorted(tree[cname], key=lambda s: names.get(str(s), '~').lower()):
            rows.append(R(f'Saleman: {names.get(str(sid), "(no saleman)")}', '', '', '', '', '', t='g'))
            st = Z
            for acc in sorted(tree[cname][sid], key=lambda a: a.name.lower()):
                items = sorted(tree[cname][sid][acc], key=lambda x: x[0]['date'])
                sub = sum((o for _, o in items), Z)
                rows.append(R(f'{acc.acc_id} {acc.name}', acc.area.name if acc.area_id else '', acc.cell_no or '', '', '', _f(sub), t='s'))
                for b, owed in items:
                    rows.append(R(f'   {b["no"]}', _dmy(b['date']), _dmy(b['due']), f'{b["late_days"]} days late' if b['late_days'] else 'not due yet',
                                  _f(b['net']), _f(owed), t='p' if b['late_days'] else None))
                st += sub
            rows.append(R(f'Total {names.get(str(sid), "(no saleman)")}', '', '', '', '', _f(st), t='s'))
            ct += st
        rows.append(R(f'Total {cname}', '', '', '', '', _f(ct), t='s'))
        T += ct
    if old:
        rows.append(R('Old balances (before these bills, company not known)', t='g'))
        for acc, v in sorted(old, key=lambda x: -x[1]):
            rows.append(R(f'{acc.acc_id} {acc.name}', acc.area.name if acc.area_id else '', acc.cell_no or '', '', '', _f(v)))
            T += v
    return _out('Company Credit Detail (Saleman → Shop → Bills)', ctx,
                [('Shop / Bill', 'l'), ('Area / Bill Date', 'l'), ('Cell / Due Date', 'l'), ('Late', 'l'), ('Bill Amount', 'r'), ('Credit', 'r')],
                rows or [R('Nothing owed.', '', '', '', '', '')], ['Grand Total', '', '', '', '', _f(T)], subtitle=_credit_sub(ctx, upto))


# ───────────────────────── Load sheet / return summary ─────────────────────────

def r_load_sheet(ctx):
    """Saleman Total Stock Issue Summary: what to load for the bills (products only, no amounts)."""
    _today_if_open(ctx)
    from .models import OrderItem
    orders = list(_orders(ctx).only('id', 'tracking_id'))
    agg, prod = defaultdict(int), {}
    for it in OrderItem.objects.filter(order__in=orders).select_related('product__stock'):
        p = it.product
        k = p.id if p else None
        prod[k] = p
        agg[k] += (it.quantity or 0) + (it.bonus_quantity or 0)
    rows, tc, tp, tu = [], 0, 0, 0
    for k, units in sorted(agg.items(), key=lambda x: (_company(prod[x[0]]).lower() if prod[x[0]] else '', prod[x[0]].product_name.lower() if prod[x[0]] else '')):
        p = prod[k]
        per = _per(p)
        c, pc = divmod(units, per) if per > 1 else (0, units)
        left = int(p.total_quantity or 0) if p else 0
        lc, lp = divmod(left, per) if per > 1 else (0, left)
        rows.append(R(p.sku if p else '', p.product_name if p else '(deleted)', per if per > 1 else '', c or '', pc or '', units, lc if per > 1 else '', lp, ''))
        tc += c; tp += pc; tu += units
    nos = sorted(o.tracking_id for o in orders)
    who = _staff_names(ctx).get(str(ctx.staff), '') if ctx.staff else 'All salemen'
    sub = f'{who} · {ctx.period()}' + (f' · bills {nos[0]} to {nos[-1]} ({len(nos)})' if nos else '') + (' · selected areas' if ctx.areas else '')
    rows += [R('', 'Saleman: ____________________', '', '', '', '', '', '', '', t='p'),
             R('', 'Godown in-charge sign: ____________________', '', '', '', '', '', '', '', t='p')]
    return _out('Load Sheet (Saleman Stock Issue Summary)', ctx,
                [('PID', 'l'), ('Product', 'l'), ('Pack', 'r'), ('Ctn', 'r'), ('Pcs', 'r'), ('Total Pcs', 'r'), ('Left Ctn', 'r'), ('Left Pcs', 'r'), ('Loaded', 'l')],
                rows, ['Grand Total', f'{len(agg)} products', '', tc, tp, tu, '', '', ''], subtitle=sub)


def r_return_summary(ctx):
    """Everything that came back, product by product — the godown in-charge signs on it."""
    _today_if_open(ctx)
    from .models import TradeSaleReturnItem
    rets = list(_returns(ctx))
    agg, prod = defaultdict(lambda: [0, Z]), {}
    for it in TradeSaleReturnItem.objects.filter(sale_return__in=rets).select_related('product__stock'):
        p = it.product
        k = p.id if p else None
        prod[k] = p
        a = agg[k]
        a[0] += (it.quantity or 0) + (it.bonus_quantity or 0)
        a[1] += _d(it.price) * (it.quantity or 0) - _d(it.discount)
    rows, tu, tv = [], 0, Z
    for k, (units, val) in sorted(agg.items(), key=lambda x: prod[x[0]].product_name.lower() if prod[x[0]] else ''):
        p = prod[k]
        per = _per(p)
        c, pc = divmod(units, per) if per > 1 else (0, units)
        rows.append(R(p.sku if p else '', p.product_name if p else '(deleted)', per if per > 1 else '', c or '', pc or '', units, _f(val), ''))
        tu += units; tv += val
    who = _staff_names(ctx).get(str(ctx.staff), '') if ctx.staff else 'All salemen'
    rows.append(R('', 'Godown in-charge sign: ____________________', '', '', '', '', '', '', t='p'))
    return _out('Return Summary', ctx,
                [('PID', 'l'), ('Product', 'l'), ('Pack', 'r'), ('Ctn', 'r'), ('Pcs', 'r'), ('Total Pcs', 'r'), ('Value', 'r'), ('Received', 'l')],
                rows, ['Grand Total', f'{len(rets)} returns', '', '', '', tu, _f(tv), ''], subtitle=f'{who} · {ctx.period()}')


# ───────────────────────── Saleman day closing ─────────────────────────

def r_saleman_day_closing(ctx):
    """How much cash to take from the saleman today."""
    _today_if_open(ctx)
    from .models import OrderItem, TradeSaleReturnItem, Voucher, VoucherLine
    names = _staff_names(ctx)
    who = names.get(str(ctx.staff), '') if ctx.staff else 'All salemen'
    orders = list(_orders(ctx))
    rets = list(_returns(ctx))
    accs = _cust_accounts(ctx)

    # Products: sold / returned (pieces incl. bonus) and their values.
    prod = {}
    agg = defaultdict(lambda: [0, 0, Z, Z, Z])   # sold units, returned units, sale value, discount, return value
    for it in OrderItem.objects.filter(order__in=orders).select_related('product__stock'):
        p = it.product; k = p.id if p else None; prod[k] = p
        a = agg[k]
        a[0] += (it.quantity or 0) + (it.bonus_quantity or 0)
        a[2] += _d(it.price) * (it.quantity or 0); a[3] += _d(it.discount)
    for it in TradeSaleReturnItem.objects.filter(sale_return__in=rets).select_related('product__stock'):
        p = it.product; k = p.id if p else None; prod[k] = p
        a = agg[k]
        a[1] += (it.quantity or 0) + (it.bonus_quantity or 0)
        a[4] += _d(it.price) * (it.quantity or 0) - _d(it.discount)
    E = ['', '', '', '', '', '']   # blank cells to the 10 columns
    rows = [R('Products', *([''] * 9), t='g')]
    for k, (su, ru, sv, dc, rv) in sorted(agg.items(), key=lambda x: prod[x[0]].product_name.lower() if prod[x[0]] else ''):
        p = prod[k]; per = _per(p)
        rows.append(R(p.sku if p else '', p.product_name if p else '(deleted)', per if per > 1 else '', _ctn_pcs(su, per), _ctn_pcs(ru, per),
                      _ctn_pcs(su - ru, per), _f(sv), _f(dc) if dc else '', _f(rv) if rv else '', _f(sv - dc - rv)))

    def line(label, value, detail='', t=None):
        return R('', label, detail, *E[:6], _f(value), t=t)

    # Bills: on cash and on credit.
    total_sale = sum((_d(o.total_amount) for o in orders), Z)
    cash_at_sale = sum((_d(o.paid_at_sale) for o in orders), Z)
    credit_bills = [(o, _d(o.total_amount) - _d(o.paid_at_sale)) for o in orders if _d(o.total_amount) - _d(o.paid_at_sale) >= HALF]
    cash_bills = len(orders) - len(credit_bills)
    total_ret = sum((_ret_net(r) for r in rets), Z)
    cash_back = sum((_d(r.cash_returned) for r in rets), Z)

    # Old recovery (receipt vouchers) and road expenses (expense vouchers) of the saleman.
    def vouchers(vtype):
        qs = ctx.scope(Voucher.objects.filter(vtype=vtype)).exclude(chq_status='pending')
        if ctx.dfrom:
            qs = qs.filter(date__gte=ctx.dfrom)
        if ctx.dto:
            qs = qs.filter(date__lte=ctx.dto)
        if ctx.staff:
            qs = qs.filter(staff_id=ctx.staff)
        return qs
    rec_lines = list(VoucherLine.objects.filter(voucher__in=vouchers('receipt'), credit__gt=0).select_related('voucher', 'account'))
    rec_cash = rec_bank = Z
    for ln in VoucherLine.objects.filter(voucher__in=vouchers('receipt'), debit__gt=0).select_related('account'):
        if ln.account.acc_id == CASH_ACC:
            rec_cash += _d(ln.debit)
        else:
            rec_bank += _d(ln.debit)
    exp_q = vouchers('expense')
    exp_lines = list(VoucherLine.objects.filter(voucher__in=exp_q, debit__gt=0).select_related('voucher', 'account'))
    exp_cash = sum((_d(x) for x in VoucherLine.objects.filter(voucher__in=exp_q, credit__gt=0, account__acc_id=CASH_ACC)
                    .values_list('credit', flat=True)), Z)
    exp_total = sum((_d(x.debit) for x in exp_lines), Z)
    take = cash_at_sale + rec_cash - exp_cash - cash_back

    rows += [R('Bills', *([''] * 9), t='g'),
             line('Bills to deliver', total_sale, f'{len(orders)} bills'),
             line('Bills on cash', cash_at_sale, f'{cash_bills} bills'),
             line('Bills on credit (udhaar)', sum((c for _, c in credit_bills), Z), f'{len(credit_bills)} bills'),
             line('Returns', total_ret, f'{len(rets)} returns'),
             line('Net sale', total_sale - total_ret, t='s'),
             R('Cash', *([''] * 9), t='g'),
             line('Cash at sale', cash_at_sale),
             line('Old recovery in cash', rec_cash, f'{len(rec_lines)} receipts'),
             line('Old recovery in bank / cheque', rec_bank, 'not in his cash'),
             line('Road expenses paid from his cash', -exp_cash, f'all expenses {_f(exp_total)}'),
             line('Cash given back on returns', -cash_back),
             line('CASH TO TAKE FROM HIM', take, who, t='s'),
             line('Cash received: ____________', Z, 'Difference: ____________', t='p')]
    if rec_lines:
        rows.append(R('Recovery detail', *([''] * 9), t='g'))
        for ln in rec_lines:
            rows.append(R(ln.account.acc_id, ln.account.name, ln.voucher.voucher_no, *E[:6], _f(ln.credit)))
    if credit_bills:
        rows.append(R('Credit record (bills given on credit)', *([''] * 9), t='g'))
        for o, c in sorted(credit_bills, key=lambda x: x[0].tracking_id):
            code, name, _ = _cust_name(o, accs)
            rows.append(R(code, name, o.tracking_id, *E[:6], _f(c)))
    if exp_lines:
        rows.append(R('Expense details', *([''] * 9), t='g'))
        for ln in exp_lines:
            rows.append(R(ln.voucher.voucher_no, ln.account.name, ln.detail or ln.voucher.detail, *E[:6], _f(ln.debit)))
    return _out('Saleman Day Closing Summary', ctx,
                [('PID', 'l'), ('Product / Item', 'l'), ('P/S', 'r'), ('Sale Ctn+Pcs', 'r'), ('Return', 'r'), ('Net', 'r'),
                 ('Sale Value', 'r'), ('Disc', 'r'), ('Return Value', 'r'), ('Amount', 'r')],
                rows, ['', 'Cash to take from him', '', '', '', '', '', '', '', _f(take)], subtitle=f'{who} · {ctx.period()}')


# ───────────────────────── Daily cash flow ─────────────────────────

def r_daily_cash_flow(ctx):
    """Cash in the morning + everything in − everything out = the cash that must be in hand."""
    _today_if_open(ctx)
    from .models import Voucher
    names = _staff_names(ctx)
    entries = [e for e in _ledger(ctx, upto=ctx.dto) if e[2].acc_id == CASH_ACC]
    opening = sum((dr - cr for d, no, a, det, dr, cr, st in entries if ctx.dfrom and d < ctx.dfrom), Z)
    today = [e for e in entries if not ctx.dfrom or e[0] >= ctx.dfrom]
    vt = dict(ctx.scope(Voucher.objects.filter(voucher_no__in={e[1] for e in today})).values_list('voucher_no', 'vtype'))
    LABEL = {'receipt': 'Recovery (receipt vouchers)', 'payment': 'Supplier / other payments', 'expense': 'Expenses',
             'deposit': 'Bank deposits', 'withdrawal': 'Bank withdrawals', 'card': 'Credit card vouchers'}
    groups = defaultdict(list)
    for d, no, acc, det, dr, cr, st in today:
        if no.startswith('S') and no not in vt:
            k = 'Cash sales (at the sale)'
        elif no.startswith('T') and no not in vt:
            k = 'Cash given back on sale returns'
        else:
            k = LABEL.get(vt.get(no, ''), (vt.get(no) or 'Other').replace('_', ' ').title() + (' (in)' if dr > 0 else ' (out)'))
        groups[k].append((d, no, det, dr, cr, st))
    order = ['Cash sales (at the sale)', 'Recovery (receipt vouchers)']
    keys = order + sorted(k for k in groups if k not in order and sum(x[3] for x in groups[k]) >= sum(x[4] for x in groups[k])) + \
        sorted(k for k in groups if k not in order and sum(x[3] for x in groups[k]) < sum(x[4] for x in groups[k]))
    rows = [R('', '', 'Opening cash (morning)', _f(opening) if opening >= 0 else '', _f(-opening) if opening < 0 else '', t='s')]
    tin = tout = Z
    for k in keys:
        items = groups.get(k)
        if not items:
            continue
        rows.append(R(k, '', '', '', '', t='g'))
        if k == 'Cash sales (at the sale)':   # one line per saleman
            per = defaultdict(lambda: [0, Z])
            for d, no, det, dr, cr, st in items:
                per[st][0] += 1; per[st][1] += dr - cr
            for st, (n, v) in sorted(per.items(), key=lambda x: names.get(str(x[0]), '~')):
                rows.append(R(f'{n} bills', names.get(str(st), '(no saleman)'), 'Cash at sale', _f(v) if v > 0 else '', _f(-v) if v < 0 else ''))
        else:
            if k.startswith('Recovery'):
                items = sorted(items, key=lambda x: (names.get(str(x[5]), '~'), x[1]))
            for d, no, det, dr, cr, st in items:
                rows.append(R(no, names.get(str(st), ''), det, _f(dr) if dr else '', _f(cr) if cr else ''))
        si = sum((x[3] for x in items), Z); so = sum((x[4] for x in items), Z)
        rows.append(R('', '', f'Total {k.split(" (")[0].lower()}', _f(si) if si else '', _f(so) if so else '', t='s'))
        tin += si; tout += so
    closing = opening + tin - tout
    rows += [R('', '', 'CLOSING AMOUNT (cash that must be in hand)', _f(closing), '', t='s'),
             R('', '', 'Cash counted: ____________   Difference: ____________', '', '', t='p')]
    return _out('Daily Cash Flow Summary', ctx, [('Voucher / Bills', 'l'), ('Saleman', 'l'), ('Detail', 'l'), ('Cash In', 'r'), ('Cash Out', 'r')],
                rows, ['Closing Amount', '', f'Opening {_f(opening)} + In − Out', _f(tin), _f(tout)], subtitle=ctx.period())


# ───────────────────────── Saleman sale & profit ─────────────────────────

def _staff_sale_profit(ctx):
    """{staff_id: [bills, sale, returns, cost]}"""
    from .models import TradeSaleReturnItem
    agg = defaultdict(lambda: [0, Z, Z, Z])
    orders = list(_orders(ctx))
    lines = _order_lines(orders)
    for o in orders:
        a = agg[o.staff_id]
        a[0] += 1; a[1] += _d(o.total_amount); a[3] += lines[o.id][2]
    rets = list(_returns(ctx))
    rcost = defaultdict(lambda: Z)
    for rid, c, q, b in TradeSaleReturnItem.objects.filter(sale_return__in=rets).values_list('sale_return_id', 'cost_price', 'quantity', 'bonus_quantity'):
        rcost[rid] += _d(c) * ((q or 0) + (b or 0))
    for r in rets:
        a = agg[r.staff_id]
        a[2] += _ret_net(r); a[3] -= rcost[r.id]
    return agg


def r_saleman_profit(ctx):
    names = _staff_names(ctx)
    rows, t = [], [0, Z, Z, Z]
    for sid, (n, sale, ret, cost) in sorted(_staff_sale_profit(ctx).items(), key=lambda x: -(x[1][1] - x[1][2])):
        net = sale - ret; prof = net - cost
        rows.append(R(names.get(str(sid), '(no saleman)'), n, _f(sale), _f(ret), _f(net), _f(cost), _f(prof), f'{_f(prof / net * 100) if net else 0}%'))
        t[0] += n; t[1] += sale; t[2] += ret; t[3] += cost
    net = t[1] - t[2]; prof = net - t[3]
    return _out('Saleman-wise Sale and Profit', ctx,
                [('Saleman', 'l'), ('Bills', 'r'), ('Sale', 'r'), ('Returns', 'r'), ('Net Sale', 'r'), ('Cost', 'r'), ('Profit', 'r'), ('Profit %', 'r')],
                rows or [R('No sales in these dates.', '', '', '', '', '', '', '')],
                ['Total', t[0], _f(t[1]), _f(t[2]), _f(net), _f(t[3]), _f(prof), f'{_f(prof / net * 100) if net else 0}%'])


# ───────────────────────── Dashboard figures ─────────────────────────

@api_view(['GET'])
@permission_classes([permissions.IsAdminUser])
def dashboard_figures(request):
    """Today's sale / recovery / profit and the business position, for the dashboard strip.
    Worked out at most once a minute (the position reads the whole ledger)."""
    from .trade_perms import allowed
    if not allowed(request.user, 'rpt_balance_sheet.print'):
        return Response({'allowed': False})
    key = f'trade_dash_figs:{getattr(request.user, "tenant_id", None) or request.user.pk}'
    if request.query_params.get('fresh') != '1':
        hit = cache.get(key)
        if hit:
            return Response(hit)
    from .models import Voucher, VoucherLine
    ctx = Ctx(request)
    today = datetime.date.today()
    ctx.dfrom = ctx.dto = today
    ctx.staff = None; ctx.areas = []
    agg = _staff_sale_profit(ctx)
    sale = sum((a[1] - a[2] for a in agg.values()), Z)
    profit = sum((a[1] - a[2] - a[3] for a in agg.values()), Z)
    bills = sum((a[0] for a in agg.values()), 0)
    rec = sum((_d(x) for x in VoucherLine.objects.filter(
        voucher__in=ctx.scope(Voucher.objects.filter(vtype='receipt', date=today)).exclude(chq_status='pending'), credit__gt=0)
        .values_list('credit', flat=True)), Z)
    pos = _position(ctx, today)
    cash = sum((b for a, b in pos['cash'] if a.acc_id == CASH_ACC), Z)
    from .trade_dues import customer_dues
    names = _staff_names(ctx)
    credit = defaultdict(lambda: Z)
    for d in customer_dues(request.user, upto=today).values():
        for b in d['bills']:
            credit[b['staff']] += b['owed']
    data = {
        'allowed': True, 'date': today.isoformat(),
        'today_sale': _f(sale), 'today_bills': bills, 'today_profit': _f(profit), 'today_recovery': _f(rec),
        'market_credit': _f(pos['receivable']), 'payable': _f(pos['payable']), 'stock': _f(pos['stock']),
        'cash': _f(cash), 'cash_bank': _f(pos['cash_total']), 'worth': _f(pos['worth']),
        'credit_by_saleman': [{'name': names.get(str(k), '(no saleman)'), 'amount': _f(v)} for k, v in sorted(credit.items(), key=lambda x: -x[1])[:8]],
    }
    cache.set(key, data, 60)
    return Response(data)
