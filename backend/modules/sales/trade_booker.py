"""Order bookers — the phone app and the office side.

Booker app (the booker's own login; IsBooker):
  GET  trade-booker/me/                       his name, companies, today's visits / orders
  GET  trade-booker/shops/                    the shops of his route (areas), balance, visited today
  GET  trade-booker/products/                 his companies' products: TP, retail, stock
  POST trade-booker/order/                    book an order at a shop (waits for the office)
  POST trade-booker/visit/                    no order / shop closed at a shop
  POST trade-booker/ping/                     his location (every couple of minutes while the app is open)
  GET  trade-booker/orders/?date=             his orders of the day

Office (Trade › Bookers / Booked Orders; admin logins):
  GET  trade-bookers/                         every booker: login, companies, route, today's work, last location
  POST trade-bookers/<id>/setup/              the booker's login (username / password), companies and route
  GET  trade-bookers/<id>/day/?date=          the day: location trail, visits, orders
  GET  trade-booked-orders/?status=&staff=&date_from=&date_to=
  PATCH trade-booked-orders/<id>/             change the lines {items: [{id, qty, bonus, price, discount}]}
  POST trade-booked-orders/<id>/cancel/
  POST trade-booked-orders/<id>/finalize/     make it Trade sale invoice(s) (one per company), as the Sale Invoice does
       {allow_below_cost?, allow_over_limit?, sale_date?}; 409 {confirm} = ask the user, send again with the OK
"""
import datetime
from decimal import Decimal

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import permissions, status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from core.scoping import scope_to_tenant, tenant_id_for
from .models import BookedOrder, BookedOrderItem, BookerPing, BookerVisit, SalesStaff

Z = Decimal('0')
PING_EVERY = 60   # seconds: pings closer together than this are not stored


def _d(v):
    try:
        return Decimal(str(v if v not in (None, '') else 0))
    except Exception:
        return Z


def _f(v):
    return float(round(_d(v), 2))


def _coord(v):
    try:
        x = Decimal(str(v)).quantize(Decimal('0.000001'))
        return x if abs(x) <= 180 else None
    except Exception:
        return None


def _int(v):
    try:
        return max(0, int(float(v)))
    except (TypeError, ValueError):
        return None


def _when(v):
    """A time sent by the phone (ISO); never in the future, never more than 3 days back."""
    now = timezone.now()
    try:
        t = datetime.datetime.fromisoformat(str(v).replace('Z', '+00:00'))
        if timezone.is_naive(t):
            t = timezone.make_aware(t)
    except (TypeError, ValueError):
        return now
    return now if (t > now + datetime.timedelta(minutes=5) or t < now - datetime.timedelta(days=3)) else min(t, now)


class IsBooker(permissions.BasePermission):
    message = 'This login is not an order booker.'

    def has_permission(self, request, view):
        u = request.user
        if not (u and u.is_authenticated) or not hasattr(u, 'pk') or isinstance(getattr(u, 'pk', None), str):
            return False
        st = SalesStaff.objects.filter(user_id=u.pk, status='active').first()
        request.booker = st
        return st is not None


def _shops(st):
    from modules.company.models import LedgerAccount
    qs = LedgerAccount.objects.filter(customer__isnull=False, status='active', tenant_id=st.tenant_id).select_related('area')
    areas = list(st.areas.values_list('id', flat=True))
    if areas:
        qs = qs.filter(area_id__in=areas)
    return qs


def _products(st):
    from modules.products.models import Product
    qs = Product.objects.filter(tenant_id=st.tenant_id).exclude(status__in=['ARCHIVED', 'INACTIVE', 'inactive']) \
        .select_related('stock__product__company')
    cos = list(st.companies.values_list('id', flat=True))
    if cos:
        qs = qs.filter(stock__product__company_id__in=cos)
    return qs


def _day_range(day):
    start = timezone.make_aware(datetime.datetime.combine(day, datetime.time.min))
    return start, start + datetime.timedelta(days=1)


def _today_stats(st, day=None):
    a, b = _day_range(day or timezone.localdate())
    visits = BookerVisit.objects.filter(staff=st, at__gte=a, at__lt=b)
    orders = BookedOrder.objects.filter(staff=st, booked_at__gte=a, booked_at__lt=b).exclude(status='cancelled')
    return {'visits': visits.count(), 'shops': visits.values('account_id').distinct().count(),
            'orders': orders.count(), 'booked': _f(sum((o.total for o in orders), Z)),
            'no_order': visits.filter(kind__in=['no_order', 'closed']).count()}


# ───────────────────────── booker app ─────────────────────────

@api_view(['GET'])
@permission_classes([IsBooker])
def booker_me(request):
    st = request.booker
    return Response({'id': st.id, 'name': st.name, 'cell': st.cell,
                     'companies': [c.name for c in st.companies.all()] or ['All companies'],
                     'areas': [a.name for a in st.areas.all()] or ['All areas'], 'today': _today_stats(st)})


@api_view(['GET'])
@permission_classes([IsBooker])
def booker_shops(request):
    from .trade_dues import customer_dues
    st = request.booker
    shops = list(_shops(st))
    dues = customer_dues(st.tenant or request.user, customer_ids=[a.customer_id for a in shops]) if shops else {}
    a, b = _day_range(timezone.localdate())
    seen = {}
    for acc_id, kind in BookerVisit.objects.filter(staff=st, at__gte=a, at__lt=b).values_list('account_id', 'kind'):
        seen[acc_id] = 'order' if kind == 'order' or seen.get(acc_id) == 'order' else kind
    return Response([{'id': s.id, 'acc_id': s.acc_id, 'name': s.name, 'area': s.area.name if s.area_id else '', 'cell': s.cell_no,
                      'address': s.address, 'balance': _f((dues.get(s.customer_id) or {}).get('balance', 0)),
                      'limit': _f(s.credit_limit) if s.credit_limit else None, 'today': seen.get(s.id, '')}
                     for s in sorted(shops, key=lambda s: ((s.area.name if s.area_id else '~').lower(), s.name.lower()))])


@api_view(['GET'])
@permission_classes([IsBooker])
def booker_products(request):
    st = request.booker
    out = []
    for p in _products(st):
        sp = getattr(getattr(p, 'stock', None), 'product', None)
        out.append({'id': str(p.id), 'pid': p.sku or '', 'name': p.product_name, 'company': sp.company.name if sp and sp.company_id else '',
                    'tp': _f(p.selling_price), 'retail': _f(p.original_price or p.selling_price),
                    'stock': max(0, int(p.total_quantity or 0) - int(p.reserved_quantity or 0)),
                    'carton': int(p.carton_qty or (getattr(p.stock, 'items_per_carton', 0) if p.stock_id else 0) or 0)})
    out.sort(key=lambda x: (x['company'].lower(), x['name'].lower()))
    return Response(out)


def _save_lines(order, rows, prods):
    BookedOrderItem.objects.filter(order=order).delete()
    total = Z
    for r in rows:
        p = prods.get(str(r.get('id')))
        q, b = _int(r.get('qty')) or 0, _int(r.get('bonus')) or 0
        if not p or (q <= 0 and b <= 0):
            continue
        price = _d(r.get('price')) if r.get('price') not in (None, '') else _d(p.selling_price)
        disc = _d(r.get('discount'))
        if r.get('disc_pct') not in (None, ''):
            disc = (price * q * _d(r.get('disc_pct')) / 100).quantize(Decimal('0.01'))
        BookedOrderItem.objects.create(order=order, product=p, quantity=q, bonus_quantity=b, price=price, discount=disc)
        total += price * q - disc
    order.total = total
    order.save(update_fields=['total'])
    return total


@api_view(['POST'])
@permission_classes([IsBooker])
def booker_order(request):
    """{account, items: [{id, qty, bonus, disc_pct?}], lat, lng, accuracy, note, client_ref, at}"""
    st, d = request.booker, request.data
    ref = str(d.get('client_ref') or '')[:40] or None
    if ref:
        old = BookedOrder.objects.filter(client_ref=ref).first()
        if old:   # the phone sent it again (offline sync): already saved
            return Response({'id': old.id, 'total': _f(old.total), 'again': True})
    shop = _shops(st).filter(pk=d.get('account')).first()
    if not shop:
        return Response({'detail': 'That shop is not on your route.'}, status=400)
    rows = d.get('items') or []
    prods = {str(p.pk): p for p in _products(st).filter(pk__in=[r.get('id') for r in rows])}
    if not any(str(r.get('id')) in prods and ((_int(r.get('qty')) or 0) + (_int(r.get('bonus')) or 0)) > 0 for r in rows):
        return Response({'detail': 'Add at least one product.'}, status=400)
    at = _when(d.get('at'))
    lat, lng = _coord(d.get('lat')), _coord(d.get('lng'))
    with transaction.atomic():
        o = BookedOrder.objects.create(staff=st, account=shop, booked_at=at, lat=lat, lng=lng, accuracy=_int(d.get('accuracy')),
                                       note=str(d.get('note') or '')[:255], client_ref=ref, tenant_id=st.tenant_id)
        total = _save_lines(o, rows, prods)
        BookerVisit.objects.create(staff=st, account=shop, kind='order', at=at, lat=lat, lng=lng, accuracy=_int(d.get('accuracy')),
                                   booked_order=o, tenant_id=st.tenant_id, client_ref=f'{ref}-v' if ref else None)
    return Response({'id': o.id, 'total': _f(total)}, status=201)


@api_view(['POST'])
@permission_classes([IsBooker])
def booker_visit(request):
    """{account, kind: no_order|closed|visit, note, lat, lng, accuracy, client_ref, at}"""
    st, d = request.booker, request.data
    ref = str(d.get('client_ref') or '')[:40] or None
    if ref and BookerVisit.objects.filter(client_ref=ref).exists():
        return Response({'again': True})
    shop = _shops(st).filter(pk=d.get('account')).first()
    if not shop:
        return Response({'detail': 'That shop is not on your route.'}, status=400)
    kind = d.get('kind') if d.get('kind') in ('no_order', 'closed', 'visit') else 'visit'
    v = BookerVisit.objects.create(staff=st, account=shop, kind=kind, at=_when(d.get('at')), lat=_coord(d.get('lat')), lng=_coord(d.get('lng')),
                                   accuracy=_int(d.get('accuracy')), note=str(d.get('note') or '')[:255], client_ref=ref, tenant_id=st.tenant_id)
    return Response({'id': v.id}, status=201)


@api_view(['POST'])
@permission_classes([IsBooker])
def booker_ping(request):
    st, d = request.booker, request.data
    lat, lng = _coord(d.get('lat')), _coord(d.get('lng'))
    if lat is None or lng is None:
        return Response({'detail': 'No location.'}, status=400)
    at = _when(d.get('at'))
    last = BookerPing.objects.filter(staff=st).order_by('-at').first()
    if last and abs((at - last.at).total_seconds()) < PING_EVERY:
        return Response({'skipped': True})
    BookerPing.objects.create(staff=st, at=at, lat=lat, lng=lng, accuracy=_int(d.get('accuracy')), battery=_int(d.get('battery')))
    return Response({'ok': True}, status=201)


def _order_out(o):
    return {'id': o.id, 'status': o.status, 'booked_at': o.booked_at, 'total': _f(o.total), 'note': o.note, 'invoices': o.invoices,
            'staff': o.staff.name, 'staff_id': o.staff_id,
            'shop': {'id': o.account_id, 'acc_id': o.account.acc_id, 'name': o.account.name,
                     'area': o.account.area.name if o.account.area_id else ''},
            'lat': _f(o.lat) if o.lat is not None else None, 'lng': _f(o.lng) if o.lng is not None else None,
            'items': [{'id': str(i.product_id), 'pid': i.product.sku or '', 'name': i.product.product_name, 'qty': i.quantity,
                       'bonus': i.bonus_quantity, 'price': _f(i.price), 'discount': _f(i.discount),
                       'net': _f(i.price * i.quantity - i.discount), 'cost': _f(i.product.cost_price),
                       'stock': int(i.product.total_quantity or 0)} for i in o.items.all()]}


@api_view(['GET'])
@permission_classes([IsBooker])
def booker_orders(request):
    st = request.booker
    try:
        day = datetime.date.fromisoformat(request.query_params.get('date') or '')
    except ValueError:
        day = timezone.localdate()
    a, b = _day_range(day)
    qs = BookedOrder.objects.filter(staff=st, booked_at__gte=a, booked_at__lt=b).select_related('staff', 'account__area') \
        .prefetch_related('items__product')
    return Response({'today': _today_stats(st, day), 'orders': [_order_out(o) for o in qs]})


# ───────────────────────── office ─────────────────────────

def _staff_qs(request):
    return scope_to_tenant(request.user, SalesStaff.objects.all(), 'tenant')


@api_view(['GET'])
@permission_classes([permissions.IsAdminUser])
def bookers_list(request):
    out = []
    for st in _staff_qs(request).select_related('user').prefetch_related('companies', 'areas').order_by('name'):
        last = BookerPing.objects.filter(staff=st).order_by('-at').first()
        lv = BookerVisit.objects.filter(staff=st).order_by('-at').first()
        where = max([x for x in (last, lv) if x and x.lat is not None], key=lambda x: x.at, default=None)
        out.append({'id': st.id, 'name': st.name, 'cell': st.cell, 'status': st.status,
                    'login': st.user.username if st.user_id else '', 'companies': [{'id': c.id, 'name': c.name} for c in st.companies.all()],
                    'areas': [{'id': a.id, 'name': a.name} for a in st.areas.all()], 'today': _today_stats(st),
                    'last_seen': where.at if where else None, 'last_lat': _f(where.lat) if where else None, 'last_lng': _f(where.lng) if where else None,
                    'waiting': BookedOrder.objects.filter(staff=st, status='booked').count()})
    return Response({'bookers': out, 'waiting': BookedOrder.objects.filter(staff__in=_staff_qs(request), status='booked').count()})


@api_view(['POST'])
@permission_classes([permissions.IsAdminUser])
def booker_setup(request, pk):
    """{username, password? (new / change), companies: [ids], areas: [ids]}; username '' removes the login."""
    from django.contrib.auth import get_user_model
    from modules.company.models import Area, Company
    st = _staff_qs(request).filter(pk=pk).select_related('user').first()
    if not st:
        return Response({'detail': 'Booker not found.'}, status=404)
    d = request.data
    U = get_user_model()
    uname = str(d.get('username') or '').strip()
    pw = str(d.get('password') or '')
    with transaction.atomic():
        if 'username' in d:
            if not uname:
                if st.user_id:
                    U.objects.filter(pk=st.user_id, is_staff=False).update(is_active=False)
                    st.user = None
            else:
                if U.objects.filter(username__iexact=uname).exclude(pk=st.user_id or 0).exists():
                    return Response({'detail': f'The login name "{uname}" is taken. Choose another.'}, status=400)
                u = st.user
                if u is None:
                    if len(pw) < 6:
                        return Response({'detail': 'Give the booker a password of at least 6 characters.'}, status=400)
                    u = U(username=uname, first_name=st.name[:150], is_staff=False, is_active=True)
                    if hasattr(u, 'tenant_id'):
                        u.tenant_id = st.tenant_id or tenant_id_for(request.user)
                else:
                    if u.is_staff:
                        return Response({'detail': 'That login belongs to the office; give the booker his own.'}, status=400)
                    u.username = uname
                    u.is_active = True
                if pw:
                    if len(pw) < 6:
                        return Response({'detail': 'The password must be at least 6 characters.'}, status=400)
                    u.set_password(pw)
                u.save()
                st.user = u
            st.save(update_fields=['user'])
        if 'companies' in d:
            st.companies.set(scope_to_tenant(request.user, Company.objects.filter(pk__in=d.get('companies') or []), 'tenant'))
        if 'areas' in d:
            st.areas.set(Area.objects.filter(pk__in=d.get('areas') or []))
    return Response({'ok': True, 'login': st.user.username if st.user_id else ''})


@api_view(['GET'])
@permission_classes([permissions.IsAdminUser])
def booker_day(request, pk):
    st = _staff_qs(request).filter(pk=pk).first()
    if not st:
        return Response({'detail': 'Booker not found.'}, status=404)
    try:
        day = datetime.date.fromisoformat(request.query_params.get('date') or '')
    except ValueError:
        day = timezone.localdate()
    a, b = _day_range(day)
    pings = [{'at': p.at, 'lat': _f(p.lat), 'lng': _f(p.lng), 'battery': p.battery}
             for p in BookerPing.objects.filter(staff=st, at__gte=a, at__lt=b).order_by('at')]
    visits = [{'at': v.at, 'kind': v.kind, 'kind_label': v.get_kind_display(), 'note': v.note,
               'shop': {'id': v.account_id, 'acc_id': v.account.acc_id, 'name': v.account.name, 'area': v.account.area.name if v.account.area_id else ''},
               'lat': _f(v.lat) if v.lat is not None else None, 'lng': _f(v.lng) if v.lng is not None else None,
               'order_total': _f(v.booked_order.total) if v.booked_order_id else None}
              for v in BookerVisit.objects.filter(staff=st, at__gte=a, at__lt=b).select_related('account__area', 'booked_order').order_by('at')]
    route = _shops(st).count()
    return Response({'booker': {'id': st.id, 'name': st.name}, 'date': day, 'today': _today_stats(st, day), 'route_shops': route,
                     'pings': pings, 'visits': visits})


def _booked_qs(request):
    return BookedOrder.objects.filter(staff__in=_staff_qs(request)).select_related('staff', 'account__area').prefetch_related('items__product')


@api_view(['GET', 'PATCH'])
@permission_classes([permissions.IsAdminUser])
def booked_orders(request, pk=None):
    if pk is not None:   # PATCH: change the lines
        o = _booked_qs(request).filter(pk=pk).first()
        if not o:
            return Response({'detail': 'Order not found.'}, status=404)
        if o.status != 'booked':
            return Response({'detail': 'Only a booked order can be changed.'}, status=400)
        from modules.products.models import Product
        rows = request.data.get('items') or []
        prods = {str(p.pk): p for p in scope_to_tenant(request.user, Product.objects.filter(pk__in=[r.get('id') for r in rows]), 'tenant')}
        with transaction.atomic():
            _save_lines(o, rows, prods)
        o = _booked_qs(request).get(pk=pk)
        if not o.items.exists():
            return Response({'detail': 'The order has no lines left — cancel it instead.', 'order': _order_out(o)}, status=400)
        return Response(_order_out(o))
    q = request.query_params
    qs = _booked_qs(request)
    show = q.get('status') or 'booked'
    if show != 'all':
        qs = qs.filter(status=show)
    if q.get('staff'):
        qs = qs.filter(staff_id=q['staff'])
    for k, op in (('date_from', 'gte'), ('date_to', 'lte')):
        try:
            if q.get(k):
                qs = qs.filter(**{f'booked_at__date__{op}': datetime.date.fromisoformat(q[k])})
        except ValueError:
            pass
    rows = [_order_out(o) for o in qs.order_by('staff__name', 'booked_at')[:500]]
    return Response({'rows': rows, 'waiting': _booked_qs(request).filter(status='booked').count()})


@api_view(['POST'])
@permission_classes([permissions.IsAdminUser])
def booked_cancel(request, pk):
    n = _booked_qs(request).filter(pk=pk, status='booked').update(status='cancelled')
    return Response({'ok': bool(n)}) if n else Response({'detail': 'Only a booked order can be cancelled.'}, status=400)


@api_view(['POST'])
@permission_classes([permissions.IsAdminUser])
def booked_finalize(request, pk):
    """The booked order becomes Trade sale invoice(s), exactly as the Sale Invoice saves them:
    one per company, stock from the batches by earliest expiry, on the shop's account."""
    from modules.products.models import Product
    from .trade_checks import NeedsConfirm
    from .trade_shop import pick_batches
    from .views import OrderViewSet
    from .vouchers import account_balance
    d = request.data
    try:
        with transaction.atomic():
            o = _booked_qs(request).select_for_update(of=('self',)).filter(pk=pk).first()
            if not o:
                return Response({'detail': 'Order not found.'}, status=404)
            if o.status != 'booked':
                return Response({'detail': f'This order is {o.get_status_display().lower()}.' + (f' Invoices: {o.invoices}.' if o.invoices else '')}, status=409)
            acc = o.account
            if not acc.customer_id:
                return Response({'detail': 'The shop has no customer record.'}, status=400)
            items = []
            for it in o.items.select_related('product'):
                p = Product.objects.select_for_update().get(pk=it.product_id)
                units = (it.quantity or 0) + (it.bonus_quantity or 0)
                # Paid and bonus units come off the batches together, earliest expiry first; the
                # line's discount stays with the first batch.
                left_q, left_b, first = it.quantity or 0, it.bonus_quantity or 0, True
                for b, n in pick_batches(p, units):
                    q = min(n, left_q); bn = n - q
                    left_q -= q; left_b -= bn
                    items.append({'id': str(p.id), 'batch_id': str(b.id) if b else None, 'quantity': q, 'bonus_quantity': bn,
                                  'price': str(it.price), 'discount': str(it.discount if first else 0), 'shelf_discount': 0, 'sale_unit': 'PIECE'})
                    first = False
            try:
                day = datetime.date.fromisoformat(str(d.get('sale_date'))[:10]) if d.get('sale_date') else timezone.localdate()
            except ValueError:
                return Response({'detail': 'Invalid date.'}, status=400)
            view = OrderViewSet(); view.request = request; view.format_kwarg = None; view.action = 'create'
            out = view.save_bill(request, {
                'customer': acc.customer_id, 'customer_name': acc.name, 'shipping_address': acc.address or (acc.area.name if acc.area_id else '-'),
                'phone_number': acc.cell_no or 'N/A', 'notes': f'Booked by {o.staff.name} (booking {o.id})', 'status': 'DELIVERED',
                'payment_method': 'SHOP', 'discount': 0, 'shipping_cost': 0, 'staff': o.staff_id,
                'prev_balance': str(account_balance(acc, request.user)), 'paid': 0, 'card': 0, 'sale_date': str(day),
                'items': items, 'allow_below_cost': bool(d.get('allow_below_cost')), 'allow_over_limit': bool(d.get('allow_over_limit')),
            })
            nos = ', '.join(i['tracking_id'] for i in out['invoices'])
            BookedOrder.objects.filter(pk=o.pk).update(status='finalized', invoices=nos[:120], finalized_at=timezone.now(), finalized_by=request.user)
    except NeedsConfirm as e:
        return Response({'detail': f'Order of {o.account.name}: {e}', 'confirm': e.code}, status=409)
    except ValueError as e:
        return Response({'detail': str(e)}, status=400)
    return Response({'id': o.id, 'invoices': out['invoices']}, status=201)
