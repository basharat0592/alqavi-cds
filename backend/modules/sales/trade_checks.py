"""Checks made when a sale bill is saved (Sale Invoice, finalising booked / shop orders):
  * an item sold below its purchase rate (a loss on the line), and
  * the customer's balance going over their credit limit (Chart of Account › Credit Limit).
Neither blocks the sale: the screen shows the message and saves again once the user
confirms (allow_below_cost / allow_over_limit in the body)."""
from decimal import Decimal

Z = Decimal('0')


class NeedsConfirm(ValueError):
    def __init__(self, code, msg):
        super().__init__(msg)
        self.code = code


def _d(v):
    try:
        return Decimal(str(v if v not in (None, '') else 0))
    except Exception:
        return Z


def _fmt(v):
    return f'{v:,.0f}'


def below_cost_lines(items, prods):
    """[(product name, sold at per piece, cost per piece)] for lines sold under the purchase rate."""
    out = []
    for i in items:
        p = prods.get(str(i.get('id')))
        q = int(i.get('quantity') or 0)
        cost = _d(getattr(p, 'cost_price', 0))
        if not p or q <= 0 or cost <= 0:
            continue
        net_each = (_d(i.get('price')) * q - _d(i.get('discount'))) / q
        if net_each + Decimal('0.005') < cost:
            out.append((p.product_name, net_each, cost))
    return out


def over_limit(user, customer_id, adds):
    """(limit, balance now, balance after) when the bill takes the customer over the limit, else None."""
    if not customer_id:
        return None
    from modules.company.models import LedgerAccount
    acc = LedgerAccount.objects.filter(customer_id=customer_id).only('credit_limit').first()
    limit = _d(acc.credit_limit) if acc else Z
    if limit <= 0:
        return None
    from .trade_dues import customer_dues
    d = customer_dues(user, customer_ids=[customer_id]).get(customer_id) or customer_dues(user, customer_ids=[str(customer_id)]).get(str(customer_id))
    now = d['balance'] if d else Z
    after = now + adds
    return (limit, now, after) if after > limit + Decimal('0.005') else None


def check_bill(user, d, items, prods, total, paid):
    if not d.get('allow_below_cost'):
        low = below_cost_lines(items, prods)
        if low:
            names = '; '.join(f'{n} at {_fmt(s)} (cost {_fmt(c)})' for n, s, c in low[:6]) + (' …' if len(low) > 6 else '')
            raise NeedsConfirm('below_cost', f'{len(low)} item(s) are sold below the purchase rate (a loss): {names}. Save anyway?')
    if not d.get('allow_over_limit'):
        o = over_limit(user, d.get('customer'), total - paid)
        if o:
            limit, now, after = o
            raise NeedsConfirm('over_limit', f'This bill takes the customer over the credit limit: limit {_fmt(limit)}, '
                                             f'balance now {_fmt(now)}, after this bill {_fmt(after)} ({_fmt(after - limit)} over). Save anyway?')
