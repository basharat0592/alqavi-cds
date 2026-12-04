"""Trade 1.0 — Business Position window (Trade › Business).

One window for the owner's questions, each figure read from the same ledger / stock as the
reports (Balance Sheet, Recovery, Stock with Pur.Rate), so they agree:

  * position  — Business Summary (what is invested: stock + receivable + cash/bank − payable),
                the Balance Sheet grouped the way a distributor reads it, every supplier's
                balance (to pay / to receive) and every customer's balance.
  * credit    — the market credit of every booker (saleman): his shops, their bills owed, how
                old (0-15 / 16-30 / 31-60 / 61-90 / 90+ days), split by company; as on any date,
                for bills from any date, for one company.
  * stock     — the stock left, company by company and product by product, at the purchase
                rate and the sale rate (TP), and the margin in it.
  * booker_sale — each booker's sale, profit and cartons, day by day (returns taken off on
                the day they came back).
"""
import datetime
from collections import defaultdict
from decimal import Decimal

from django.core.cache import cache
from rest_framework import permissions
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from .trade_reports import CASH_ACC, INV_ACC, Z, Ctx, _batches, _company, _d, _f, _ledger, _odate, _orders, _products

HALF = Decimal('0.5')
CENT = Decimal('0.01')
BUCKETS = ['0-15 days', '16-30 days', '31-60 days', '61-90 days', '90+ days']


def _bucket(age):
    return 0 if age <= 15 else 1 if age <= 30 else 2 if age <= 60 else 3 if age <= 90 else 4


def _guard(request):
    from .trade_perms import allowed
    return allowed(request.user, 'business.view')


def _no():
    return Response({'detail': 'You have no right on Business Position.'}, status=403)


def _ctx(request, upto_key='upto', from_key='from'):
    ctx = Ctx(request)
    q = request.query_params
    try:
        ctx.dto = datetime.date.fromisoformat(q.get(upto_key)) if q.get(upto_key) else datetime.date.today()
    except ValueError:
        ctx.dto = datetime.date.today()
    try:
        ctx.dfrom = datetime.date.fromisoformat(q.get(from_key)) if q.get(from_key) else None
    except ValueError:
        ctx.dfrom = None
    return ctx


def _tenant_key(request):
    return getattr(request.user, 'tenant_id', None) or request.user.pk


def _staff(ctx):
    from .models import SalesStaff
    return {s.id: s for s in ctx.scope(SalesStaff.objects.all())}


def _per(carton_qty, items_per_carton):
    return int(carton_qty or items_per_carton or 0)


# ═════════════════════════ position: summary, balance sheet, suppliers, customers ═════════════════════════

def _position_data(ctx):
    upto = ctx.dto
    bal = defaultdict(lambda: Z)
    last_dr, last_cr = {}, {}
    for d, no, acc, det, dr, cr, st in _ledger(ctx, upto=upto):
        bal[acc] += dr - cr
        if dr > 0:
            last_dr[acc] = (d, dr)
        if cr > 0 and not (no or '').startswith('T'):   # a return is not a payment
            last_cr[acc] = (d, cr)

    # Stock in the godown at the purchase rate (the batches), company-wise.
    stock_co = defaultdict(lambda: [Z, Z])
    for b in _batches(ctx):
        a = stock_co[_company(b.product) or '(No company)']
        a[0] += _d(b.cost_price or b.product.cost_price) * b.quantity
        a[1] += _d(b.selling_price or b.product.selling_price) * b.quantity
    stock = sum((v[0] for v in stock_co.values()), Z)
    stock_tp = sum((v[1] for v in stock_co.values()), Z)

    def row(acc, v):
        return {'id': acc.pk, 'acc_id': acc.acc_id, 'name': acc.name, 'amount': _f(v)}

    groups = {k: [] for k in ('cust_rec', 'sup_rec', 'other_rec', 'cash', 'cheque', 'bank', 'other_asset',
                              'cust_pay', 'sup_pay', 'loan', 'other_pay', 'capital')}
    book_stock = Z
    ex = defaultdict(lambda: Z)   # exact totals (the lists only show balances of 50 paisa or more)
    suppliers, customers = [], []
    for acc, b in bal.items():
        code = acc.group.code if acc.group_id else 0
        top = str(code)[:1]
        if acc.supplier_id:
            ld, lc = last_dr.get(acc), last_cr.get(acc)
            if abs(b) >= HALF:
                suppliers.append({'id': acc.pk, 'acc_id': acc.acc_id, 'name': acc.name, 'cell': acc.cell_no or '',
                                  'to_pay': _f(-b) if b < 0 else 0, 'to_receive': _f(b) if b > 0 else 0,
                                  'last_paid': ld[0].isoformat() if ld else None, 'last_paid_amt': _f(ld[1]) if ld else 0,
                                  'last_bill': lc[0].isoformat() if lc else None})
            k = 'sup_pay' if b < 0 else 'sup_rec'
            ex[k] += abs(b)
            if abs(b) >= HALF:
                groups[k].append(row(acc, abs(b)))
            continue
        if code == 1202 or acc.customer_id:
            k = 'cust_rec' if b > 0 else 'cust_pay'
            ex[k] += abs(b)
            if abs(b) >= HALF:
                groups[k].append(row(acc, abs(b)))
            continue
        if abs(b) < HALF:
            continue
        if acc.acc_id == INV_ACC or code == 1201:
            book_stock += b
        elif code == 1204:
            k = 'cash' if acc.acc_id == CASH_ACC else 'cheque' if acc.acc_id == '12040002' else 'bank'
            groups[k].append(row(acc, b)); ex[k] += b
        elif code == 2203:
            groups['loan'].append(row(acc, -b)); ex['loan'] -= b
        elif top == '1':
            k = 'other_rec' if code == 1203 else 'other_asset'
            groups[k].append(row(acc, b)); ex[k] += b
        elif top == '2':
            groups['other_pay'].append(row(acc, -b)); ex['other_pay'] -= b
        elif top == '3':
            groups['capital'].append(row(acc, -b)); ex['capital'] -= b

    # Customers: balance, advance, credit limit and the booker of the last bill.
    from .models import Order
    acc_by_cust = {a.customer_id: a for a in bal if a.customer_id}
    last_staff = {}
    for cid, sid in ctx.scope(Order.objects.filter(tracking_id__startswith='S', customer_id__in=list(acc_by_cust))
                              .exclude(status__in=['CANCELLED', 'REJECTED'])).order_by('created_at').values_list('customer_id', 'staff_id'):
        if sid:
            last_staff[cid] = sid
    names = {k: s.name for k, s in _staff(ctx).items()}
    for cid, acc in acc_by_cust.items():
        b = bal[acc]
        if abs(b) < HALF:
            continue
        lc = last_cr.get(acc)
        customers.append({'id': acc.pk, 'acc_id': acc.acc_id, 'name': acc.name, 'area': acc.area.name if acc.area_id else '',
                          'cell': acc.cell_no or '', 'balance': _f(b), 'limit': _f(acc.credit_limit) if acc.credit_limit else None,
                          'booker': names.get(last_staff.get(cid), ''),
                          'last_paid': lc[0].isoformat() if lc else None, 'last_paid_amt': _f(lc[1]) if lc else 0})

    tot = {k: ex[k] for k in groups}
    assets = [
        {'key': 'stock', 'label': 'Inventory (godown stock at purchase rate)', 'amount': _f(stock), 'rows': [
            {'name': n, 'amount': _f(v[0])} for n, v in sorted(stock_co.items(), key=lambda x: -x[1][0])]},
        {'key': 'cust_rec', 'label': 'Customer Receivable (market credit)', 'amount': _f(tot['cust_rec']), 'count': len(groups['cust_rec'])},
        {'key': 'sup_rec', 'label': 'Supplier Receivable (advance paid)', 'amount': _f(tot['sup_rec']), 'rows': groups['sup_rec']},
        {'key': 'other_rec', 'label': 'Advances & Other Receivables', 'amount': _f(tot['other_rec']), 'rows': groups['other_rec']},
        {'key': 'cash', 'label': 'Cash in Hand (petty cash)', 'amount': _f(tot['cash']), 'rows': groups['cash']},
        {'key': 'cheque', 'label': 'Cheques in Hand', 'amount': _f(tot['cheque']), 'rows': groups['cheque']},
        {'key': 'bank', 'label': 'Bank Accounts', 'amount': _f(tot['bank']), 'rows': groups['bank']},
        {'key': 'other_asset', 'label': 'Other Assets', 'amount': _f(tot['other_asset']), 'rows': groups['other_asset']},
    ]
    liabilities = [
        {'key': 'sup_pay', 'label': 'Supplier Payable (companies)', 'amount': _f(tot['sup_pay']), 'count': len(groups['sup_pay'])},
        {'key': 'cust_pay', 'label': 'Customer Payable (advance received)', 'amount': _f(tot['cust_pay']), 'rows': groups['cust_pay']},
        {'key': 'loan', 'label': 'Bank Loan / Credit Card', 'amount': _f(tot['loan']), 'rows': groups['loan']},
        {'key': 'other_pay', 'label': 'Other Payables (freight etc.)', 'amount': _f(tot['other_pay']), 'rows': groups['other_pay']},
    ]
    assets = [a for a in assets if abs(_d(a['amount'])) >= HALF or a['key'] in ('stock', 'cust_rec', 'cash', 'bank')]
    liabilities = [x for x in liabilities if abs(_d(x['amount'])) >= HALF or x['key'] == 'sup_pay']
    ta = stock + sum((tot[a['key']] for a in assets if a['key'] != 'stock'), Z)
    tl = sum((tot[x['key']] for x in liabilities), Z)
    equity = ta - tl
    capital = tot['capital']
    cash_bank = tot['cash'] + tot['cheque'] + tot['bank'] - tot['loan']
    return {
        'upto': upto.isoformat(),
        'summary': {
            'stock': _f(stock), 'stock_tp': _f(stock_tp), 'receivable': _f(tot['cust_rec']), 'payable': _f(tot['sup_pay']),
            'cash': _f(tot['cash']), 'bank': _f(tot['bank'] + tot['cheque']), 'loan': _f(tot['loan']), 'cash_bank': _f(cash_bank),
            'sup_adv': _f(tot['sup_rec']), 'cust_adv': _f(tot['cust_pay']), 'other_rec': _f(tot['other_rec'] + tot['other_asset']),
            'other_pay': _f(tot['other_pay']), 'worth': _f(equity),
            'suppliers_owed': len(groups['sup_pay']), 'customers_owing': len(groups['cust_rec']), 'companies_in_stock': len(stock_co),
        },
        'balance_sheet': {
            'assets': assets, 'liabilities': liabilities, 'total_assets': _f(ta), 'total_liabilities': _f(tl), 'equity': _f(equity),
            'capital': sorted(groups['capital'], key=lambda r: r['acc_id']), 'capital_total': _f(capital),
            'gain': _f(equity - capital), 'book_stock': _f(book_stock),
        },
        'suppliers': sorted(suppliers, key=lambda r: -(r['to_pay'] or -r['to_receive'])),
        'customers': sorted(customers, key=lambda r: -r['balance']),
    }


@api_view(['GET'])
@permission_classes([permissions.IsAdminUser])
def position(request):
    if not _guard(request):
        return _no()
    ctx = _ctx(request)
    key = f'trade_biz_pos:{_tenant_key(request)}:{ctx.dto}'
    if request.query_params.get('fresh') != '1':
        hit = cache.get(key)
        if hit:
            return Response(hit)
    data = _position_data(ctx)
    cache.set(key, data, 60)
    return Response(data)


# ═════════════════════════ market credit: booker → shop → bills, by company ═════════════════════════

def _credit_data(ctx):
    from .models import OrderItem
    from .trade_dues import customer_dues
    upto = ctx.dto
    dues = customer_dues(ctx.user, upto=upto)
    if ctx.areas:
        dues = {k: v for k, v in dues.items() if v['acc'].area_id in ctx.areas}
    bills = [(d, b) for d in dues.values() for b in d['bills'] if not ctx.dfrom or b['date'] >= ctx.dfrom]

    # Each bill's share by company (by the value of its lines; the last company takes the remainder).
    part = defaultdict(lambda: defaultdict(lambda: Z))
    for oid, cname, pr, q, disc in OrderItem.objects.filter(order_id__in=[b['id'] for _, b in bills]).values_list(
            'order_id', 'product__stock__product__company__name', 'price', 'quantity', 'discount'):
        part[str(oid)][cname or '(No company)'] += _d(pr) * (q or 0) - _d(disc)

    def shares(b):
        p = part.get(b['id'])
        if not p:
            return {'(No company)': b['owed']}
        t = sum(p.values(), Z)
        if t <= 0:
            k = max(p, key=lambda c: p[c])
            return {k: b['owed']}
        out, left = {}, b['owed']
        items = sorted(p.items(), key=lambda x: x[1])
        for i, (c, v) in enumerate(items):
            s = left if i == len(items) - 1 else (b['owed'] * v / t).quantize(CENT)
            out[c] = s
            left -= s
        return out

    staff = _staff(ctx)
    bk = {}

    def booker(sid):
        if sid not in bk:
            s = staff.get(sid)
            bk[sid] = {'id': sid, 'name': s.name if s else '(no booker)', 'cell': s.cell if s else '', 'active': (s.status == 'active') if s else True,
                       'credit': Z, 'late': Z, 'bills': 0, 'buckets': [Z] * 5, 'companies': defaultdict(lambda: Z), 'shops': {}}
        return bk[sid]

    companies = defaultdict(lambda: [Z, defaultdict(lambda: Z)])
    for d, b in bills:
        sh = shares(b)
        if ctx.company_name:
            amt = sh.get(ctx.company_name, Z)
            sh = {ctx.company_name: amt} if amt else {}
        amt = sum(sh.values(), Z)
        if amt < CENT:
            continue
        x = booker(b['staff'])
        age = (upto - b['date']).days
        x['credit'] += amt; x['bills'] += 1; x['buckets'][_bucket(age)] += amt
        if b['late_days'] > 0:
            x['late'] += amt
        for c, v in sh.items():
            x['companies'][c] += v
            companies[c][0] += v; companies[c][1][x['name']] += v
        acc = d['acc']
        s = x['shops'].get(acc.pk)
        if s is None:
            s = x['shops'][acc.pk] = {'id': acc.pk, 'acc_id': acc.acc_id, 'name': acc.name, 'area': acc.area.name if acc.area_id else '',
                                      'cell': acc.cell_no or '', 'balance': _f(d['balance']),
                                      'limit': _f(acc.credit_limit) if acc.credit_limit else None,
                                      'credit': Z, 'late': Z, 'oldest': 0, 'bills': []}
        s['credit'] += amt
        if b['late_days'] > 0:
            s['late'] += amt
        s['oldest'] = max(s['oldest'], age)
        s['bills'].append({'id': b['id'], 'no': b['no'], 'date': b['date'].isoformat(), 'due': b['due'].isoformat(), 'age': age,
                           'late_days': b['late_days'], 'net': _f(b['net']), 'owed': _f(amt),
                           'companies': [{'name': c, 'amount': _f(v)} for c, v in sorted(sh.items(), key=lambda x: -x[1])]})

    # Old balances: owed from before any bill here (legacy / opening) — no booker, no company, no date.
    old = []
    if not (ctx.company or ctx.dfrom):
        for d in dues.values():
            if d['opening'] >= HALF:
                a = d['acc']
                old.append({'id': a.pk, 'acc_id': a.acc_id, 'name': a.name, 'area': a.area.name if a.area_id else '',
                            'cell': a.cell_no or '', 'balance': _f(d['balance']), 'amount': _f(d['opening'])})
    old.sort(key=lambda r: -r['amount'])

    # Last money received from each shop (receipt / cash at sale), for the recovery round.
    from .models import VoucherLine, Order
    from .trade_reports import _vline_date
    acc_pks = {s['id'] for x in bk.values() for s in x['shops'].values()}
    last = {}
    for aid, on, cr in (ctx.scope(VoucherLine.objects.filter(account_id__in=list(acc_pks), credit__gt=0), 'voucher__tenant')
                        .exclude(voucher__chq_status='pending').exclude(voucher__vtype='sale_return')
                        .annotate(on=_vline_date()).filter(on__lte=upto).order_by('on').values_list('account_id', 'on', 'credit')):
        last[aid] = (on, _d(cr))
    cust_acc = {a['acc'].customer_id: a['acc'].pk for a in dues.values() if a['acc'].pk in acc_pks}
    for cid, sd, ca, paid in (ctx.scope(Order.objects.filter(tracking_id__startswith='S', customer_id__in=list(cust_acc), paid_at_sale__gt=0))
                              .exclude(status__in=['CANCELLED', 'REJECTED']).values_list('customer_id', 'sale_date', 'created_at', 'paid_at_sale')):
        on = sd or ca.date()
        aid = cust_acc[cid]
        if on <= upto and (aid not in last or on >= last[aid][0]):
            last[aid] = (on, _d(paid))

    out = []
    for sid in list(staff):   # every booker, also those with nothing owed
        if staff[sid].status == 'active':
            booker(sid)
    for x in bk.values():
        shops = sorted(x['shops'].values(), key=lambda s: -s['credit'])
        for s in shops:
            s['credit'] = _f(s['credit']); s['late'] = _f(s['late'])
            lp = last.get(s['id'])
            s['last_paid'] = lp[0].isoformat() if lp else None
            s['last_paid_amt'] = _f(lp[1]) if lp else 0
            s['bills'].sort(key=lambda b: b['date'])
        out.append({'id': x['id'], 'name': x['name'], 'cell': x['cell'], 'active': x['active'],
                    'credit': _f(x['credit']), 'late': _f(x['late']), 'bills': x['bills'], 'shop_count': len(shops),
                    'buckets': [_f(v) for v in x['buckets']],
                    'companies': [{'name': c, 'amount': _f(v)} for c, v in sorted(x['companies'].items(), key=lambda i: -i[1])],
                    'shops': shops})
    out.sort(key=lambda r: (-r['credit'], r['name'].lower()))
    total = sum((_d(r['credit']) for r in out), Z)
    old_total = sum((_d(r['amount']) for r in old), Z)
    return {
        'upto': upto.isoformat(), 'from': ctx.dfrom.isoformat() if ctx.dfrom else None, 'company': ctx.company_name,
        'bucket_labels': BUCKETS, 'total': _f(total + old_total), 'bills_total': _f(total), 'late': _f(sum((_d(r['late']) for r in out), Z) + old_total),
        'buckets': [_f(sum((_d(r['buckets'][i]) for r in out), Z)) for i in range(5)],
        'bookers': out, 'old': old, 'old_total': _f(old_total),
        'companies': [{'name': c, 'amount': _f(v[0]), 'by_booker': [{'name': n, 'amount': _f(a)} for n, a in sorted(v[1].items(), key=lambda i: -i[1])]}
                      for c, v in sorted(companies.items(), key=lambda i: -i[1][0])],
    }


@api_view(['GET'])
@permission_classes([permissions.IsAdminUser])
def credit(request):
    if not _guard(request):
        return _no()
    return Response(_credit_data(_ctx(request)))


# ═════════════════════════ stock by company ═════════════════════════

@api_view(['GET'])
@permission_classes([permissions.IsAdminUser])
def stock(request):
    if not _guard(request):
        return _no()
    ctx = Ctx(request)
    by_prod = defaultdict(lambda: [0, Z, Z, Z, None])   # qty, cost value, tp value, retail value, nearest expiry
    for b in _batches(ctx):
        a = by_prod[b.product_id]
        a[0] += b.quantity
        a[1] += _d(b.cost_price or b.product.cost_price) * b.quantity
        a[2] += _d(b.selling_price or b.product.selling_price) * b.quantity
        a[3] += _d(b.retail_price or b.product.original_price or b.selling_price or b.product.selling_price) * b.quantity
        if b.expiry_date and (a[4] is None or b.expiry_date < a[4]):
            a[4] = b.expiry_date
    cos = defaultdict(list)
    for p in _products(ctx):
        q, cv, tv, rv, exp = by_prod.get(p.id, [0, Z, Z, Z, None])
        per = _per(p.carton_qty, getattr(p.stock, 'items_per_carton', 0) if p.stock_id else 0)
        cost = (cv / q) if q else _d(p.cost_price)
        tp = (tv / q) if q else _d(p.selling_price)
        cos[_company(p) or '(No company)'].append({
            'id': p.id, 'pid': p.sku or '', 'name': p.product_name, 'per': per if per > 1 else 0, 'qty': q,
            'cost': _f(cost), 'tp': _f(tp), 'cost_value': _f(cv), 'tp_value': _f(tv), 'retail_value': _f(rv),
            'min': int(p.min_count or 0), 'expiry': exp.isoformat() if exp else None})
    out = []
    for name, items in cos.items():
        items.sort(key=lambda i: i['name'].lower())
        inst = [i for i in items if i['qty'] > 0]
        cv = sum((_d(i['cost_value']) for i in inst), Z)
        tv = sum((_d(i['tp_value']) for i in inst), Z)
        out.append({'name': name, 'products': len(items), 'in_stock': len(inst), 'finished': len(items) - len(inst),
                    'low': sum(1 for i in items if 0 < i['qty'] <= i['min']),
                    'units': sum(i['qty'] for i in inst), 'ctn': round(sum(i['qty'] / i['per'] for i in inst if i['per']), 2),
                    'cost_value': _f(cv), 'tp_value': _f(tv), 'margin': _f(tv - cv), 'items': items})
    out.sort(key=lambda c: -_d(c['cost_value']))
    T = lambda k: _f(sum((_d(c[k]) for c in out), Z))
    return Response({'date': datetime.date.today().isoformat(), 'companies': out,
                     'total': {'cost_value': T('cost_value'), 'tp_value': T('tp_value'), 'margin': T('margin'),
                               'units': sum(c['units'] for c in out), 'products': sum(c['in_stock'] for c in out),
                               'low': sum(c['low'] for c in out), 'finished': sum(c['finished'] for c in out)}})


# ═════════════════════════ booker daily sale & profit ═════════════════════════

@api_view(['GET'])
@permission_classes([permissions.IsAdminUser])
def booker_sale(request):
    if not _guard(request):
        return _no()
    from .models import OrderItem, TradeSaleReturn, TradeSaleReturnItem
    ctx = Ctx(request)
    q = request.query_params
    today = datetime.date.today()
    try:
        ctx.dfrom = datetime.date.fromisoformat(q.get('from')) if q.get('from') else today.replace(day=1)
        ctx.dto = datetime.date.fromisoformat(q.get('to')) if q.get('to') else today
    except ValueError:
        ctx.dfrom, ctx.dto = today.replace(day=1), today
    ctx.staff = None
    co = ctx.company_name
    cell = defaultdict(lambda: [Z, Z, Decimal('0'), 0])   # (date, staff) -> sale, profit, ctn, bills

    def lines_of(model, fk, ids):
        out = defaultdict(list)
        for oid, cname, pr, qn, bn, disc, cost, cq, ipc in model.objects.filter(**{f'{fk}__in': ids}).values_list(
                fk, 'product__stock__product__company__name', 'price', 'quantity', 'bonus_quantity', 'discount', 'cost_price',
                'product__carton_qty', 'product__stock__items_per_carton'):
            units = (qn or 0) + (bn or 0)
            per = _per(cq, ipc)
            out[oid].append((cname or '(No company)', _d(pr) * (qn or 0) - _d(disc), _d(cost) * units,
                             (Decimal(units) / per) if per > 1 else Decimal('0')))
        return out

    orders = list(_orders(ctx).only('id', 'staff_id', 'total_amount', 'sale_date', 'created_at'))
    ol = lines_of(OrderItem, 'order_id', [o.id for o in orders])
    for o in orders:
        ls = ol.get(o.id, [])
        allv = sum((l[1] for l in ls), Z)
        mine = [l for l in ls if not co or l[0] == co]
        if co and not mine:
            continue
        val = sum((l[1] for l in mine), Z)
        sale = _d(o.total_amount) * (val / allv) if allv > 0 else (_d(o.total_amount) if not co else val)
        c = cell[(_odate(o), o.staff_id)]
        c[0] += sale; c[1] += sale - sum((l[2] for l in mine), Z); c[2] += sum((l[3] for l in mine), Decimal('0')); c[3] += 1
    rets = list(ctx.scope(TradeSaleReturn.objects.filter(return_date__gte=ctx.dfrom, return_date__lte=ctx.dto)))
    rl = lines_of(TradeSaleReturnItem, 'sale_return_id', [r.id for r in rets])
    for r in rets:
        ls = rl.get(r.id, [])
        allv = sum((l[1] for l in ls), Z)
        mine = [l for l in ls if not co or l[0] == co]
        if co and not mine:
            continue
        net = _d(r.net_amount) - _d(r.less_amount)
        val = sum((l[1] for l in mine), Z)
        amt = net * (val / allv) if allv > 0 else (net if not co else val)
        c = cell[(r.return_date, r.staff_id)]
        c[0] -= amt; c[1] -= amt - sum((l[2] for l in mine), Z); c[2] -= sum((l[3] for l in mine), Decimal('0'))

    staff = _staff(ctx)
    sids = sorted({k[1] for k in cell}, key=lambda s: (staff[s].name.lower() if s in staff else '~'))
    days = []
    d = ctx.dfrom
    while d <= ctx.dto:
        by = {str(s): [_f(cell[(d, s)][0]), _f(cell[(d, s)][1]), round(float(cell[(d, s)][2]), 2), cell[(d, s)][3]]
              for s in sids if (d, s) in cell}
        if by:
            days.append({'date': d.isoformat(), 'by': by,
                         'total': [_f(sum((cell[(d, s)][0] for s in sids if (d, s) in cell), Z)),
                                   _f(sum((cell[(d, s)][1] for s in sids if (d, s) in cell), Z)),
                                   round(float(sum((cell[(d, s)][2] for s in sids if (d, s) in cell), Decimal('0'))), 2),
                                   sum(cell[(d, s)][3] for s in sids if (d, s) in cell)]})
        d += datetime.timedelta(days=1)
    tot = {}
    for s in sids:
        cs = [v for k, v in cell.items() if k[1] == s]
        tot[str(s)] = [_f(sum((v[0] for v in cs), Z)), _f(sum((v[1] for v in cs), Z)), round(float(sum((v[2] for v in cs), Decimal('0'))), 2), sum(v[3] for v in cs)]
    grand = [_f(sum((v[0] for v in cell.values()), Z)), _f(sum((v[1] for v in cell.values()), Z)),
             round(float(sum((v[2] for v in cell.values()), Decimal('0'))), 2), sum(v[3] for v in cell.values())]
    return Response({'from': ctx.dfrom.isoformat(), 'to': ctx.dto.isoformat(), 'company': co,
                     'bookers': [{'id': str(s), 'name': staff[s].name if s in staff else '(no booker)'} for s in sids],
                     'days': days, 'totals': tot, 'grand': grand})
