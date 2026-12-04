from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views import (
    OrderViewSet, PurchaseViewSet, SupplierDashboardViewSet,
    PurchaseReturnViewSet, SaleReturnViewSet, track_order_by_id
)
from .trade_returns import TradeSaleReturnViewSet
from .vouchers import VoucherViewSet
from .trade_purchases import TradePurchaseViewSet, TradePurchaseOrderViewSet, TradePurchaseReturnViewSet
from .trade_cards import TradeCardViewSet
from .trade_partners import TradePartnershipViewSet
from .trade_donations import TradeDonationViewSet
from .trade_masters import TradeStaffViewSet, TradeCategoryViewSet, TradeDamageViewSet, TradeAreaViewSet, TradeAccountGroupViewSet, TradeFinancialYearViewSet, TradeOpeningStockViewSet, TradeOpeningVoucherViewSet, TradeCashShortExcessViewSet, TradeBankViewSet, TradePurchaseInvoiceView, TradeGeneralVoucherViewSet, TradeForwardPLViewSet
from .invoice_share import public_invoice
from .trade_perms import my_permissions, permission_users, permission_user
from .trade_reports import report_catalog, report_run
from .trade_dues import late_bills
from .trade_closing import dashboard_figures
from . import trade_business as tbz
from . import trade_booker as tb
from .reports import (
    report_by_area, report_by_user, report_statements, report_returns_summary,
    report_delivery, report_ledger,
)

router = DefaultRouter()
router.register(r'orders', OrderViewSet, basename='order')
router.register(r'returns', SaleReturnViewSet, basename='sale-return')
router.register(r'trade-returns', TradeSaleReturnViewSet, basename='trade-return')
router.register(r'vouchers', VoucherViewSet, basename='voucher')
router.register(r'trade-purchases', TradePurchaseViewSet, basename='trade-purchase')
router.register(r'trade-purchase-orders', TradePurchaseOrderViewSet, basename='trade-purchase-order')
router.register(r'trade-purchase-returns', TradePurchaseReturnViewSet, basename='trade-purchase-return')
router.register(r'trade-account-groups', TradeAccountGroupViewSet, basename='trade-account-group')
router.register(r'trade-financial-years', TradeFinancialYearViewSet, basename='trade-financial-year')
router.register(r'trade-opening-stock', TradeOpeningStockViewSet, basename='trade-opening-stock')
router.register(r'trade-opening-vouchers', TradeOpeningVoucherViewSet, basename='trade-opening-voucher')
router.register(r'trade-cash-short-excess', TradeCashShortExcessViewSet, basename='trade-cash-short-excess')
router.register(r'trade-bank', TradeBankViewSet, basename='trade-bank')
router.register(r'trade-cards', TradeCardViewSet, basename='trade-card')
router.register(r'trade-partners', TradePartnershipViewSet, basename='trade-partner')
router.register(r'trade-donations', TradeDonationViewSet, basename='trade-donation')
router.register(r'trade-purchase-invoice', TradePurchaseInvoiceView, basename='trade-purchase-invoice')
router.register(r'trade-general-vouchers', TradeGeneralVoucherViewSet, basename='trade-general-voucher')
router.register(r'trade-forward-pl', TradeForwardPLViewSet, basename='trade-forward-pl')
router.register(r'trade-areas', TradeAreaViewSet, basename='trade-area')
router.register(r'trade-staff', TradeStaffViewSet, basename='trade-staff')
router.register(r'trade-categories', TradeCategoryViewSet, basename='trade-category')
router.register(r'trade-damage', TradeDamageViewSet, basename='trade-damage')
router.register(r'purchases', PurchaseViewSet, basename='purchase')
from .trade_shop import OnlineOrderViewSet
router.register(r'trade-online-orders', OnlineOrderViewSet, basename='trade-online-orders')
router.register(r'purchase-returns', PurchaseReturnViewSet, basename='purchase-return')
router.register(r'supplier/dashboard', SupplierDashboardViewSet, basename='supplier-dashboard')

urlpatterns = [
    # Grouped analytics
    path('public-invoice/<str:token>/', public_invoice, name='public-invoice'),
    path('trade-permissions/me/', my_permissions, name='trade-permissions-me'),
    path('trade-reports/catalog/', report_catalog, name='trade-report-catalog'),
    path('trade-reports/run/', report_run, name='trade-report-run'),
    path('trade-reports/dashboard/', dashboard_figures, name='trade-report-dashboard'),
    path('trade-business/position/', tbz.position),
    path('trade-business/credit/', tbz.credit),
    path('trade-business/stock/', tbz.stock),
    path('trade-business/booker-sale/', tbz.booker_sale),
    # Order booker app (the booker's login) and the office side
    path('trade-booker/me/', tb.booker_me),
    path('trade-booker/shops/', tb.booker_shops),
    path('trade-booker/products/', tb.booker_products),
    path('trade-booker/order/', tb.booker_order),
    path('trade-booker/visit/', tb.booker_visit),
    path('trade-booker/ping/', tb.booker_ping),
    path('trade-booker/orders/', tb.booker_orders),
    path('trade-bookers/', tb.bookers_list),
    path('trade-bookers/<int:pk>/setup/', tb.booker_setup),
    path('trade-bookers/<int:pk>/day/', tb.booker_day),
    path('trade-booked-orders/', tb.booked_orders),
    path('trade-booked-orders/<int:pk>/', tb.booked_orders),
    path('trade-booked-orders/<int:pk>/cancel/', tb.booked_cancel),
    path('trade-booked-orders/<int:pk>/finalize/', tb.booked_finalize),
    path('trade-dues/late-bills/', late_bills, name='trade-late-bills'),
    path('trade-permissions/users/', permission_users, name='trade-permission-users'),
    path('trade-permissions/users/<int:user_id>/', permission_user, name='trade-permission-user'),
    path('reports/by-area/', report_by_area, name='report-by-area'),
    path('reports/by-user/', report_by_user, name='report-by-user'),
    path('reports/statements/', report_statements, name='report-statements'),
    path('reports/ledger/', report_ledger, name='report-ledger'),
    path('reports/returns-summary/', report_returns_summary, name='report-returns-summary'),
    path('reports/delivery/', report_delivery, name='report-delivery'),

    path('', include(router.urls)),
    # Customer-facing order tracking by ID
    path('track/<str:tracking_id>/', track_order_by_id, name='track-order'),
]
