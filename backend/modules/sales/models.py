import uuid
import random
import string
from decimal import Decimal
from django.db import models
from django.conf import settings
from django.utils import timezone
from modules.products.models import Product


def _settlement_alert(due_date, remaining):
    """Shared due-date logic used by all settleable transactions.

    Returns (is_overdue, days_overdue, is_due_soon). A transaction is only
    flagged when money is still outstanding (remaining > 0).
    """
    try:
        rem = Decimal(str(remaining or 0))
    except Exception:
        rem = Decimal('0')
    if not due_date or rem <= 0:
        return False, 0, False
    # A freshly-created instance can still hold the raw client string for a
    # DateField (Django only coerces on load from the DB), so normalize it to a
    # date before comparing — otherwise `str < date` raises a TypeError.
    if isinstance(due_date, str):
        from datetime import datetime
        parsed = None
        for fmt in ('%Y-%m-%d', '%d/%m/%Y', '%m/%d/%Y'):
            try:
                parsed = datetime.strptime(due_date.strip()[:10], fmt).date()
                break
            except ValueError:
                continue
        if parsed is None:
            return False, 0, False
        due_date = parsed
    today = timezone.localdate()
    if due_date < today:
        return True, (today - due_date).days, False
    return False, 0, (0 <= (due_date - today).days <= 3)


class Voucher(models.Model):
    """Trade 1.0 accounting voucher (Receipt for now). Lines in VoucherLine."""
    voucher_no = models.CharField(max_length=20, unique=True, db_index=True)
    vtype = models.CharField(max_length=20, default='receipt')
    date = models.DateField()
    staff = models.ForeignKey('sales.SalesStaff', on_delete=models.SET_NULL, null=True, blank=True, related_name='vouchers')
    chq_no = models.CharField(max_length=40, blank=True, default='')
    chq_date = models.DateField(null=True, blank=True)
    bank = models.CharField(max_length=80, blank=True, default='')
    detail = models.CharField(max_length=255, blank=True, default='')
    total = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    # Receipt by cheque: 'pending' until it is cashed — a pending cheque is
    # left out of the ledger and balances (shown in red); 'cashed' counts.
    chq_status = models.CharField(max_length=10, blank=True, default='')
    chq_received = models.DateField(null=True, blank=True)
    # Credit Card Voucher: the card's credit / billing / due dates; paid on = the card bill settled.
    card_credit_date = models.DateField(null=True, blank=True)
    card_bill_date = models.DateField(null=True, blank=True)
    card_due_date = models.DateField(null=True, blank=True)
    card_paid_on = models.DateField(null=True, blank=True)
    # Pending: the day it is due to be cashed (alert from then on). Cashed: the day it was.
    chq_cash_date = models.DateField(null=True, blank=True)
    # Receipt Voucher: the company the money was received for (company reports / recovery).
    company = models.ForeignKey('company.Company', on_delete=models.SET_NULL, null=True, blank=True, related_name='vouchers')
    # Imported from the legacy Trade VoucherDetail (re-import replaces only these).
    legacy = models.BooleanField(default=False)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
                                   related_name='created_vouchers')
    created_at = models.DateTimeField(auto_now_add=True)
    tenant = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True,
                               related_name='tenant_vouchers')

    class Meta:
        db_table = 'trade_vouchers'
        ordering = ['-date', '-id']


class VoucherLine(models.Model):
    voucher = models.ForeignKey(Voucher, on_delete=models.CASCADE, related_name='lines')
    line = models.PositiveIntegerField(default=1)
    account = models.ForeignKey('company.LedgerAccount', on_delete=models.PROTECT, related_name='voucher_lines')
    debit = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    credit = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    # Customer receipts: the part not applied to unpaid invoices (customer credit).
    unallocated = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    detail = models.CharField(max_length=255, blank=True, default='')
    # Opening Assets: a cheque / bank per line.
    chq_no = models.CharField(max_length=40, blank=True, default='')
    bank = models.CharField(max_length=80, blank=True, default='')
    chq_date = models.DateField(null=True, blank=True)
    # Cheque Management: a cheque in Chq Amount (12040002) sent to a bank by this voucher.
    cleared_by = models.ForeignKey('Voucher', on_delete=models.SET_NULL, null=True, blank=True, related_name='cleared_cheques')

    class Meta:
        db_table = 'trade_voucher_lines'
        ordering = ['voucher', 'line']


class InvoiceProfile(models.Model):
    """Proprietor block printed on the Trade 1.0 sale invoice (one per Admin)."""
    tenant = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, null=True, blank=True,
                                  related_name='invoice_profile')
    proprietor = models.CharField(max_length=150, default='Syed Sakhawat & Associates')
    phones = models.CharField(max_length=120, default='03351240190, 03138692190')
    easypaisa = models.CharField(max_length=40, blank=True, default='')
    contact_no = models.CharField(max_length=40, blank=True, default='')
    whatsapp = models.CharField(max_length=40, blank=True, default='')
    acct_no = models.CharField(max_length=60, blank=True, default='')  # company bank account no.
    bank_name = models.CharField(max_length=40, blank=True, default='')   # e.g. UBL
    bank_title = models.CharField(max_length=80, blank=True, default='')  # account title
    easypaisa_name = models.CharField(max_length=80, blank=True, default='')
    # Setup › Distribution Setting: the "SOLE DISTRIBUTORS of …" line on the invoice (blank = the built-in text).
    distribution_detail = models.TextField(blank=True, default='')

    class Meta:
        db_table = 'trade_invoice_profile'

    def as_dict(self):
        return {'proprietor': self.proprietor, 'phones': self.phones, 'easypaisa': self.easypaisa,
                'contact_no': self.contact_no, 'whatsapp': self.whatsapp, 'acct_no': self.acct_no,
                'bank_name': self.bank_name, 'bank_title': self.bank_title, 'easypaisa_name': self.easypaisa_name,
                'distribution_detail': self.distribution_detail}


class SalesStaff(models.Model):
    """Saleman / order-booker (legacy Trade 2.1 Staff table). Not a login user —
    just who booked the sale, chosen on the Sale Invoice."""
    name = models.CharField(max_length=120)
    cell = models.CharField(max_length=40, blank=True, default='')
    cnic = models.CharField(max_length=20, blank=True, default='')
    manager_cell1 = models.CharField(max_length=40, blank=True, default='')
    manager_cell2 = models.CharField(max_length=40, blank=True, default='')
    status = models.CharField(max_length=10, default='active')
    # Legacy StaffID — the "Salesman Code" (1, 2, 3 …); new staff get the next one.
    legacy_id = models.PositiveIntegerField(null=True, blank=True)
    tenant = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True,
        related_name='tenant_sales_staff'
    )
    # Order booker: the login of the booker app, the companies whose products he books
    # (none = all) and his route (the areas of his shops; none = every shop).
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
                                related_name='booker_profile')
    companies = models.ManyToManyField('company.Company', blank=True, related_name='bookers')
    areas = models.ManyToManyField('company.Area', blank=True, related_name='bookers')

    class Meta:
        db_table = 'sales_staff'
        ordering = ['name']

    def __str__(self):
        return self.name


class Order(models.Model):
    STATUS_CHOICES = [
        ('PENDING', 'Pending'),
        ('CONFIRMED', 'Confirmed'),
        ('PROCESSING', 'Processing'),
        ('SHIPPED', 'Shipped'),
        ('DELIVERED', 'Delivered'),
        ('CANCELLED', 'Cancelled'),
        ('REJECTED', 'Rejected'),
        ('CANCEL_REQUESTED', 'Cancel Requested'),
    ]
    PAYMENT_CHOICES = [
        ('COD', 'COD'),
        ('ONLINE', 'Online'),
        ('SHOP', 'Shop'),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, 
        on_delete=models.CASCADE, 
        related_name='orders', 
        null=True, 
        blank=True
    )
    customer = models.ForeignKey(
        'customer.Customer',
        on_delete=models.SET_NULL,
        related_name='orders',
        null=True,
        blank=True
    )
    # Branch (warehouse) this sale was made from. Stamped at POS create time from
    # the selected source warehouse; drives multi-branch data isolation.
    warehouse = models.ForeignKey(
        'inventory.Warehouse',
        on_delete=models.SET_NULL,
        related_name='orders',
        null=True,
        blank=True
    )
    # Staff member who created this sale (POS). Distinct from `user`/`customer`
    # (the buyer); used so a branch admin can see only the sales they made.
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        related_name='created_orders',
        null=True,
        blank=True
    )
    # Owning Admin (tenant) — the per-Admin isolation axis. NULL for storefront /
    # anonymous orders (which stay public/unscoped). See core.scoping.
    tenant = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True,
        related_name='tenant_orders'
    )
    # Rider assigned to deliver this order (managed by admin; drives the rider dashboard).
    delivery_person = models.ForeignKey(
        'delivery.DeliveryPerson',
        on_delete=models.SET_NULL,
        related_name='deliveries',
        null=True,
        blank=True
    )
    tracking_id = models.CharField(max_length=20, unique=True, db_index=True)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='PENDING')
    # The rider tapped "Delivered" but the admin hasn't confirmed yet. This does NOT
    # finalize the order (no stock deduction / payment settlement) — it just flags the
    # order so the rider sees "waiting for response" and the admin knows to confirm.
    rider_reported_delivered = models.BooleanField(default=False)
    # The rider tapped "Cancel" — a request the admin confirms. Nothing is finalized
    # (reservation stays) until the admin actually sets the order to CANCELLED.
    rider_reported_cancelled = models.BooleanField(default=False)
    # The CUSTOMER confirmed they received the order from their account. Like the rider
    # report, this doesn't finalize anything — the admin confirms delivery to settle it.
    customer_reported_delivered = models.BooleanField(default=False)
    # Proof of delivery — the photo the rider takes at the doorstep, plus where/when it
    # was captured. Shown to the admin (active orders + sales history) as verification.
    proof_image = models.ImageField(upload_to='delivery/proofs/', null=True, blank=True)
    proof_lat = models.CharField(max_length=32, blank=True, default='')
    proof_lng = models.CharField(max_length=32, blank=True, default='')
    proof_at = models.DateTimeField(null=True, blank=True)
    payment_method = models.CharField(max_length=20, choices=PAYMENT_CHOICES, default='COD')
    total_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    discount = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    shipping_cost = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    # The payout the branch admin offers the delivery rider for THIS order — set
    # dynamically per order, separate from the customer-facing shipping_cost. Drives
    # the rider's earnings. 0 = no payout (e.g. the branch's own in-house rider).
    delivery_fee = models.DecimalField(max_digits=10, decimal_places=2, default=0)

    # Settlement — supports partial / on-credit sales. amount_paid is the sum of
    # confirmed installments (see payments.TransactionPayment); kept in sync by
    # payments.services.recompute_parent. Existing rows default to fully paid.
    PAYMENT_STATUS_CHOICES = [
        ('UNPAID', 'Unpaid'),
        ('PARTIAL', 'Partially Paid'),
        ('PAID', 'Paid'),
    ]
    amount_paid = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    payment_status = models.CharField(max_length=20, choices=PAYMENT_STATUS_CHOICES, default='PAID')
    due_date = models.DateField(null=True, blank=True)

    # Salesman who booked this sale (desktop POS "Saleman" dropdown). Distinct from
    # created_by (which is always the logged-in staff); lets a shop attribute the
    # sale to a specific salesperson for commission/reporting.
    salesperson = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='salesperson_orders'
    )
    # Optional back-dated sale date (desktop "Sale Date" checkbox). Falls back to
    # created_at for display when unset.
    sale_date = models.DateField(null=True, blank=True)
    # Trade 1.0 Sale Invoice: the saleman (legacy Staff list), and the customer's
    # previous balance + cash paid as they stood when the invoice was made —
    # shown in Sale Records (Pre. Bal / Paid / Balance).
    staff = models.ForeignKey('sales.SalesStaff', on_delete=models.SET_NULL, null=True, blank=True,
                              related_name='orders')
    prev_balance = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    paid_at_sale = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    # Trade 1.0: a bill is saved as one invoice per company. `company` is that
    # invoice's company; `bill_ref` (the first invoice's number) ties the parts of
    # one bill together. Seller / Buyer: free names typed on the invoice.
    company = models.ForeignKey('company.Company', on_delete=models.SET_NULL, null=True, blank=True, related_name='sale_orders')
    bill_ref = models.CharField(max_length=20, blank=True, default='', db_index=True)
    seller_name = models.CharField(max_length=150, blank=True, default='')
    buyer_name = models.CharField(max_length=150, blank=True, default='')
    # A shop (online) order confirmed in Trade › Online Orders: the Trade sale invoice(s)
    # it became (e.g. "S26000913, S26000914"). Such an order never moves stock or money itself.
    trade_invoices = models.CharField(max_length=120, blank=True, default='')

    # Shipping info
    shipping_address = models.TextField()
    phone_number = models.CharField(max_length=20)
    customer_name = models.CharField(max_length=100)
    notes = models.TextField(null=True, blank=True)
    
    # Timestamps
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    delivered_at = models.DateTimeField(null=True, blank=True)
    is_reserved = models.BooleanField(default=False)

    # WhatsApp Integration
    whatsapp_number = models.CharField(max_length=20, null=True, blank=True)
    whatsapp_sent = models.BooleanField(default=False)
    whatsapp_status = models.CharField(max_length=20, default='PENDING', choices=[
        ('PENDING', 'Pending'),
        ('SENT', 'Sent'),
        ('FAILED', 'Failed')
    ])
    whatsapp_sent_at = models.DateTimeField(null=True, blank=True)

    @property
    def remaining_amount(self):
        # total_amount may be a float (POS accumulator) while amount_paid is a
        # Decimal — coerce both so the subtraction never raises.
        return Decimal(str(self.total_amount or 0)) - Decimal(str(self.amount_paid or 0))

    @property
    def is_overdue(self):
        return _settlement_alert(self.due_date, self.remaining_amount)[0]

    @property
    def days_overdue(self):
        return _settlement_alert(self.due_date, self.remaining_amount)[1]

    @property
    def is_due_soon(self):
        return _settlement_alert(self.due_date, self.remaining_amount)[2]

    def save(self, *args, **kwargs):
        if not self.tracking_id:
            # Generate a new unique numeric tracking ID
            try:
                # Find the maximum numeric ID currently in use
                tids = Order.objects.values_list('tracking_id', flat=True)
                numeric_ids = [int(tid) for tid in tids if str(tid).isdigit()]
                
                next_id = max(numeric_ids) + 1 if numeric_ids else 10001
                
                # Double-check for collisions (important for data integrity)
                while Order.objects.filter(tracking_id=str(next_id)).exists():
                    next_id += 1
                
                self.tracking_id = str(next_id)
            except Exception:
                # Absolute fallback: Timestamp + Randomness
                import time, random
                self.tracking_id = str(int(time.time()))[-7:] + str(random.randint(10, 99))
                
        super().save(*args, **kwargs)

    @staticmethod
    def next_sale_invoice_no(on_date=None):
        """Next Trade 1.0 sale invoice number: 'S' + 2-digit year + 6-digit
        sequence, e.g. S26000912. The sequence restarts each year."""
        import datetime
        prefix = f"S{(on_date or datetime.date.today()).year % 100:02d}"
        last = 0
        for tid in Order.objects.filter(tracking_id__startswith=prefix).values_list('tracking_id', flat=True):
            tail = tid[len(prefix):]
            if tail.isdigit():
                last = max(last, int(tail))
        return f"{prefix}{last + 1:06d}"

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f"Order {self.tracking_id} - {self.customer_name}"

class OrderItem(models.Model):
    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name='items')
    product = models.ForeignKey(Product, on_delete=models.SET_NULL, null=True)
    quantity = models.PositiveIntegerField(default=1)
    # Free bonus units given with this line (desktop "Bon(U)"). Leave stock but are
    # not charged for.
    bonus_quantity = models.PositiveIntegerField(default=0)
    price = models.DecimalField(max_digits=10, decimal_places=2)      # Snapshotted selling price / "Unit TP"
    # Per-line discount AMOUNT (desktop "Disc.Amt"); the % is a UI convenience.
    discount = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    # Part of `discount` that is the shop's Shelf Rate (Trade 1.0 Sale Invoice);
    # the rest is the Special Discount. `discount` stays the line's full deduction.
    shelf_discount = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    # How the line was entered: PIECE (packs + loose pieces) or CARTON.
    sale_unit = models.CharField(max_length=10, blank=True, default='')
    cost_price = models.DecimalField(max_digits=10, decimal_places=2, default=0)  # Snapshotted purchase cost
    # Stock batch the units were taken from (Trade 1.0 Sale Invoice picks a batch by
    # expiry). Its quantity is drawn down on a DELIVERED sale.
    batch = models.ForeignKey('products.ProductBatch', on_delete=models.SET_NULL,
                              null=True, blank=True, related_name='order_items')
    expiry_date = models.DateField(null=True, blank=True)

    @property
    def line_net(self):
        """Charged amount for this line: qty × price − line discount (bonus is free)."""
        return (Decimal(str(self.price or 0)) * self.quantity) - Decimal(str(self.discount or 0))

    @property
    def received_units(self):
        """Physical units that leave stock: paid quantity + free bonus."""
        return (self.quantity or 0) + (self.bonus_quantity or 0)

    @property
    def profit(self):
        # Profit is on the charged amount (net of line discount), over cost of all
        # physical units shipped (paid + bonus).
        return self.line_net - (Decimal(str(self.cost_price or 0)) * self.received_units)

    def __str__(self):
        product_name = self.product.product_name if self.product else "Deleted Product"
        return f"{self.quantity} x {product_name}"

class CustomerBoughtProduct(models.Model):
    """Dedicated table for customer purchased products (Order Products) - Work in Real."""
    customer = models.ForeignKey('customer.Customer', on_delete=models.CASCADE, related_name='bought_items', null=True, blank=True)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='customer_bought_items', null=True, blank=True)
    product = models.ForeignKey(Product, on_delete=models.CASCADE)
    order = models.ForeignKey(Order, on_delete=models.CASCADE)
    quantity = models.PositiveIntegerField()
    price = models.DecimalField(max_digits=10, decimal_places=2)
    purchased_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name_plural = "Customer Bought Products"
        ordering = ['-purchased_at']

    def __str__(self):
        return f"{self.customer_name} bought {self.product.product_name}"

    @property
    def customer_name(self):
        return self.customer.name if self.customer else (self.user.username if self.user else "Unknown")


class PurchaseOrder(models.Model):
    STATUS_CHOICES = [
        ('PENDING', 'Pending'),
        ('PROCESSING', 'Processing'),
        ('SHIPPED', 'In Transit'),
        ('DELIVERED', 'Delivered'),
        ('RECEIVED', 'Received'),
        ('RETURNED', 'Purchase Return'),   # Trade 1.0 Purchase Return (R-numbered)
        ('CANCELLED', 'Cancelled'),
    ]

    purchase_number = models.CharField(max_length=20, unique=True)
    supplier = models.ForeignKey('supplier.Supplier', on_delete=models.SET_NULL, null=True, blank=True, related_name='purchase_orders')
    reference_number = models.CharField(max_length=50, null=True, blank=True)
    
    warehouse = models.ForeignKey('inventory.Warehouse', on_delete=models.SET_NULL, null=True, blank=True)
    
    total_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    shipping_cost = models.DecimalField(max_digits=10, decimal_places=2, default=0)  # "Freight"
    fare_amount = models.DecimalField(max_digits=10, decimal_places=2, default=0)    # "Fare" (local)
    goods_amount = models.DecimalField(max_digits=10, decimal_places=2, default=0)   # "Goods" (goods charges)
    tax_amount = models.DecimalField(max_digits=10, decimal_places=2, default=0)      # "Extra Tax Amt"
    # Extra flat discount given by the supplier on the whole bill ("Extra Disc").
    extra_discount = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    # Staff member who handled/booked this purchase (desktop "Staff" dropdown).
    staff = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='handled_purchase_orders'
    )
    # Trade 1.0 Purchase: one purchase per company (see Order.company / bill_ref),
    # free Seller / Buyer names, and the part paid with a company credit card —
    # card_acc is the card's account (credited); the card tax is kept for the
    # Credit Card Profit & Loss, not posted.
    company = models.ForeignKey('company.Company', on_delete=models.SET_NULL, null=True, blank=True, related_name='purchase_orders')
    bill_ref = models.CharField(max_length=20, blank=True, default='', db_index=True)
    seller_name = models.CharField(max_length=150, blank=True, default='')
    buyer_name = models.CharField(max_length=150, blank=True, default='')
    card_acc = models.ForeignKey('company.LedgerAccount', on_delete=models.PROTECT, null=True, blank=True, related_name='card_purchases')
    card_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    card_tax_pct = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    card_tax = models.DecimalField(max_digits=12, decimal_places=2, default=0)

    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='PENDING')
    is_inventory_synced = models.BooleanField(default=False)
    payment_status = models.CharField(max_length=20, choices=[
        ('UNPAID', 'Unpaid'),
        ('PARTIAL', 'Partially Paid'),
        ('PAID', 'Paid'),
    ], default='UNPAID')
    payment_method = models.CharField(max_length=30, choices=[
        ('CASH', 'Cash'),
        ('BANK_TRANSFER', 'Bank Transfer'),
        ('ONLINE', 'Online Payment'),
        ('CHEQUE', 'Cheque'),
        ('CREDIT', 'Credit'),
    ], default='CASH')
    
    order_date = models.DateTimeField(auto_now_add=True)
    expected_delivery_date = models.DateField(null=True, blank=True)
    # Payment deadline for settling this purchase with the supplier.
    due_date = models.DateField(null=True, blank=True)
    notes = models.TextField(null=True, blank=True)

    # The admin/user who created this purchase order (shown to the supplier as "From").
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL,
        null=True, blank=True, related_name='created_purchase_orders'
    )
    # Owning Admin (tenant) — per-Admin isolation axis.
    tenant = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True,
        related_name='tenant_purchase_orders'
    )

    # Payment Details
    paid_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    payment_date = models.DateField(null=True, blank=True)
    payment_notes = models.TextField(null=True, blank=True)
    payment_slip = models.FileField(upload_to='payment_slips/', null=True, blank=True)
    transaction_id = models.CharField(max_length=100, null=True, blank=True)
    payment_confirmed = models.BooleanField(default=False)
    
    updated_at = models.DateTimeField(auto_now=True)

    @property
    def remaining_amount(self):
        return Decimal(str(self.total_amount or 0)) - Decimal(str(self.paid_amount or 0))

    @property
    def is_overdue(self):
        return _settlement_alert(self.due_date, self.remaining_amount)[0]

    @property
    def days_overdue(self):
        return _settlement_alert(self.due_date, self.remaining_amount)[1]

    @property
    def is_due_soon(self):
        return _settlement_alert(self.due_date, self.remaining_amount)[2]

    def save(self, *args, **kwargs):
        if not self.purchase_number:
            last_po = PurchaseOrder.objects.order_by('-order_date').first()
            if last_po and last_po.purchase_number and last_po.purchase_number.isdigit():
                self.purchase_number = str(int(last_po.purchase_number) + 1)
            else:
                self.purchase_number = "50001"
        super().save(*args, **kwargs)

    class Meta:
        db_table = 'purchase_orders'
        ordering = ['-order_date']

    def __str__(self):
        return f"PO {self.purchase_number} - {self.supplier.username}"


class PurchaseOrderItem(models.Model):
    PACKAGING_CHOICES = [
        ('SINGLE', 'Single Units'),
        ('CARTON', 'Carton Pack'),
    ]

    purchase_order = models.ForeignKey(PurchaseOrder, on_delete=models.CASCADE, related_name='items')
    product = models.ForeignKey('products.SupplierProduct', on_delete=models.SET_NULL, null=True)
    
    packaging_type = models.CharField(max_length=10, choices=PACKAGING_CHOICES, default='SINGLE')
    items_per_carton = models.PositiveIntegerField(default=1) # If carton, how many pieces inside?
    
    quantity = models.PositiveIntegerField(default=1) # Number of cartons or items
    # Free bonus units received on top of the paid quantity ("Bonus (U)").
    bonus_quantity = models.PositiveIntegerField(default=0)
    price = models.DecimalField(max_digits=10, decimal_places=2) # Cost Price / "Pur.Rate"
    selling_price = models.DecimalField(max_digits=10, decimal_places=2, default=0) # Planned "Sale Rate"
    retail_rate = models.DecimalField(max_digits=10, decimal_places=2, default=0)   # "Retail.Rate"
    # Batch expiry for this received lot ("Exp Date").
    expiry_date = models.DateField(null=True, blank=True)

    weight = models.CharField(max_length=50, null=True, blank=True)
    size = models.CharField(max_length=50, null=True, blank=True)

    @property
    def total_units(self):
        """Paid units (excludes free bonus) — the basis for costing/subtotal."""
        if self.packaging_type == 'CARTON':
            return self.quantity * self.items_per_carton
        return self.quantity

    @property
    def received_units(self):
        """Units that actually enter stock: paid units + free bonus units."""
        return self.total_units + (self.bonus_quantity or 0)

    @property
    def profit_percent(self):
        """Margin over cost: (sale − cost) / cost × 100."""
        cost = float(self.price or 0)
        if cost <= 0:
            return 0.0
        return round((float(self.selling_price or 0) - cost) / cost * 100, 2)

    def __str__(self):
        return f"{self.quantity} x {self.product.name if self.product else 'Deleted'}"


class PurchaseReturn(models.Model):
    STATUS_CHOICES = [
        ('WAITING_FOR_SUPPLIER', 'Waiting for Supplier Response'),
        ('ACCEPTED', 'Accepted'),
        ('REJECTED', 'Rejected'),
        ('CANCELLED', 'Cancelled'),
    ]

    return_number = models.CharField(max_length=20, unique=True, db_index=True)
    supplier = models.ForeignKey('supplier.Supplier', on_delete=models.CASCADE, related_name='returns')
    # Owning Admin (tenant) — per-Admin isolation axis.
    tenant = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True,
        related_name='tenant_purchase_returns'
    )
    purchase_order = models.ForeignKey(PurchaseOrder, on_delete=models.SET_NULL, null=True, blank=True, related_name='returns')
    
    status = models.CharField(max_length=30, choices=STATUS_CHOICES, default='WAITING_FOR_SUPPLIER')
    reason = models.TextField(null=True, blank=True)
    return_date = models.DateField()

    total_refund_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)

    # Refund settlement — supplier owes this money back. refund_status is kept in
    # sync from confirmed installments by payments.services.recompute_parent.
    REFUND_STATUS_CHOICES = [
        ('PENDING', 'Pending'),
        ('PAID', 'Settled'),
    ]
    REFUND_METHOD_CHOICES = [
        ('cash', 'Cash'),
        ('bank_transfer', 'Bank Transfer'),
        ('cheque', 'Cheque'),
        ('online', 'Online'),
        ('wallet', 'Mobile Wallet'),
        ('credit_note', 'Credit Note'),
        ('other', 'Other'),
    ]
    refund_status = models.CharField(max_length=10, choices=REFUND_STATUS_CHOICES, default='PENDING')
    refund_method = models.CharField(max_length=20, choices=REFUND_METHOD_CHOICES, blank=True, default='')
    due_date = models.DateField(null=True, blank=True)
    settled_at = models.DateTimeField(null=True, blank=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    @property
    def refund_remaining(self):
        return 0 if self.refund_status == 'PAID' else (self.total_refund_amount or 0)

    @property
    def is_overdue(self):
        return _settlement_alert(self.due_date, self.refund_remaining)[0]

    @property
    def days_overdue(self):
        return _settlement_alert(self.due_date, self.refund_remaining)[1]

    @property
    def is_due_soon(self):
        return _settlement_alert(self.due_date, self.refund_remaining)[2]

    def save(self, *args, **kwargs):
        if not self.return_number:
            last = PurchaseReturn.objects.order_by('-created_at').first()
            if last and last.return_number and last.return_number.startswith('PR-'):
                try:
                    num = int(last.return_number.split('-')[1])
                    self.return_number = f"PR-{num + 1}"
                except:
                    self.return_number = f"PR-{random.randint(100000, 999999)}"
            else:
                self.return_number = f"PR-70001"
        super().save(*args, **kwargs)

    class Meta:
        db_table = 'purchase_returns'
        ordering = ['-created_at']

    def __str__(self):
        return f"Return {self.return_number} - {self.status}"


class PurchaseReturnItem(models.Model):
    purchase_return = models.ForeignKey(PurchaseReturn, on_delete=models.CASCADE, related_name='items')
    product = models.ForeignKey('products.SupplierProduct', on_delete=models.SET_NULL, null=True)
    
    quantity = models.PositiveIntegerField(default=1)
    refund_price = models.DecimalField(max_digits=10, decimal_places=2)

    def __str__(self):
        return f"{self.quantity} x {self.product.name if self.product else 'Deleted'}"


class SaleReturn(models.Model):
    STATUS_CHOICES = [
        ('PENDING', 'Pending Approval'),
        ('ACCEPTED', 'Accepted'),
        ('REJECTED', 'Rejected'),
    ]

    return_number = models.CharField(max_length=20, unique=True, db_index=True)
    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name='sale_returns')
    
    # Identify who is returning
    customer = models.ForeignKey('customer.Customer', on_delete=models.SET_NULL, null=True, blank=True)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True)
    # Owning Admin (tenant) — per-Admin isolation axis. NULL for storefront returns.
    tenant = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True,
        related_name='tenant_sale_returns'
    )

    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='PENDING')
    reason = models.TextField()
    notes = models.TextField(null=True, blank=True)

    # Refund settlement — money we owe the customer back. refund_status is kept
    # in sync from confirmed installments by payments.services.recompute_parent.
    REFUND_STATUS_CHOICES = [
        ('PENDING', 'Pending'),
        ('PAID', 'Refunded'),
    ]
    REFUND_METHOD_CHOICES = [
        ('cash', 'Cash'),
        ('bank_transfer', 'Bank Transfer'),
        ('cheque', 'Cheque'),
        ('online', 'Online'),
        ('wallet', 'Mobile Wallet'),
        ('credit_note', 'Store Credit'),
        ('other', 'Other'),
    ]
    refund_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    refund_status = models.CharField(max_length=10, choices=REFUND_STATUS_CHOICES, default='PENDING')
    refund_method = models.CharField(max_length=20, choices=REFUND_METHOD_CHOICES, blank=True, default='')
    due_date = models.DateField(null=True, blank=True)
    settled_at = models.DateTimeField(null=True, blank=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    @property
    def items_total(self):
        return sum(
            (Decimal(str(i.price or 0)) * Decimal(str(i.quantity or 0)))
            for i in self.items.all()
        )

    @property
    def refund_remaining(self):
        if self.refund_status == 'PAID':
            return 0
        return (self.refund_amount or 0) or self.items_total

    @property
    def is_overdue(self):
        return _settlement_alert(self.due_date, self.refund_remaining)[0]

    @property
    def days_overdue(self):
        return _settlement_alert(self.due_date, self.refund_remaining)[1]

    @property
    def is_due_soon(self):
        return _settlement_alert(self.due_date, self.refund_remaining)[2]

    def save(self, *args, **kwargs):
        if not self.return_number:
            last = SaleReturn.objects.order_by('-created_at').first()
            if last and last.return_number and last.return_number.startswith('SR-'):
                try:
                    num = int(last.return_number.split('-')[1])
                    self.return_number = f"SR-{num + 1}"
                except:
                    self.return_number = f"SR-{random.randint(100000, 999999)}"
            else:
                self.return_number = f"SR-80001"
        super().save(*args, **kwargs)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f"Return {self.return_number} - {self.order.tracking_id}"


class SaleReturnItem(models.Model):
    sale_return = models.ForeignKey(SaleReturn, on_delete=models.CASCADE, related_name='items')
    product = models.ForeignKey('products.Product', on_delete=models.CASCADE)
    quantity = models.PositiveIntegerField()
    # Snapshotted price at return time if needed
    price = models.DecimalField(max_digits=10, decimal_places=2)

    def __str__(self):
        return f"{self.quantity} x {self.product.product_name}"


class TradeSaleReturn(models.Model):
    """Trade 1.0 sale return (legacy T-series, e.g. T26000197): a whole invoice
    ('complete') or chosen lines from the customer's sales ('random'). Returned
    units go back into stock and the value is credited to the customer:
    credit = net_amount - less_amount - cash_returned. 'legacy' rows are the
    imported Trade 2.1 history and do not touch stock or balances."""
    KIND_CHOICES = [('complete', 'Complete Bill'), ('random', 'Random'), ('legacy', 'Legacy')]

    return_no = models.CharField(max_length=20, unique=True, db_index=True)
    kind = models.CharField(max_length=10, choices=KIND_CHOICES, default='random')
    customer = models.ForeignKey('customer.Customer', on_delete=models.SET_NULL, null=True, blank=True,
                                 related_name='trade_returns')
    customer_name = models.CharField(max_length=150, blank=True, default='')
    order = models.ForeignKey(Order, on_delete=models.SET_NULL, null=True, blank=True,
                              related_name='trade_returns')
    staff = models.ForeignKey(SalesStaff, on_delete=models.SET_NULL, null=True, blank=True,
                              related_name='trade_returns')
    return_date = models.DateField()
    gross = models.DecimalField(max_digits=12, decimal_places=2, default=0)          # Sale Amount
    discount = models.DecimalField(max_digits=12, decimal_places=2, default=0)       # Disc. Amount (special + shelf)
    shelf_discount = models.DecimalField(max_digits=12, decimal_places=2, default=0) # Shelf Rate part of discount
    net_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)     # Net Sale Amount
    bonus_value = models.DecimalField(max_digits=12, decimal_places=2, default=0)    # Amt.Bonus (at cost)
    less_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)    # deducted from the credit
    cash_returned = models.DecimalField(max_digits=12, decimal_places=2, default=0)  # Return Amt / Amount Return
    prev_balance = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    notes = models.TextField(blank=True, default='')
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
                                   related_name='created_trade_returns')
    tenant = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True,
        related_name='tenant_trade_returns'
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'trade_sale_returns'
        ordering = ['-return_date', '-created_at']

    @property
    def credit(self):
        """What this return takes off the customer's balance."""
        return (self.net_amount or 0) - (self.less_amount or 0) - (self.cash_returned or 0)

    @staticmethod
    def next_return_no(on_date=None):
        """'T' + 2-digit year + 6-digit sequence, continuing the legacy series."""
        import datetime
        prefix = f"T{(on_date or datetime.date.today()).year % 100:02d}"
        last = 0
        for no in TradeSaleReturn.objects.filter(return_no__startswith=prefix).values_list('return_no', flat=True):
            tail = no[len(prefix):]
            if tail.isdigit():
                last = max(last, int(tail))
        return f"{prefix}{last + 1:06d}"

    def __str__(self):
        return f"Return {self.return_no} - {self.customer_name}"


class TradeSaleReturnItem(models.Model):
    sale_return = models.ForeignKey(TradeSaleReturn, on_delete=models.CASCADE, related_name='items')
    order_item = models.ForeignKey(OrderItem, on_delete=models.SET_NULL, null=True, blank=True,
                                   related_name='trade_return_items')
    product = models.ForeignKey('products.Product', on_delete=models.SET_NULL, null=True, blank=True)
    batch = models.ForeignKey('products.ProductBatch', on_delete=models.SET_NULL, null=True, blank=True)
    expiry_date = models.DateField(null=True, blank=True)
    quantity = models.PositiveIntegerField(default=0)
    bonus_quantity = models.PositiveIntegerField(default=0)
    price = models.DecimalField(max_digits=10, decimal_places=2, default=0)       # TP
    retail = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    disc_pct = models.DecimalField(max_digits=6, decimal_places=2, default=0)
    discount = models.DecimalField(max_digits=10, decimal_places=2, default=0)    # Dis.Amt (special + shelf)
    shelf_discount = models.DecimalField(max_digits=10, decimal_places=2, default=0)  # Shelf Rate part
    cost_price = models.DecimalField(max_digits=10, decimal_places=2, default=0)

    class Meta:
        db_table = 'trade_sale_return_items'


class DamageStock(models.Model):
    """Trade 1.0 Damage Stock (Add) / Un-Damage Stock (Less) invoice.
    add  (D-numbered): units leave saleable stock into damaged stock; voucher
         Demage Inventory debit / Inventory credit at purchase rate.
    less (U-numbered): damaged units go back into stock; the reverse voucher."""
    KINDS = [('add', 'Damage Stock (Add)'), ('less', 'Damage Stock (Less)'),
             ('oadd', 'Opening Stock (Add)'), ('oles', 'Opening Stock (Less)'),
             ('sexc', 'Stock Access (Excess)'), ('ssho', 'Stock Short')]
    number = models.CharField(max_length=20, unique=True, db_index=True)
    kind = models.CharField(max_length=4, choices=KINDS)
    date = models.DateField()
    staff = models.ForeignKey(SalesStaff, on_delete=models.SET_NULL, null=True, blank=True, related_name='damage_stocks')
    bill_no = models.CharField(max_length=50, blank=True, default='')
    legacy = models.BooleanField(default=False)   # imported from the legacy OpStockDem tables
    total = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    voucher = models.ForeignKey(Voucher, on_delete=models.SET_NULL, null=True, blank=True, related_name='damage_stocks')
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
                                   related_name='created_damage_stocks')
    created_at = models.DateTimeField(auto_now_add=True)
    tenant = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True,
                               related_name='tenant_damage_stocks')

    class Meta:
        db_table = 'trade_damage_stock'
        ordering = ['-date', '-id']


class DamageStockItem(models.Model):
    damage = models.ForeignKey(DamageStock, on_delete=models.CASCADE, related_name='items')
    line = models.PositiveIntegerField(default=1)
    product = models.ForeignKey('products.Product', on_delete=models.PROTECT, related_name='damage_items')
    batch = models.ForeignKey('products.ProductBatch', on_delete=models.SET_NULL, null=True, blank=True, related_name='damage_items')
    expiry_date = models.DateField(null=True, blank=True)
    qty = models.IntegerField(default=0)   # pieces
    pur_rate = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    sale_rate = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    retail_rate = models.DecimalField(max_digits=12, decimal_places=2, default=0)

    class Meta:
        db_table = 'trade_damage_stock_items'
        ordering = ['line']


class FinancialYear(models.Model):
    """Trade 1.0 Financial Year (legacy FinancialYear): S.No, title, from / to
    date and status — one year is Active at a time."""
    sno = models.PositiveIntegerField()
    title = models.CharField(max_length=40)
    from_date = models.DateField()
    to_date = models.DateField()
    status = models.CharField(max_length=10, default='active')
    tenant = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True,
                               related_name='tenant_financial_years')

    class Meta:
        db_table = 'trade_financial_years'
        ordering = ['sno']


class TradePermission(models.Model):
    """Trade 1.0 User Permissions: the rights given to one login ("purchase.save" …).
    No row = full access (see trade_perms)."""
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='trade_permission')
    perms = models.JSONField(default=list, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'trade_user_permissions'


class TradeCard(models.Model):
    """Trade 1.0 Credit Card (Add Credit Card): a card held by a saleman (the
    card that receives a customer's card payment), a customer (the card that
    pays) or the company. `tax_pct` is the bank's tax on what is paid with it —
    kept in the Credit Card Report for later calculation, never charged to
    the customer."""
    HOLDERS = [('saleman', 'Saleman'), ('customer', 'Customer'), ('company', 'Company')]
    holder_type = models.CharField(max_length=10, choices=HOLDERS, default='saleman')
    staff = models.ForeignKey('sales.SalesStaff', on_delete=models.PROTECT, null=True, blank=True, related_name='cards')
    customer_acc = models.ForeignKey('company.LedgerAccount', on_delete=models.PROTECT, null=True, blank=True, related_name='cards')
    holder_name = models.CharField(max_length=150, blank=True, default='')
    bank = models.CharField(max_length=80, blank=True, default='')
    card_no = models.CharField(max_length=30, blank=True, default='')
    tax_pct = models.DecimalField(max_digits=5, decimal_places=2, default=Decimal('1.5'))
    notes = models.CharField(max_length=255, blank=True, default='')
    status = models.CharField(max_length=10, default='active')
    # Company card's monthly bill: made on bill_day, to be paid by due_day (days of the
    # month; a due day before the bill day is in the next month). Bills count from bills_from.
    bill_day = models.PositiveSmallIntegerField(null=True, blank=True)
    due_day = models.PositiveSmallIntegerField(null=True, blank=True)
    bills_from = models.DateField(null=True, blank=True)
    tenant = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True,
                               related_name='tenant_trade_cards')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'trade_card_list'
        ordering = ['holder_type', 'holder_name', 'id']


class CardBill(models.Model):
    """One monthly bill of a company card — marked paid when it is paid."""
    card = models.ForeignKey(TradeCard, on_delete=models.CASCADE, related_name='bills')
    bill_date = models.DateField()
    due_date = models.DateField()
    amount = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    paid_on = models.DateField(null=True, blank=True)
    note = models.CharField(max_length=255, blank=True, default='')
    tenant = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True,
                               related_name='tenant_card_bills')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'trade_card_bills'
        ordering = ['bill_date', 'id']
        unique_together = [('card', 'bill_date')]


class CardPayment(models.Model):
    """A customer paying by card (at the sale, or later): the customer is
    credited the full amount — Credit Cards (12040009) Dr / Customer Cr — and the
    card tax is only recorded here, for the Credit Card Report."""
    order = models.ForeignKey('sales.Order', on_delete=models.SET_NULL, null=True, blank=True, related_name='card_payments')
    # One voucher can hold several customers' card payments (the Credit Card Voucher).
    voucher = models.ForeignKey(Voucher, on_delete=models.CASCADE, related_name='card_payments')
    date = models.DateField()
    customer_acc = models.ForeignKey('company.LedgerAccount', on_delete=models.PROTECT, related_name='card_payments')
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    receiver_card = models.ForeignKey(TradeCard, on_delete=models.PROTECT, null=True, blank=True, related_name='received_payments')
    # Credit Card Voucher: the account the money is received in (a credit card account).
    receiver_acc = models.ForeignKey('company.LedgerAccount', on_delete=models.PROTECT, null=True, blank=True, related_name='card_receipts')
    payer_card = models.ForeignKey(TradeCard, on_delete=models.PROTECT, null=True, blank=True, related_name='paid_payments')
    tax_pct = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    tax_amount = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    staff = models.ForeignKey('sales.SalesStaff', on_delete=models.SET_NULL, null=True, blank=True, related_name='card_payments')
    note = models.CharField(max_length=255, blank=True, default='')
    tenant = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True,
                               related_name='tenant_card_payments')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'trade_card_payments'
        ordering = ['date', 'id']


class Partner(models.Model):
    """Trade 1.0 Partnership: one partner of the business. Their capital is their
    capital account (Equity › Parters Capital 3101); profit and loss is shared by
    `share_pct` when set, else in proportion to the capital invested — counted
    only for the days they were partners in the period."""
    name = models.CharField(max_length=150)
    father_name = models.CharField(max_length=150, blank=True, default='')
    cnic = models.CharField(max_length=20, blank=True, default='')
    phone = models.CharField(max_length=40, blank=True, default='')
    address = models.CharField(max_length=255, blank=True, default='')
    joining_date = models.DateField()
    leaving_date = models.DateField(null=True, blank=True)
    # partner: shares the profit by capital (kept profit adds to it), or by an agreed share.
    # investor: gets `share_pct` % a year of the money invested (paid before the partners share).
    kind = models.CharField(max_length=10, default='partner')
    # Partner: agreed share of profit / loss (empty = by capital). Investor: return % a year.
    share_pct = models.DecimalField(max_digits=6, decimal_places=3, null=True, blank=True)
    # Investor: the return % changed from a date on — [{"from": "2025-01-01", "pct": "18"}];
    # share_pct is the rate from joining until the first change.
    rates = models.JSONField(default=list, blank=True)
    account = models.ForeignKey('company.LedgerAccount', on_delete=models.PROTECT, related_name='partners')
    notes = models.CharField(max_length=255, blank=True, default='')
    status = models.CharField(max_length=10, default='active')
    tenant = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True,
                               related_name='tenant_partners')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'trade_partners'
        ordering = ['joining_date', 'id']


class PartnerEntry(models.Model):
    """Money in or out of a partner's capital, posted as a voucher:
    invest     Bank Dr / Partner capital Cr
    withdraw   Partner capital Dr / Bank Cr   (capital taken back)
    drawing    Partner capital Dr / Bank Cr   (personal drawings against profit)"""
    KINDS = [('invest', 'Investment'), ('withdraw', 'Capital withdrawn'), ('drawing', 'Drawings')]
    partner = models.ForeignKey(Partner, on_delete=models.PROTECT, related_name='entries')
    kind = models.CharField(max_length=10, choices=KINDS)
    voucher = models.OneToOneField(Voucher, on_delete=models.CASCADE, related_name='partner_entry')
    date = models.DateField()
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    bank = models.ForeignKey('company.LedgerAccount', on_delete=models.PROTECT, related_name='partner_entries_bank')
    note = models.CharField(max_length=255, blank=True, default='')
    tenant = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True,
                               related_name='tenant_partner_entries')

    class Meta:
        db_table = 'trade_partner_entries'
        ordering = ['date', 'id']


class ProfitDistribution(models.Model):
    """Profit (or loss) of a period shared among the partners and posted:
    Retain Earning Dr / each partner's capital Cr (a loss the other way)."""
    date_from = models.DateField()
    date_to = models.DateField()
    net_profit = models.DecimalField(max_digits=14, decimal_places=2)
    basis = models.CharField(max_length=10, default='capital')
    lines = models.JSONField(default=list)     # [{partner, name, weight_pct, amount, capital, days}]
    voucher = models.OneToOneField(Voucher, on_delete=models.CASCADE, related_name='profit_distribution')
    note = models.CharField(max_length=255, blank=True, default='')
    tenant = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True,
                               related_name='tenant_profit_distributions')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'trade_profit_distributions'
        ordering = ['-date_to', '-id']


class DonationType(models.Model):
    """Trade 1.0 Donation types: Zakat 2.5 %, Khums 5 %, Sadqa … — `pct` is the
    usual rate (empty: an amount is entered each time)."""
    name = models.CharField(max_length=60)
    pct = models.DecimalField(max_digits=6, decimal_places=3, null=True, blank=True)
    status = models.CharField(max_length=10, default='active')
    sno = models.PositiveIntegerField(default=0)
    tenant = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True,
                               related_name='tenant_donation_types')

    class Meta:
        db_table = 'trade_donation_types'
        ordering = ['sno', 'id']


class Donation(models.Model):
    """A donation given on behalf of a partner, taken from that partner's
    profit / capital: Partner capital Dr / Cash-Bank Cr (like drawings).
    basis: 'profit' (pct of the profit shared to them From–To), 'capital'
    (pct of their capital on the date) or 'amount' (entered)."""
    partner = models.ForeignKey(Partner, on_delete=models.PROTECT, related_name='donations')
    dtype = models.ForeignKey(DonationType, on_delete=models.PROTECT, related_name='donations')
    voucher = models.OneToOneField(Voucher, on_delete=models.CASCADE, related_name='donation')
    date = models.DateField()
    basis = models.CharField(max_length=10, default='profit')
    date_from = models.DateField(null=True, blank=True)
    date_to = models.DateField(null=True, blank=True)
    pct = models.DecimalField(max_digits=6, decimal_places=3, null=True, blank=True)
    base_amount = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    bank = models.ForeignKey('company.LedgerAccount', on_delete=models.PROTECT, related_name='donations_paid')
    paid_to = models.CharField(max_length=150, blank=True, default='')
    note = models.CharField(max_length=255, blank=True, default='')
    tenant = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True,
                               related_name='tenant_donations')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'trade_donations'
        ordering = ['-date', '-id']



# ───────────────────────── Order booker app ─────────────────────────
# The booker goes shop to shop with the phone app: books orders (they wait here until the
# office finalises them into Trade sale invoices), marks shops with no order / closed, and
# the app sends his location while it is open.

class BookedOrder(models.Model):
    STATUS = [('booked', 'Booked'), ('finalized', 'Finalized'), ('cancelled', 'Cancelled')]
    staff = models.ForeignKey(SalesStaff, on_delete=models.PROTECT, related_name='booked_orders')
    account = models.ForeignKey('company.LedgerAccount', on_delete=models.PROTECT, related_name='booked_orders')
    status = models.CharField(max_length=12, choices=STATUS, default='booked', db_index=True)
    booked_at = models.DateTimeField(default=timezone.now, db_index=True)   # on the phone (an order made offline keeps its time)
    lat = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    lng = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    accuracy = models.PositiveIntegerField(null=True, blank=True)            # metres
    note = models.CharField(max_length=255, blank=True, default='')
    total = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    invoices = models.CharField(max_length=120, blank=True, default='')      # the S-invoices it became
    client_ref = models.CharField(max_length=40, unique=True, null=True, blank=True)   # sent twice (offline sync) = saved once
    finalized_at = models.DateTimeField(null=True, blank=True)
    finalized_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    tenant = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'trade_booked_orders'
        ordering = ['-booked_at']


class BookedOrderItem(models.Model):
    order = models.ForeignKey(BookedOrder, on_delete=models.CASCADE, related_name='items')
    product = models.ForeignKey(Product, on_delete=models.PROTECT)
    quantity = models.PositiveIntegerField(default=0)
    bonus_quantity = models.PositiveIntegerField(default=0)
    price = models.DecimalField(max_digits=10, decimal_places=2, default=0)       # TP
    discount = models.DecimalField(max_digits=10, decimal_places=2, default=0)    # amount on the line

    class Meta:
        db_table = 'trade_booked_order_items'


class BookerVisit(models.Model):
    KINDS = [('order', 'Order booked'), ('no_order', 'No order'), ('closed', 'Shop closed'), ('visit', 'Visited')]
    staff = models.ForeignKey(SalesStaff, on_delete=models.CASCADE, related_name='visits')
    account = models.ForeignKey('company.LedgerAccount', on_delete=models.CASCADE, related_name='booker_visits')
    kind = models.CharField(max_length=10, choices=KINDS, default='visit')
    at = models.DateTimeField(default=timezone.now, db_index=True)
    lat = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    lng = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    accuracy = models.PositiveIntegerField(null=True, blank=True)
    note = models.CharField(max_length=255, blank=True, default='')
    booked_order = models.ForeignKey(BookedOrder, on_delete=models.SET_NULL, null=True, blank=True, related_name='visits')
    client_ref = models.CharField(max_length=40, unique=True, null=True, blank=True)
    tenant = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True, related_name='+')

    class Meta:
        db_table = 'trade_booker_visits'
        ordering = ['at']


class BookerPing(models.Model):
    """The booker's location, sent by the app every couple of minutes while it is open."""
    staff = models.ForeignKey(SalesStaff, on_delete=models.CASCADE, related_name='pings')
    at = models.DateTimeField(default=timezone.now, db_index=True)
    lat = models.DecimalField(max_digits=9, decimal_places=6)
    lng = models.DecimalField(max_digits=9, decimal_places=6)
    accuracy = models.PositiveIntegerField(null=True, blank=True)
    battery = models.PositiveSmallIntegerField(null=True, blank=True)

    class Meta:
        db_table = 'trade_booker_pings'
        ordering = ['at']
