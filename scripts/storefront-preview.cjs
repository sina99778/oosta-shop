/* eslint-disable @typescript-eslint/no-require-imports */
// Read-only sample catalog for reviewing the real storefront without a database.
// Never used by the production server. No authentication or purchase mutations.
const http = require("node:http");
const path = require("node:path");
const { spawn } = require("node:child_process");
const root = path.resolve(__dirname, "..");
const supplierVariants = process.argv.includes("--supplier-variants");
// Opt-in design review of account/admin screens with a synthetic, read-only session.
const previewRole = process.argv.includes("--admin")
  ? "ADMIN"
  : process.argv.includes("--signed-in")
    ? "USER"
    : null;
const previewUser = previewRole && {
  id: "preview-user",
  name: previewRole === "ADMIN" ? "مدیر نمونه" : "سارا",
  email: "preview@example.invalid",
  phone: null,
  role: previewRole,
  recoveryEmailVerified: true,
};
const categories = [
  { id: "preview-ai", slug: "ai-accounts", name: "هوش مصنوعی", productCount: 2 },
  {
    id: "preview-software",
    slug: "software-licenses",
    name: "نرم‌افزار و لایسنس",
    productCount: 1,
  },
  { id: "preview-gift", slug: "gift-cards", name: "گیفت‌کارت", productCount: 1 },
];
const sampleProducts = [
  ["chatgpt-plus", "ChatGPT Plus", "ACCOUNT", 0, 4990000, true],
  ["claude-pro", "Claude Pro", "ACCOUNT", 0, 12900000, true],
  ["windows-11-pro", "Windows 11 Pro", "LICENSE", 1, 7950000, true],
  ["google-play", "Google Play Gift Card", "GIFTCARD", 2, 12000000, false],
];
const products = sampleProducts.map(([slug, name, type, categoryIndex, price, inStock]) => ({
  id: `preview-${slug}`,
  slug,
  name,
  type,
  category: categories[categoryIndex],
  image: null,
  hasImage: false,
  priceFrom: !supplierVariants && inStock ? price : null,
  pricePlanId: !supplierVariants && inStock ? `plan-preview-${slug}` : null,
  priceDurationDays: !supplierVariants && inStock ? 30 : null,
  quoteRequired: supplierVariants && inStock,
  availability: !inStock ? "OUT_OF_STOCK" : supplierVariants ? "SUPPLIER_STOCK" : "LOCAL_STOCK",
  originalPriceFrom: null,
  discountPercent: 0,
  currency: "IRR",
  availableStock: inStock ? 5 : 0,
  inStock,
  lowStock: false,
  isFeatured: false,
  ratingAverage: 0,
  ratingCount: 0,
}));
// Sample journal articles for local design review only (no real content or covers).
const samplePosts = [
  ["compare-assistants", "مقایسهٔ سه دستیار محبوب هوش مصنوعی برای کارهای روزمره", "مقایسه", 8],
  ["canva-magic", "ساخت ارائه با Canva Magic در ۱۵ دقیقه", "آموزش", 7],
  ["email-prompts", "۱۰ پرامپت آماده برای نوشتن ایمیل کاری", "پرامپت", 4],
  ["before-buying", "قبل از خرید اشتراک هوش مصنوعی چه چیزهایی را چک کنیم؟", "راهنمای خرید", 6],
].map(([slug, title, tag, readingMinutes], index) => ({
  id: `preview-post-${index + 1}`,
  slug,
  title,
  excerpt: "متن نمونه برای بازبینی طراحی مجله؛ این مقاله واقعی نیست.",
  hasCover: false,
  coverAlt: null,
  tag,
  readingMinutes,
  publishedAt: `2026-11-${String(20 - index).padStart(2, "0")}T08:00:00Z`,
  updatedAt: `2026-11-${String(20 - index).padStart(2, "0")}T08:00:00Z`,
}));
const sampleArticle = [
  "این متن فقط برای بازبینی طراحی صفحهٔ مقاله در پیش‌نمایش محلی است.",
  "",
  "## چطور آزمودیم",
  "برای هر کار یک پرامپت یکسان نوشتیم و خروجی‌ها را مقایسه کردیم.",
  "",
  "> پرامپت خوب نیمی از جواب خوب است؛ ابزار نیم دیگرش.",
  "",
  "## نوشتن و ویرایش",
  "- Claude در لحن طبیعی فارسی قوی‌تر بود.",
  "- ChatGPT در ساختاردهی سریع جلوتر بود.",
  "",
  "## جمع‌بندی و پیشنهاد",
  "برای انتخاب نهایی، کاربرد اصلی‌ات را مشخص کن.",
].join("\n");
// Synthetic orders for the signed-in design preview (fake values only).
const previewOrders = [
  ["previeworder1", 28799630, "PAID", ["ChatGPT Plus", "Spotify", "Windows 11 Pro"], 0],
  ["previeworder2", 15800000, "PAID", ["Claude Pro"], 11],
  ["previeworder3", 13900000, "PAID_PENDING_FULFILLMENT", ["Cursor Pro"], 20],
  ["previeworder4", 6900000, "PENDING", ["Canva Pro"], 34],
  ["previeworder5", 12900000, "FAILED", ["Midjourney"], 52],
].map(([id, totalAmount, paymentStatus, items, days]) => ({
  id,
  totalAmount,
  currency: "IRR",
  paymentStatus,
  itemCount: items.length,
  firstProductName: items[0],
  createdAt: new Date(Date.now() - days * 86400000).toISOString(),
  paidAt: paymentStatus === "PAID" ? new Date(Date.now() - days * 86400000).toISOString() : null,
  items,
}));
const previewOrderDetail = (order) => ({
  id: order.id,
  totalAmount: order.totalAmount,
  currency: "IRR",
  paymentStatus: order.paymentStatus,
  paymentProvider: "zarinpal",
  paymentRefId: "PREVIEW-REF",
  createdAt: order.createdAt,
  paidAt: order.paidAt,
  receipts: [],
  cardToCard: null,
  items: order.items.map((name, index) => ({
    id: `${order.id}-item-${index + 1}`,
    product: { id: `preview-${index}`, name, slug: "chatgpt-plus", type: "ACCOUNT" },
    plan: { id: `preview-plan-${index}`, label: "یک‌ماهه", variant: null, durationDays: 30 },
    quantity: 1,
    unitPrice: Math.round(order.totalAmount / order.items.length),
    lineTotal: Math.round(order.totalAmount / order.items.length),
    credentials:
      order.paymentStatus === "PAID"
        ? [
            {
              id: `${order.id}-cred-${index + 1}`,
              type: "ACCOUNT",
              accountEmail: "sample-account@example.invalid",
              accountPassword: "sample-password",
              licenseKey: null,
              giftCardCode: null,
              deliveryInstructions: "این اطلاعات نمونه است و به هیچ حسابی تعلق ندارد.",
            },
          ]
        : [],
    renewal:
      order.paymentStatus === "PAID"
        ? { estimatedEndAt: "2026-12-09T08:00:00Z", daysRemaining: 16, planId: null }
        : null,
  })),
});
// Synthetic admin data for the `--admin` design preview (fake people, orders and keys).
const previewPeople = ["سارا م.", "علی ک.", "مهسا ر.", "رضا ا.", "نگار ت."].map((name, index) => ({
  id: `preview-customer-${index + 1}`,
  name,
  email: null,
  phone: null,
}));
const pageOf = (items) => ({
  items,
  pagination: { page: 1, pageSize: 50, total: items.length, totalPages: 1 },
});
function previewAdmin(url) {
  const path = url.pathname;
  const status = url.searchParams.get("status");
  const userPath = path.match(/^\/admin\/users\/previewcustomer(\d+)(?:\/([a-z-]+))?$/);
  if (userPath) {
    const person = { ...(previewPeople[Number(userPath[1]) - 1] ?? previewPeople[0]), id: `previewcustomer${userPath[1]}` };
    const section = userPath[2];
    if (section === "wallet")
      return {
        walletBalanceIrr: 2_350_000,
        items: [
          ["ADMIN_CREDIT", 500_000, 2_350_000, "جبران تأخیر تحویل (نمونه)", null, "مدیر نمونه"],
          ["PURCHASE", -1_390_000, 1_850_000, "پرداخت سفارش از کیف پول", "previeworder3", null],
          ["TOPUP", 3_000_000, 3_240_000, "شارژ کارت‌به‌کارت", null, null],
          ["ADMIN_DEBIT", -100_000, 240_000, "اصلاح شارژ اشتباه (نمونه)", null, "مدیر نمونه"],
        ].map(([type, amountIrr, balanceAfterIrr, note, orderId, actor], index) => ({
          id: `preview-wallet-${index + 1}`,
          type,
          amountIrr,
          balanceAfterIrr,
          note,
          orderId,
          topupId: null,
          createdAt: `2026-12-${String(10 - index).padStart(2, "0")}T10:00:00Z`,
          actor: actor ? { id: "preview-admin", name: actor } : null,
        })),
        total: 4,
        page: 1,
        pageSize: 25,
      };
    if (section === "sessions")
      return {
        items: [
          {
            id: "preview-session-1",
            userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1",
            ipPrefix: "203.0.113.0/24",
            createdAt: "2026-12-01T08:00:00Z",
            lastSeenAt: "2026-12-12T09:30:00Z",
            expiresAt: "2026-12-31T08:00:00Z",
          },
        ],
      };
    if (section === "tickets")
      return {
        items: [
          {
            id: "preview-ticket-1",
            subject: "مشکل ورود به Cursor Pro",
            status: "ANSWERED",
            orderId: "previeworder3",
            createdAt: "2026-11-22T22:14:00Z",
            updatedAt: "2026-11-23T10:20:00Z",
          },
        ],
      };
    if (section === "activity")
      return {
        items: [
          ["wallet.adjust", "2026-12-10T10:00:00Z"],
          ["user.note.update", "2026-12-09T15:20:00Z"],
        ].map(([action, createdAt], index) => ({
          id: `preview-activity-${index + 1}`,
          action,
          actorType: "ADMIN",
          after: null,
          createdAt,
          actor: { id: "preview-admin", name: "مدیر نمونه" },
        })),
      };
    if (!section)
      return {
        user: {
          ...person,
          email: "customer@example.invalid",
          phone: "09000000000",
          role: "USER",
          createdAt: "2026-09-01T10:00:00Z",
          suspendedAt: null,
          suspensionReason: null,
          recoveryEmailVerified: true,
          walletBalanceIrr: 2_350_000,
          resellerEnabled: true,
          adminNote: "مشتری همکار؛ پیش از تعلیق تماس گرفته شود. (نمونه)",
        },
        orders: [
          {
            id: "previeworder3",
            createdAt: "2026-10-25T10:00:00Z",
            paymentStatus: "PAID",
            totalAmount: 13_900_000,
            currency: "IRR",
            items: [
              {
                id: "preview-item-1",
                quantity: 1,
                product: { name: "Cursor Pro" },
                plan: { label: "۱ ماهه" },
                _count: { fulfilledItems: 1 },
              },
            ],
          },
        ],
        total: 1,
        page: 1,
        pageSize: 25,
      };
  }
  if (path === "/admin/suppliers/manual") return { jobs: [] };
  if (path === "/admin/orders")
    return pageOf(
      previewOrders
        .map((order, index) => ({
          id: order.id,
          totalAmount: order.totalAmount,
          currency: "IRR",
          paymentStatus: order.paymentStatus,
          itemCount: order.itemCount,
          createdAt: order.createdAt,
          paymentProvider: index % 2 ? "CARD_TO_CARD" : "ZARINPAL",
          user: {
            ...previewPeople[index % previewPeople.length],
            email: `customer${index + 1}@example.invalid`,
          },
        }))
        .filter((order) => {
          const search = url.searchParams.get("q")?.replace(/^#/, "").toLowerCase() ?? "";
          return (
            (!status || order.paymentStatus === status) &&
            [order.id, order.user.name, order.user.email].some((value) =>
              value.toLowerCase().includes(search),
            )
          );
        }),
    );
  const deliveryOrderId = path.match(/^\/admin\/orders\/([^/]+)\/delivery-codes$/)?.[1];
  if (deliveryOrderId) {
    const order = previewOrders.find((item) => item.id === deliveryOrderId);
    if (order?.paymentStatus !== "PAID") return null;
    return {
      items: [
        {
          id: `${order.id}-item-1`,
          codes: [
            {
              id: "preview-code",
              licenseKey: "SYNTHETIC-PREVIEW-ONLY",
              giftCardCode: null,
              deliveryInstructions: null,
            },
          ],
        },
      ],
    };
  }
  if (/^\/admin\/orders\/[^/]+\/activity$/.test(path))
    return {
      items: [
        ["order.item_replace", "2026-12-11T09:10:00Z"],
        ["order.note.update", "2026-12-10T18:40:00Z"],
      ].map(([action, createdAt], index) => ({
        id: `preview-order-activity-${index + 1}`,
        action,
        actorType: "ADMIN",
        after: null,
        createdAt,
        actor: { id: "preview-admin", name: "مدیر نمونه" },
      })),
    };
  if (path.startsWith("/admin/orders/")) {
    const order =
      previewOrders.find((item) => item.id === path.split("/").pop()) ?? previewOrders[0];
    return {
      order: {
        adminNote:
          order.paymentStatus === "PAID" ? "یک بار تعویض شد؛ در صورت تکرار به تأمین‌کننده اطلاع بده. (نمونه)" : null,
        adminCancelReason: null,
        refunds:
          order.id === "previeworder1"
            ? [
                {
                  id: "previewrefund1",
                  amountIrr: Math.round(order.totalAmount / order.items.length),
                  destination: "WALLET",
                  reference: null,
                  reason: "لایسنس از سمت سازنده باطل شد (نمونه)",
                  itemIds: [`${order.id}-item-3`],
                  createdAt: new Date(Date.now() - 2 * 86400000).toISOString(),
                  actor: { id: "preview-admin", name: "مدیر نمونه" },
                },
              ]
            : [],
        id: order.id,
        totalAmount: order.totalAmount,
        currency: "IRR",
        paymentStatus: order.paymentStatus,
        paymentProvider: "ZARINPAL",
        paymentRefId: "PREVIEW-REF",
        user: previewPeople[0],
        createdAt: order.createdAt,
        paidAt: order.paidAt,
        items: order.items.map((name, index) => ({
          id: `${order.id}-item-${index + 1}`,
          product: { name },
          plan: { label: "یک‌ماهه" },
          quantity: 1,
          lineTotal: Math.round(order.totalAmount / order.items.length),
          fulfilledCount: order.paymentStatus === "PAID" ? 1 : 0,
          reservedCount: 0,
          refundedAmount:
            order.id === "previeworder1" && index === 2 ? Math.round(order.totalAmount / order.items.length) : 0,
          units:
            order.paymentStatus === "PAID"
              ? [{ id: `previewunit${order.id.slice(-4)}${index + 1}`, status: "SOLD", soldAt: order.paidAt }]
              : [],
        })),
      },
    };
  }
  if (path === "/admin/refunds") {
    const rows = [
      ["previeworder1", 9600000, "WALLET", null, "لایسنس از سمت سازنده باطل شد (نمونه)", 2],
      ["previeworder2", 15800000, "CARD", "PAYA-140509", "مشتری درخواست واریز به کارت داشت (نمونه)", 9],
    ]
      .map(([orderId, amountIrr, destination, reference, reason, days], index) => ({
        id: `previewrefund${index + 1}`,
        amountIrr,
        destination,
        reference,
        reason,
        itemCount: 1,
        createdAt: new Date(Date.now() - days * 86400000).toISOString(),
        order: {
          id: orderId,
          totalAmount: previewOrders.find((order) => order.id === orderId).totalAmount,
          paymentProvider: "ZARINPAL",
          paymentStatus: orderId === "previeworder2" ? "REFUNDED" : "PAID",
        },
        user: { ...previewPeople[index], id: `previewcustomer${index + 1}` },
        actor: { id: "preview-admin", name: "مدیر نمونه" },
      }))
      .filter((row) => !url.searchParams.get("destination") || row.destination === url.searchParams.get("destination"));
    return {
      ...pageOf(rows),
      totals: {
        walletIrr: rows.filter((row) => row.destination === "WALLET").reduce((sum, row) => sum + row.amountIrr, 0),
        cardIrr: rows.filter((row) => row.destination === "CARD").reduce((sum, row) => sum + row.amountIrr, 0),
      },
    };
  }
  if (path === "/admin/receipts")
    return {
      ...pageOf(
        previewOrders.slice(0, 4).map((order, index) => ({
          id: `preview-receipt-${index + 1}`,
          status: status === "PENDING" || !status ? "PENDING" : status,
          reference: index % 2 ? null : `8327${index}649`,
          reviewerNote: null,
          mimeType: "image/png",
          bankEvidence: ["matched", "waiting", "review", null][index],
          createdAt: new Date(Date.now() - (index + 1) * 1800000).toISOString(),
          reviewedAt: null,
          order: {
            id: order.id,
            totalAmount: order.totalAmount,
            currency: "IRR",
            paymentStatus: "PENDING_REVIEW",
            paymentProvider: "CARD_TO_CARD",
            createdAt: order.createdAt,
            user: previewPeople[index],
          },
        })),
      ),
      pendingCount: 4,
    };
  if (path === "/admin/tickets")
    return {
      ...pageOf(
        [
          ["مشکل ورود به Cursor Pro", "OPEN", 3],
          ["درخواست تمدید زودتر Canva", "OPEN", 1],
          ["فاکتور رسمی برای شرکت", "ANSWERED", 4],
        ].map(([subject, ticketStatus, messageCount], index) => ({
          id: `preview-ticket-${index + 1}`,
          subject,
          status: ticketStatus,
          messageCount,
          updatedAt: new Date(Date.now() - (index + 1) * 5400000).toISOString(),
          user: previewPeople[index],
        })),
      ),
      openCount: 2,
    };
  if (path.startsWith("/admin/tickets/"))
    return {
      ticket: {
        id: path.split("/").pop(),
        subject: "مشکل ورود به Cursor Pro",
        status: "OPEN",
        createdAt: "2026-11-22T22:14:00Z",
        updatedAt: "2026-11-23T10:20:00Z",
        user: previewPeople[0],
        customer: { memberSince: "2026-06-01T08:00:00Z", orderCount: 4 },
        order: {
          id: "previeworder3",
          createdAt: "2026-10-25T10:00:00Z",
          totalAmount: 13900000,
          currency: "IRR",
          paymentStatus: "PAID",
        },
        messages: [
          {
            id: "preview-admin-message-1",
            body: "سلام، بعد از ورود پیام «Plan not active» نمایش داده می‌شود. (متن نمونه)",
            isStaff: false,
            createdAt: "2026-11-22T22:14:00Z",
            attachment: { name: "screenshot-error.png", mime: "image/png", size: 215040 },
          },
          {
            id: "preview-admin-message-2",
            body: "سلام، اشتراک فعال شد؛ یک بار خارج و دوباره وارد شو. (متن نمونه)",
            isStaff: true,
            createdAt: "2026-11-23T10:20:00Z",
            attachment: null,
          },
        ],
      },
    };
  if (path === "/admin/reviews")
    return {
      ...pageOf(
        [
          [5, "تحویل در کمتر از یک دقیقه انجام شد. (نمونه)", "ChatGPT Plus"],
          [4, "قیمت مناسب و بدون مشکل. (نمونه)", "Claude Pro"],
          [1, "ارزان‌تر بخر: t.me/sample (نمونهٔ تبلیغ)", "Canva Pro"],
        ].map(([rating, comment, product], index) => ({
          id: `preview-review-${index + 1}`,
          rating,
          comment,
          status: "PENDING",
          createdAt: new Date(Date.now() - (index + 1) * 7200000).toISOString(),
          user: previewPeople[index],
          product: { name: product, slug: "chatgpt-plus" },
        })),
      ),
      pendingCount: 3,
    };
  if (path === "/admin/products")
    return {
      products: products.map((product, index) => ({
        id: product.id,
        name: product.name,
        slug: product.slug,
        type: product.type,
        isActive: index !== 3,
        hasImage: false,
        image: null,
        planCount: 2 + (index % 3),
        inventory: {
          available: [12, 2, 30, 0][index],
          reserved: 1,
          sold: 40 - index * 7,
          paused: 0,
        },
        sources: { internal: 2, supplier: index % 2 },
        category: { name: product.category.name },
      })),
    };
  if (path === "/admin/categories")
    return {
      categories: categories.map((category) => ({
        ...category,
        description: null,
        image: null,
      })),
    };
  if (path.startsWith("/admin/products/")) {
    const product = products.find((item) => item.id === path.split("/").pop()) ?? products[0];
    return {
      product: {
        id: product.id,
        name: product.name,
        slug: product.slug,
        shortDescription: "متن کوتاه نمونه برای بازبینی ویرایشگر.",
        description: "## درباره\nمتن نمونه.",
        metaTitle: null,
        metaDescription: null,
        specs: [{ label: "مدت", value: "۳۰ روز" }],
        isFeatured: true,
        image: null,
        hasImage: false,
        galleryImageIds: [],
        type: product.type,
        isActive: true,
        category: product.category,
        plans: [
          ["یک‌ماهه", 4990000, null],
          ["سه‌ماهه", 13900000, 12900000],
        ].map(([label, price, salePrice], index) => ({
          id: `preview-edit-plan-${index + 1}`,
          label,
          price,
          salePrice,
          isActive: true,
          sortOrder: index,
          activationTerms: null,
          availableStock: 5 - index * 3,
          inventory: { available: 5 - index * 3, reserved: 0, sold: 12 },
          supplierAvailability: null,
          currency: "IRR",
          durationDays: index ? 90 : 30,
          source: "INTERNAL",
          variant: null,
          supplierMappings: [],
        })),
      },
    };
  }
  if (path === "/admin/blog")
    return {
      posts: samplePosts.map((post, index) => ({
        id: post.id,
        slug: post.slug,
        title: post.title,
        status: index === 3 ? "DRAFT" : "PUBLISHED",
        hasCover: false,
        publishedAt: index === 3 ? null : post.publishedAt,
        createdAt: post.publishedAt,
      })),
    };
  if (path.startsWith("/admin/blog/")) {
    const post = samplePosts.find((item) => item.id === path.split("/").pop()) ?? samplePosts[0];
    return {
      post: {
        id: post.id,
        slug: post.slug,
        title: post.title,
        excerpt: post.excerpt,
        content: sampleArticle,
        status: "PUBLISHED",
        hasCover: false,
        coverAlt: null,
        tag: post.tag,
        publishedAt: post.publishedAt,
      },
    };
  }
  if (path === "/admin/settings/payments")
    return {
      payments: {
        provider: "mock",
        zarinpalMerchantId: "",
        zarinpalSandbox: true,
        cardEnabled: true,
        cardNumber: "6104000000000000",
        cardHolder: "نمونه",
        cardBank: "بانک نمونه",
      },
    };
  if (path === "/admin/settings")
    return {
      settings: {
        announcementFa: "اطلاعات خرید پس از تأیید پرداخت، خودکار در حساب کاربری نمایش داده می‌شود",
        contactTelegram: "@oostaAi",
        contactEmail: "hello@example.invalid",
      },
      enamadBadge: false,
    };
  if (path === "/admin/api-keys")
    return {
      keys: [
        ["ربات تلگرام", "oak_7f2a", 5],
        ["اسکریپت گزارش", "oak_91c4", 60 * 24 * 3],
      ].map(([name, prefix, minutes], index) => ({
        id: `preview-key-${index + 1}`,
        name,
        prefix,
        lastUsedAt: new Date(Date.now() - minutes * 60000).toISOString(),
        createdAt: "2026-10-01T08:00:00Z",
      })),
    };
  if (path === "/admin/suppliers")
    return {
      suppliers: [
        { id: "preview-supplier-a", label: "تأمین‌کنندهٔ نمونه", configured: true, catalog: null },
        { id: "preview-supplier-b", label: "تأمین‌کنندهٔ دوم", configured: false, catalog: null },
      ],
      pricing: {
        enabled: true,
        rateSource: "MANUAL",
        rates: { USD: "98000", USDT: "99000" },
        markupPercent: "18",
        minimumProfitIrr: "500000",
        fixedCostIrr: "0",
        ttlSeconds: 900,
      },
    };
  if (path === "/admin/suppliers/mapping-review") {
    const offer = (name, description, extra = {}) => ({
      name,
      description,
      cost: "2.4",
      currency: "USD",
      stock: 12,
      onRequest: false,
      delivery: "AUTOMATIC",
      warranty: { kind: "NONE", days: 0 },
      flags: [],
      fingerprint: "a".repeat(64),
      ...extra,
    });
    const item = (n, kind, changedFields, previous, current, blocker = null) => ({
      planId: `preview-plan-${n}`,
      planLabel: "یک ماهه (نمونه)",
      productName: `محصول نمونه ${n}`,
      productSlug: "fixture-product",
      durationDays: 30,
      supplier: "canboso2",
      supplierLabel: "تأمین‌کنندهٔ نمونه",
      externalId: `preview-offer-${n}`,
      automaticVerified: false,
      kind,
      changedFields,
      blocker,
      previous,
      current,
      catalogFetchedAt: new Date().toISOString(),
    });
    return {
      items: [
        item(
          1,
          "TEXT_ONLY",
          ["description"],
          offer("Fixture Plus 1 Month", "Private account. Login after payment."),
          offer("Fixture Plus 1 Month", "Private account. Updated login steps."),
        ),
        item(
          2,
          "CRITICAL",
          ["name"],
          offer("Fixture Pro 1 Month", "Shared seat."),
          offer("Fixture Pro 1 Week", "Shared seat."),
        ),
        item(
          3,
          "UNKNOWN",
          [],
          null,
          offer("Fixture Team", "Send your email and password.", {
            flags: ["SENSITIVE_MANUAL_FLOW"],
          }),
          "OFFER_REQUIRES_REVIEW",
        ),
      ],
    };
  }
  if (path === "/admin/suppliers/auto-listing")
    return {
      settings: { enabled: true, maxPerRun: 40, exclusions: ["gmail"], brands: [] },
      lastRunAt: new Date(Date.now() - 4 * 60_000).toISOString(),
      lastReportAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
      queue: [
        {
          id: "a".repeat(24),
          offer: "canboso2:preview-1",
          name: "Grok Plus 1-3 months (24H warranty)",
          reason: "UNCLEAR_DURATION",
          slug: "grok",
          label: "Grok Plus 1-3 months (24H warranty)",
          days: null,
          variant: {
            plan: "Grok Plus",
            access: "PERSONAL",
            fulfillment: "ACCOUNT",
            delivery: "AUTOMATIC",
            warranty: { kind: "NONE", days: 0, coverage: "NONE" },
            region: "UNSPECIFIED",
            quota: "UNSPECIFIED",
          },
          cost: "4.13",
          currency: "USD",
        },
        {
          id: "b".repeat(24),
          offer: "ventebot:preview-2",
          name: "LangSmith Plus",
          reason: "UNKNOWN_BRAND",
          slug: null,
          label: "LangSmith Plus",
          days: null,
          variant: {
            plan: "LangSmith Plus",
            access: "PERSONAL",
            fulfillment: "ACCOUNT",
            delivery: "AUTOMATIC",
            warranty: { kind: "NONE", days: 0, coverage: "NONE" },
            region: "UNSPECIFIED",
            quota: "UNSPECIFIED",
          },
          cost: "35.99",
          currency: "USD",
        },
      ],
      log: [
        { at: new Date(Date.now() - 4 * 60_000).toISOString(), action: "LISTED", product: "midjourney", name: "Midjourney Standard 1 Month (FW)" },
        { at: new Date(Date.now() - 4 * 60_000).toISOString(), action: "REAPPROVED", name: "Notion Business 3 Months" },
        { at: new Date(Date.now() - 14 * 60_000).toISOString(), action: "FAILED", product: "capcut", name: "Capcut Pro 6M (FW)", reason: "OFFER_CHANGED" },
      ],
    };
  if (path === "/admin/suppliers/qa")
    return {
      authorizationId: null,
      configured: false,
      enabled: false,
      budgetUsd: null,
      expiresAt: null,
      profile: null,
      attempts: [],
    };
  return undefined;
}
const server = http.createServer((req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "http://127.0.0.1:3101");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization");
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  if (req.method === "OPTIONS") return res.writeHead(204).end();
  const url = new URL(req.url, "http://127.0.0.1:4401");
  if (url.pathname === "/track") return res.writeHead(204).end();
  if (req.method !== "GET")
    return res
      .writeHead(405)
      .end(JSON.stringify({ error: { code: "PREVIEW_ONLY", message: "Read-only preview" } }));
  if (
    previewUser &&
    /^\/(?:admin\/)?tickets\/preview-ticket-\d+\/messages\/preview-(?:admin-)?message-1\/attachment$/.test(
      url.pathname,
    )
  ) {
    const pixel = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5RAAAAAASUVORK5CYII=",
      "base64",
    );
    return res
      .writeHead(200, { "Content-Type": "image/png", "Cache-Control": "private, no-store" })
      .end(pixel);
  }
  let body;
  // The preview has no accounts: answer as signed out so guest flows render.
  if (url.pathname === "/auth/session") body = { user: previewUser ?? null };
  else if (url.pathname === "/auth/me" && previewUser) body = { user: previewUser };
  else if (url.pathname === "/auth/me")
    return res
      .writeHead(401)
      .end(JSON.stringify({ error: { code: "UNAUTHORIZED", message: "Signed out" } }));
  if (url.pathname === "/site-settings")
    body = {
      settings: {
        announcementFa: "پیش‌نمایش طراحی · محصولات و قیمت‌ها نمونه‌اند؛ خرید فعال نیست.",
        announcementEn: "Design preview · Sample products and prices. Purchasing is disabled.",
      },
      enamadBadge: false,
    };
  else if (url.pathname === "/categories") body = { categories };
  else if (url.pathname === "/products/bestselling") body = { products };
  else if (url.pathname === "/products") {
    const search = (url.searchParams.get("q") || "").trim().toLowerCase();
    const selected = products.filter(
      (p) =>
        (!url.searchParams.get("category") ||
          p.category.slug === url.searchParams.get("category")) &&
        (!search || p.name.toLowerCase().includes(search)),
    );
    const sort = url.searchParams.get("sort");
    if (sort === "price_asc")
      selected.sort((a, b) => (a.priceFrom ?? Infinity) - (b.priceFrom ?? Infinity));
    if (sort === "price_desc")
      selected.sort((a, b) => (b.priceFrom ?? -Infinity) - (a.priceFrom ?? -Infinity));
    const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
    const pageSize = Math.max(1, Math.min(50, Number(url.searchParams.get("pageSize")) || 12));
    body = {
      items: selected.slice((page - 1) * pageSize, page * pageSize),
      pagination: {
        page,
        pageSize,
        total: selected.length,
        totalPages: Math.max(1, Math.ceil(selected.length / pageSize)),
      },
    };
  } else if (url.pathname.startsWith("/products/")) {
    const product = products.find((p) => p.slug === url.pathname.split("/").pop());
    if (product)
      body = {
        product: {
          ...product,
          shortDescription: "محصول نمونه برای بازبینی طراحی؛ فروش فعال نیست.",
          description: "این داده فقط در پیش‌نمایش محلی استفاده می‌شود.",
          metaTitle: null,
          metaDescription: null,
          specs: [],
          galleryImageIds: [],
          reviews: [],
          related: [],
          rating: { average: 0, count: 0 },
          plans: [
            {
              id: `plan-${product.id}`,
              label: "پلن نمونه",
              durationDays: 30,
              price: sampleProducts.find(([slug]) => slug === product.slug)[4],
              salePrice: null,
              effectivePrice: sampleProducts.find(([slug]) => slug === product.slug)[4],
              onSale: false,
              discountPercent: 0,
              currency: "IRR",
              availableStock: product.availableStock,
              inStock: product.inStock,
            },
          ],
        },
      };
  } else if (url.pathname === "/cart/guest-preview") {
    // Read-only prices for guest-cart plan IDs saved in this browser (sample data only).
    const ids = (url.searchParams.get("planIds") || "").split(",").slice(0, 10);
    body = {
      items: products
        .filter((product) => ids.includes(`plan-${product.id}`))
        .map((product) => ({
          planId: `plan-${product.id}`,
          product: product.name,
          slug: product.slug,
          label: "پلن نمونه",
          availability: product.inStock ? "LOCAL_STOCK" : "OUT_OF_STOCK",
          currency: "IRR",
          amount: sampleProducts.find(([slug]) => slug === product.slug)[4],
          indicativePrice: null,
        })),
    };
  } else if (url.pathname === "/payments/config")
    body = { online: false, cardToCard: false, card: null };
  else if (url.pathname === "/blog") {
    const tag = url.searchParams.get("tag");
    body = {
      posts: samplePosts.filter((post) => !tag || post.tag === tag),
      tags: [...new Set(samplePosts.map((post) => post.tag))].map((name) => ({
        tag: name,
        count: samplePosts.filter((post) => post.tag === name).length,
      })),
    };
  } else if (url.pathname.startsWith("/blog/")) {
    const post = samplePosts.find((item) => item.slug === url.pathname.split("/").pop());
    if (post)
      body = {
        post: {
          ...post,
          content: sampleArticle,
          related: samplePosts.filter((item) => item.id !== post.id).slice(0, 3),
          products: [
            {
              id: "preview-chatgpt-plus",
              slug: "chatgpt-plus",
              name: "ChatGPT Plus",
              type: "AI_ACCOUNT",
            },
          ],
        },
      };
  } else if (previewUser && url.pathname === "/cart/count") body = { count: 2 };
  else if (previewUser && url.pathname === "/auth/notifications/count") body = { count: 2 };
  else if (previewUser && url.pathname === "/auth/inbox") body = { welcomeGift: null };
  else if (previewRole === "ADMIN" && url.pathname === "/admin/suppliers/manual/pending")
    body = { enabled: true, count: 3 };
  else if (previewRole === "ADMIN" && url.pathname === "/admin/queues")
    body = { receiptsPending: 4, ticketsOpen: 2, topupsPending: 1, invoicesAction: 2, reviewsPending: 1 };
  else if (previewRole === "ADMIN" && url.pathname === "/admin/seo/overview") {
    const example = { clicks: 4, impressions: 120, position: 11 };
    body = {
      products: [{ id: "sample", name: "نمونه", slug: "sample", description: "متن کوتاه",
        hasImage: false, planCount: 1, specCount: 0 }],
      pages: [], posts: [], sales: [],
      search: {
        days: Array.from({ length: 14 }, (_, i) => ({
          ...example, key: "2026-11-" + (10 + i), clicks: (i * 3) % 8,
        })),
        pages: [{ ...example, key: "https://oostaai.store/fa" }],
        queries: [{ ...example, key: "جست‌وجوی آزمایشی" }],
        coverage: { date: "2026-11-23", indexed: 2, excluded: 1 },
        issues: [{ reason: "Not found (404)", path: "/fa/products/sample" }],
      },
    };
  }
  else if (previewRole === "ADMIN" && url.pathname === "/admin/stats")
    body = {
      currency: "IRR",
      revenueTotal: 9100000000,
      revenue30: 4820000000,
      paidOrders: 312,
      totalOrders: 340,
      pendingReview: 4,
      customers: 1284,
      salesByDay: [14, 18, 12, 13, 9, 10, 8].map((count, index) => ({
        day: new Date(Date.now() - (6 - index) * 86400000).toISOString().slice(0, 10),
        count,
        revenue: count * 140000000,
      })),
      topProducts: [
        ["ChatGPT Plus", 128],
        ["Claude Pro", 94],
        ["Canva Pro", 61],
        ["CapCut Pro", 42],
      ].map(([name, unitsSold], index) => ({ id: `preview-top-${index}`, name, unitsSold })),
      lowStock: [
        ["Spotify Premium · ۳ ماهه", 2],
        ["Windows 11 Pro", 5],
        ["NordVPN · سالانه", 7],
      ].map(([name, stock], index) => ({ id: `preview-low-${index}`, name, stock })),
      recentOrders: previewOrders.slice(0, 4).map((order, index) => ({
        id: order.id,
        totalAmount: order.totalAmount,
        currency: "IRR",
        paymentStatus: order.paymentStatus,
        itemCount: order.itemCount,
        createdAt: order.createdAt,
        user: { name: ["سارا م.", "علی ک.", "مهسا ر.", "رضا ا."][index], email: null, phone: null },
      })),
    };
  else if (previewUser && url.pathname === "/auth/notifications")
    body = {
      unreadCount: 2,
      notifications: [
        ["کد تأیید ورود Claude", "کد ۶ رقمی نمونه — تا ۱۰ دقیقه معتبر است.", null, 2],
        [
          "تحویل سفارش انجام شد",
          "اطلاعات ChatGPT Plus در گاوصندوق سفارش قرار گرفت.",
          null,
          60 * 24,
        ],
        [
          "پاسخ پشتیبانی",
          "پشتیبانی به تیکت «مشکل ورود» پاسخ داد.",
          "2026-11-20T10:00:00Z",
          60 * 72,
        ],
        [
          "یادآوری تمدید",
          "اشتراک Canva Pro تا ۱۶ روز دیگر تمام می‌شود.",
          "2026-11-16T10:00:00Z",
          60 * 24 * 7,
        ],
      ].map(([title, text, readAt, minutes], index) => ({
        id: `preview-notice-${index + 1}`,
        title,
        body: text,
        href: index === 2 ? "/fa/support/previewticket1" : "/fa/dashboard/orders/previeworder1",
        readAt,
        createdAt: new Date(Date.now() - minutes * 60000).toISOString(),
      })),
    };
  else if (previewUser && url.pathname === "/auth/sessions")
    body = {
      currentTracked: true,
      sessions: [
        ["Chrome", "Windows", "85.185.x.x", 0, true],
        ["Safari", "iOS", "5.122.x.x", 120, false],
        ["Firefox", "Linux", null, 60 * 24 * 5, false],
      ].map(([browser, os, ipPrefix, minutes, current], index) => ({
        id: `preview-session-${index + 1}`,
        browser,
        os,
        ipPrefix,
        createdAt: "2026-11-15T08:00:00Z",
        lastSeenAt: new Date(Date.now() - minutes * 60000).toISOString(),
        current,
      })),
    };
  else if (previewUser && url.pathname === "/orders")
    body = {
      orders: previewOrders.map(({ items: _items, ...order }) => order),
      nextCursor: null,
      statusCounts: previewOrders.reduce(
        (counts, order) => ({ ...counts, [order.paymentStatus]: (counts[order.paymentStatus] ?? 0) + 1 }),
        {},
      ),
    };
  else if (previewUser && url.pathname.startsWith("/orders/")) {
    const order = previewOrders.find((item) => item.id === url.pathname.split("/").pop());
    if (order) body = { order: previewOrderDetail(order) };
  } else if (previewUser && url.pathname === "/tickets")
    body = {
      tickets: [
        ["مشکل ورود به Cursor Pro", "ANSWERED", "previeworder3", 3],
        ["درخواست تمدید زودتر Canva", "OPEN", "previeworder4", 1],
        ["فاکتور رسمی برای شرکت", "CLOSED", null, 4],
      ].map(([subject, status, orderId, messageCount], index) => ({
        id: `preview-ticket-${index + 1}`,
        subject,
        status,
        orderId,
        messageCount,
        lastMessage: "پیام نمونه برای بازبینی طراحی.",
        updatedAt: `2026-11-${String(22 - index * 4).padStart(2, "0")}T10:20:00Z`,
      })),
    };
  else if (previewUser && url.pathname.startsWith("/tickets/"))
    body = {
      ticket: {
        id: url.pathname.split("/").pop(),
        subject: "مشکل ورود به Cursor Pro",
        status: "ANSWERED",
        createdAt: "2026-11-22T22:14:00Z",
        updatedAt: "2026-11-23T10:20:00Z",
        order: {
          id: "previeworder3",
          createdAt: "2026-10-25T10:00:00Z",
          totalAmount: 13900000,
          currency: "IRR",
          paymentStatus: "PAID",
        },
        messages: [
          {
            id: "preview-message-1",
            body: "سلام، بعد از ورود پیام «Plan not active» نمایش داده می‌شود. (متن نمونه)",
            isStaff: false,
            createdAt: "2026-11-22T22:14:00Z",
            attachment: { name: "screenshot-error.png", mime: "image/png", size: 215040 },
          },
          {
            id: "preview-message-2",
            body: "سلام، اشتراک روی حساب فعال شد؛ یک بار خارج و دوباره وارد شو. (متن نمونه)",
            isStaff: true,
            createdAt: "2026-11-23T10:20:00Z",
            attachment: null,
          },
        ],
      },
    };
  else if (previewRole === "ADMIN" && url.pathname.startsWith("/admin/")) body = previewAdmin(url);
  else if (url.pathname === "/pages") body = { pages: [] };
  if (!body) {
    if (previewUser) console.log(`[preview 404] ${req.method} ${url.pathname}${url.search}`);
    return res
      .writeHead(404)
      .end(
        JSON.stringify({ error: { code: "NOT_FOUND", message: "Preview endpoint unavailable" } }),
      );
  }
  if (body.product?.quoteRequired) {
    body.product.quoteRequired = true;
    body.product.priceFrom = null;
    body.product.plans = [
      [
        "personal-none",
        "PERSONAL",
        "ACCOUNT",
        "AUTOMATIC",
        { kind: "NONE", days: 0, coverage: "NONE" },
      ],
      [
        "personal-warranty",
        "PERSONAL",
        "ACCOUNT",
        "AUTOMATIC",
        { kind: "WARRANTED", days: 30, coverage: "FULL" },
      ],
      ["invite", "TEAM", "INVITE", "MANUAL", { kind: "NONE", days: 0, coverage: "NONE" }],
    ].map(([id, access, fulfillment, delivery, warranty]) => ({
      id,
      label: "Plus · 30 days",
      durationDays: 30,
      source: "SUPPLIER",
      quoteRequired: true,
      price: 0,
      effectivePrice: 0,
      salePrice: null,
      onSale: false,
      discountPercent: 0,
      currency: "IRR",
      inStock: true,
      availableStock: 5,
      variant: {
        plan: "PLUS",
        access,
        fulfillment,
        delivery,
        warranty,
        region: "GLOBAL",
        quota: "STANDARD",
      },
    }));
  }
  res.end(JSON.stringify(body));
});
server.listen(4401, "127.0.0.1", () => console.log("Read-only preview API: http://127.0.0.1:4401"));
const web = spawn(
  process.execPath,
  [
    "--use-system-ca",
    path.join(root, "node_modules/next/dist/bin/next"),
    "dev",
    ".",
    "-p",
    "3101",
    "-H",
    "127.0.0.1",
  ],
  {
    // next.config.ts imports local TypeScript modules, which Next resolves from the app root.
    cwd: path.join(root, "apps/web"),
    windowsHide: true,
    stdio: "inherit",
    env: {
      ...process.env,
      NEXT_PUBLIC_API_URL: "http://127.0.0.1:4401",
      API_INTERNAL_URL: "http://127.0.0.1:4401",
      WEB_BASE_URL: "http://127.0.0.1:3101",
      NODE_USE_SYSTEM_CA: "1",
    },
  },
);
console.log("Storefront preview: http://127.0.0.1:3101/fa");
function stop() {
  web.kill();
  server.close();
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
web.on("exit", () => server.close());
web.on("error", (error) => {
  console.error(error.message);
  server.close();
  process.exitCode = 1;
});
