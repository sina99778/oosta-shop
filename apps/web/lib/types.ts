import type { ProductVariant } from "./product-variant";
// Shared API response types for the storefront.

export type ProductType = "ACCOUNT" | "LICENSE" | "GIFTCARD";
export type Availability = "LOCAL_STOCK" | "SUPPLIER_STOCK" | "ON_REQUEST" | "OUT_OF_STOCK";
export type IndicativePrice = { amount: number; currency: "IRR"; expiresAt: string };

export type Category = {
  id: string;
  name: string;
  slug: string;
  productCount: number;
};

export type CategoryRef = { id: string; name: string; slug: string };

export type ProductSummary = {
  id: string;
  name: string;
  slug: string;
  image: string | null;
  hasImage: boolean;
  imageVersion?: string;
  updatedAt?: string;
  type: ProductType;
  category: CategoryRef;
  quoteRequired?: boolean;
  priceFrom: number | null;
  indicativePriceFrom?: IndicativePrice | null;
  supplierStockUnconfirmed?: boolean;
  priceDelivery?: "AUTOMATIC" | "MANUAL" | "INQUIRY" | null;
  priceNeedsCard?: boolean;
  pricePlanId?: string | null;
  priceDurationDays?: number | null;
  originalPriceFrom: number | null;
  discountPercent: number;
  currency: string;
  availableStock: number;
  availability?: Availability;
  inStock: boolean;
  onlineCheckoutAvailable?: boolean;
  lowStock: boolean;
  isFeatured: boolean;
  ratingAverage: number;
  ratingCount: number;
  soldCount?: number;
};

export type PlanDetail = {
  equivalentOffer?: string;
  sellerTerms?: import("./product-variant").SellerTerms;
  id: string;
  label: string;
  durationDays: number | null;
  sortOrder?: number;
  activationTerms?: string | null;
  supplierInquiryOnly?: boolean;
  supplierCheckoutEligible?: boolean;
  supplierEmailRequired?: boolean;
  variant?: ProductVariant | null;
  source?: "INTERNAL" | "SUPPLIER";
  quoteRequired?: boolean;
  indicativePrice?: IndicativePrice | null;
  supplierStockUnconfirmed?: boolean;
  price: number;
  salePrice: number | null;
  effectivePrice: number;
  onSale: boolean;
  discountPercent: number;
  currency: string;
  availableStock: number;
  availability?: Availability;
  inStock: boolean;
};

export type SpecRow = { label: string; value: string };

export type ProductReview = {
  id: string;
  rating: number;
  comment: string | null;
  userName: string;
  createdAt: string;
};

export type ProductDetail = ProductSummary & {
  shortDescription: string | null;
  description: string;
  metaTitle: string | null;
  metaDescription: string | null;
  specs: SpecRow[];
  galleryImageIds: string[];
  plans: PlanDetail[];
  rating: { average: number; count: number };
  reviews: ProductReview[];
  related: ProductSummary[];
};

// Admin review moderation
export type AdminReview = {
  id: string;
  rating: number;
  comment: string | null;
  status: "PENDING" | "APPROVED" | "REJECTED";
  createdAt: string;
  user: { name: string; email: string | null; phone: string | null };
  product: { name: string; slug: string };
};

export type AdminReviewList = {
  items: AdminReview[];
  pendingCount: number;
  pagination: Pagination;
};

// Support tickets
export type TicketStatus = "OPEN" | "ANSWERED" | "CLOSED";
export type TicketAttachmentInfo = { name: string | null; mime: string; size: number };
export type TicketMessage = {
  id: string;
  body: string;
  isStaff: boolean;
  createdAt: string;
  attachment?: TicketAttachmentInfo | null;
};
export type TicketOrderRef = {
  id: string;
  createdAt: string;
  totalAmount: number;
  currency: string;
  paymentStatus: string;
};
export type TicketListItem = {
  id: string;
  subject: string;
  status: TicketStatus;
  orderId?: string | null;
  messageCount: number;
  lastMessage: string;
  updatedAt: string;
};
export type TicketDetail = {
  id: string;
  subject: string;
  status: TicketStatus;
  createdAt: string;
  updatedAt: string;
  order?: TicketOrderRef | null;
  messages: TicketMessage[];
};
type TicketUser = { id: string; name: string; email: string | null; phone: string | null };
export type AdminTicketListItem = {
  id: string;
  subject: string;
  status: TicketStatus;
  messageCount: number;
  updatedAt: string;
  user: TicketUser | null;
  guestEmail: string | null;
};
export type AdminTicketList = {
  items: AdminTicketListItem[];
  openCount: number;
  pagination: Pagination;
};
export type AdminTicketDetail = TicketDetail & {
  user: TicketUser | null;
  guestEmail: string | null;
  customer?: { memberSince: string; orderCount: number } | null;
};

// Blog
export type BlogPostSummary = {
  id: string;
  slug: string;
  title: string;
  excerpt: string | null;
  hasCover: boolean;
  coverAlt?: string | null;
  tag?: string | null;
  readingMinutes?: number;
  publishedAt: string | null;
  updatedAt?: string;
};
export type BlogLinkedProduct = { id: string; slug: string; name: string; type: ProductType };
export type BlogPostDetail = BlogPostSummary & {
  content: string;
  related?: BlogPostSummary[];
  products?: BlogLinkedProduct[];
};
export type AdminBlogPost = {
  id: string;
  slug: string;
  title: string;
  status: "DRAFT" | "PUBLISHED";
  hasCover: boolean;
  publishedAt: string | null;
  createdAt: string;
};
export type AdminBlogPostDetail = {
  id: string;
  slug: string;
  title: string;
  excerpt: string | null;
  content: string;
  status: "DRAFT" | "PUBLISHED";
  hasCover: boolean;
  coverAlt?: string | null;
  tag?: string | null;
  publishedAt: string | null;
};

export type AdminQueues = {
  receiptsPending: number;
  ticketsOpen: number;
  topupsPending: number;
  invoicesAction: number;
  reviewsPending: number;
};

// Admin sales dashboard
export type AdminStats = {
  currency: string;
  revenueTotal: number;
  revenue30: number;
  paidOrders: number;
  totalOrders: number;
  pendingReview: number;
  customers: number;
  actionQueues?: AdminQueues;
  paymentBreakdown30?: { provider: string; count: number; revenueIrr: number }[];
  salesByDay: { day: string; count: number; revenue: number }[];
  topProducts: { id: string; name: string; unitsSold: number }[];
  lowStock: { id: string; name: string; stock: number }[];
  recentOrders: {
    id: string;
    totalAmount: number;
    currency: string;
    paymentStatus: string;
    itemCount: number;
    createdAt: string;
    user: { name: string; email: string | null; phone: string | null };
  }[];
};

export type Pagination = { page: number; pageSize: number; total: number; totalPages: number };
export type Paginated<T> = { items: T[]; pagination: Pagination };

export type OrderSummary = {
  id: string;
  totalAmount: number;
  currency: string;
  paymentStatus: string;
  itemCount: number;
  firstProductName?: string | null;
  createdAt: string;
  paidAt: string | null;
};

// GET /orders: one newest-first page plus counts across every order of the account.
export type OrderHistoryPage = {
  orders: OrderSummary[];
  nextCursor: string | null;
  statusCounts: Record<string, number>;
};

export type WelcomeGift = {
  redeemed?: boolean;
  code: string;
  percent: number;
  state: "AVAILABLE" | "RESERVED" | "USED";
};

export type Credential = {
  id: string;
  type: ProductType;
  accountEmail: string | null;
  accountPassword: string | null;
  licenseKey: string | null;
  giftCardCode: string | null;
  deliveryInstructions?: string | null;
  deliveryGuide?: string | null;
};

export type OrderItemDetail = {
  id: string;
  product: { id: string; name: string; slug: string; type: ProductType };
  plan: {
    id: string;
    label: string;
    sellerTerms?: import("./product-variant").SellerTerms;
    variant?: ProductVariant | null;
    durationDays?: number | null;
  };
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  refundedAmount?: number;
  customerEmail?: string | null;
  deliveryStatus?: "DELIVERED" | "REFUNDED" | "PENDING_FULFILLMENT" | "PENDING";
  credentials: Credential[];
  renewal: { estimatedEndAt: string; daysRemaining: number; planId: string | null } | null;
};

export type CardInfo = { number: string; holder: string; bank: string };

export type ReceiptInfo = {
  id: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  reference: string | null;
  reviewerNote: string | null;
  createdAt: string;
  reviewedAt: string | null;
};

export type OrderDetail = {
  refunds?: { amountIrr: number; destination: "WALLET" | "CARD" | "GATEWAY"; itemIds: string[]; createdAt: string }[];
  cartPayment?: { expiresAt: string; remainingMs: number } | null;
  manualSupplier?: { expiresAt: string; remainingMs: number; deliveryHours: number | null } | null;
  isSupplierQa?: boolean;
  supplierQaKind?: "API_TEST" | "REAL_STOCK" | null;
  id: string;
  totalAmount: number;
  currency: string;
  paymentStatus: string;
  paymentProvider: string | null;
  paymentRefId: string | null;
  createdAt: string;
  paidAt: string | null;
  items: OrderItemDetail[];
  receipts: ReceiptInfo[];
  cardToCard: CardInfo | null;
  bluInvoice?: {
    baseAmount: number;
    discount: number;
    expiresAt: string;
    expired: boolean;
    remainingMs: number;
    qaOnly?: boolean;
    stockHeld?: boolean;
    privateStockQa?: boolean;
    supplierCheckout?: boolean;
  } | null;
};

export type PaymentMethod = "online" | "digipay" | "paystar" | "snapppay" | "card_to_card" | "wallet";

export type PaymentConfig = {
  online: boolean;
  digipay?: boolean;
  paystar?: boolean;
  snapppay?: boolean;
  cardToCard: boolean;
  card: CardInfo | null;
};

export type CreateOrderResponse = {
  order: { id: string; totalAmount: number; currency: string; paymentStatus: string };
  payment?: { authority: string; redirectUrl: string };
  cardToCard?: CardInfo & { amount: number; currency: string };
};

// Admin receipt review (queue + history)
export type AdminOrderRefund = {
  id: string;
  amountIrr: number;
  destination: "WALLET" | "CARD" | "GATEWAY";
  reference: string | null;
  reason: string;
  itemIds: string[];
  createdAt: string;
  actor: { id: string; name: string | null } | null;
};

export type AdminRefundReportItem = {
  id: string;
  amountIrr: number;
  destination: "WALLET" | "CARD" | "GATEWAY";
  reference: string | null;
  reason: string;
  itemCount: number;
  createdAt: string;
  order: { id: string; totalAmount: number; paymentProvider: string | null; paymentStatus: string };
  user: { id: string; name: string; email: string | null; phone: string | null };
  actor: { id: string; name: string | null } | null;
};

export type AdminRefundReport = Paginated<AdminRefundReportItem> & {
  totals: { walletIrr: number; cardIrr: number; gatewayIrr: number };
};

export type AdminOrderDetail = {
  refunds?: AdminOrderRefund[];
  adminNote?: string | null;
  adminCancelReason?: string | null;
  cartExpiresAt?: string | null;
  id: string;
  totalAmount: number;
  currency: string;
  paymentStatus: string;
  paymentProvider: string | null;
  paymentRefId: string | null;
  user: { name: string; email: string | null; phone: string | null };
  createdAt: string;
  paidAt: string | null;
  items: {
    id: string;
    product: { name: string };
    plan: { label: string };
    quantity: number;
    lineTotal: number;
    fulfilledCount: number;
    reservedCount: number;
    refundedAmount?: number;
    units?: { id: string; status: string; soldAt: string | null }[];
  }[];
};

export type AdminReceipt = {
  bankEvidence?: "matched" | "waiting" | "review" | "manual" | null;
  id: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  reference: string | null;
  reviewerNote: string | null;
  mimeType: string;
  createdAt: string;
  reviewedAt: string | null;
  order: {
    id: string;
    totalAmount: number;
    currency: string;
    paymentStatus: string;
    paymentProvider: string | null;
    createdAt: string;
    user: { id: string; name: string; email: string | null; phone: string | null };
  };
};

export type AdminReceiptList = {
  items: AdminReceipt[];
  pendingCount: number;
  pagination: Pagination;
};

export type PublicFxRateEntry = {
  irr: number;
  toman: number;
  updatedAt: string;
};

export type PublicFxRates = {
  available: boolean;
  fetchedAt: string | null;
  currencies: {
    USD?: PublicFxRateEntry;
    EUR?: PublicFxRateEntry;
  };
};

export type CustomInvoiceStatus =
  | "PENDING"
  | "PENDING_REVIEW"
  | "PAID"
  | "COMPLETED"
  | "CANCELLED"
  | "EXPIRED";

export type CustomInvoiceReceipt = {
  id: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  reference: string | null;
  reviewerNote: string | null;
  mimeType: string;
  createdAt: string;
  reviewedAt: string | null;
};

export type CustomInvoiceDetail = {
  id: string;
  code: string;
  accessToken?: string;
  title: string;
  description: string | null;
  targetSiteUrl: string | null;
  customerName: string | null;
  customerContact: string | null;
  foreignCurrency: "USD" | "EUR" | null;
  foreignAmount: number | null;
  feeForeign: number | null;
  exchangeRateIrr: number | null;
  amountIrr: number;
  amountToman: number;
  currency: string;
  status: CustomInvoiceStatus;
  paymentProvider: string | null;
  paymentRefId: string | null;
  fulfillmentNote: string | null;
  paidAt: string | null;
  completedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  receipts: CustomInvoiceReceipt[];
  user?: { id: string; name: string; email: string | null; phone: string | null };
};

export type AdminCustomInvoiceList = {
  items: CustomInvoiceDetail[];
  counts: { pendingReview: number; paidAwaitingFx: number };
  pagination: Pagination;
};

export type ResellerTier = {
  key: string;
  nameFa: string;
  nameEn: string;
  minTotalTopupToman: number;
  discountPercent: number;
};

export type ResellerProgram = {
  enabled: boolean;
  minTopupToman: number;
  maxDiscountPercent: number;
  tiers: ResellerTier[];
};

export type ResellerDashboardData = {
  program: ResellerProgram;
  walletBalanceIrr: number;
  walletBalanceToman: number;
  reseller: {
    enabled: boolean;
    isReseller: boolean;
    discountPercent: number;
    discountOverride: number | null;
    totalTopupToman: number;
    tier: ResellerTier | null;
    nextTier: ResellerTier | null;
    remainingToNextTierToman: number;
  };
  topups: {
    id: string;
    amountIrr: number;
    amountToman: number;
    status: "PENDING" | "PENDING_REVIEW" | "PAID" | "REJECTED" | "CANCELLED";
    paymentProvider: string | null;
    paymentRefId: string | null;
    receiptReference: string | null;
    reviewerNote: string | null;
    paidAt: string | null;
    createdAt: string;
  }[];
  transactions: {
    id: string;
    type: "TOPUP" | "PURCHASE" | "REFUND" | "ADMIN_CREDIT" | "ADMIN_DEBIT";
    amountIrr: number;
    amountToman: number;
    balanceAfterIrr: number;
    balanceAfterToman: number;
    orderId: string | null;
    topupId: string | null;
    note: string | null;
    createdAt: string;
  }[];
  paymentConfig: PaymentConfig;
};

export type AdminResellersResponse = {
  config: ResellerProgram;
  pendingTopups: {
    id: string;
    amountIrr: number;
    amountToman: number;
    status: string;
    receiptMimeType: string | null;
    receiptReference: string | null;
    createdAt: string;
    user: { id: string; name: string; email: string | null; phone: string | null };
  }[];
  users: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    walletBalanceIrr: number;
    walletBalanceToman: number;
    resellerEnabled: boolean;
    resellerDiscountOverride: number | null;
    totalTopupToman: number;
    effectiveDiscountPercent: number;
    tier: ResellerTier | null;
    createdAt: string;
  }[];
};

export type AdminDiscountCode = {
  id: string;
  code: string;
  percent: number;
  maxUses: number | null;
  usedCount: number;
  perUserLimit: number;
  expiresAt: string | null;
  isActive: boolean;
  note: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AdminAuditLogItem = {
  id: string;
  actorId: string | null;
  actorType: string;
  actor: { id: string; name: string; email: string | null } | null;
  action: string;
  entityType: string;
  entityId: string;
  before: unknown;
  after: unknown;
  ip: string | null;
  createdAt: string;
};

export type AdminAuditLogResponse = Paginated<AdminAuditLogItem>;
