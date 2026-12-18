import { z } from "zod";
import { prisma } from "../../lib/prisma";

export const RESELLER_CONFIG_KEY = "reseller.config";
export const HARD_MAX_RESELLER_DISCOUNT = 15;

export const resellerTierSchema = z.object({
  key: z.string().trim().min(1).max(32),
  nameFa: z.string().trim().min(1).max(60),
  nameEn: z.string().trim().min(1).max(60),
  minTotalTopupToman: z.coerce.number().int().min(10_000).max(5_000_000_000),
  discountPercent: z.coerce.number().int().min(1).max(HARD_MAX_RESELLER_DISCOUNT),
});

export const resellerConfigSchema = z.object({
  enabled: z.boolean(),
  minTopupToman: z.coerce.number().int().min(10_000).max(500_000_000),
  maxDiscountPercent: z.coerce.number().int().min(1).max(HARD_MAX_RESELLER_DISCOUNT),
  tiers: z.array(resellerTierSchema).min(1).max(5),
});

export type ResellerTier = z.infer<typeof resellerTierSchema>;
export type ResellerConfig = z.infer<typeof resellerConfigSchema>;

export const DEFAULT_RESELLER_CONFIG: ResellerConfig = {
  enabled: true,
  minTopupToman: 100_000,
  maxDiscountPercent: 15,
  tiers: [
    {
      key: "BRONZE",
      nameFa: "همکار برنزی",
      nameEn: "Bronze Partner",
      minTotalTopupToman: 2_000_000,
      discountPercent: 5,
    },
    {
      key: "SILVER",
      nameFa: "همکار نقره‌ای",
      nameEn: "Silver Partner",
      minTotalTopupToman: 5_000_000,
      discountPercent: 10,
    },
    {
      key: "GOLD",
      nameFa: "نماینده طلایی",
      nameEn: "Gold Reseller",
      minTotalTopupToman: 8_000_000,
      discountPercent: 15,
    },
  ],
};

function normalizeConfig(config: ResellerConfig): ResellerConfig {
  const maxDiscount = Math.min(HARD_MAX_RESELLER_DISCOUNT, Math.max(1, config.maxDiscountPercent));
  const tiers = [...config.tiers]
    .sort((a, b) => a.minTotalTopupToman - b.minTotalTopupToman)
    .map((tier) => ({
      ...tier,
      discountPercent: Math.min(maxDiscount, Math.max(1, tier.discountPercent)),
    }));
  return {
    enabled: config.enabled,
    minTopupToman: config.minTopupToman,
    maxDiscountPercent: maxDiscount,
    tiers,
  };
}

export async function getResellerConfig(
  db: Pick<typeof prisma, "siteSetting"> = prisma,
): Promise<ResellerConfig> {
  const row = await db.siteSetting.findUnique({ where: { key: RESELLER_CONFIG_KEY } });
  if (!row) return DEFAULT_RESELLER_CONFIG;
  try {
    return normalizeConfig(resellerConfigSchema.parse(JSON.parse(row.value)));
  } catch {
    return DEFAULT_RESELLER_CONFIG;
  }
}

export async function saveResellerConfig(
  next: ResellerConfig,
  db: Pick<typeof prisma, "siteSetting"> = prisma,
): Promise<ResellerConfig> {
  const normalized = normalizeConfig(next);
  await db.siteSetting.upsert({
    where: { key: RESELLER_CONFIG_KEY },
    create: { key: RESELLER_CONFIG_KEY, value: JSON.stringify(normalized) },
    update: { value: JSON.stringify(normalized) },
  });
  return normalized;
}

export function resolveResellerStatus(
  config: ResellerConfig,
  user: {
    resellerEnabled: boolean;
    resellerDiscountOverride: number | null;
    resellerTotalTopupIrr: { toString(): string } | number;
  },
) {
  const totalTopupToman = Math.max(0, Math.floor(Number(user.resellerTotalTopupIrr) / 10));
  const sortedTiers = [...config.tiers].sort(
    (a, b) => a.minTotalTopupToman - b.minTotalTopupToman,
  );
  const unlockedTier =
    [...sortedTiers].reverse().find((tier) => totalTopupToman >= tier.minTotalTopupToman) ?? null;
  const nextTier = sortedTiers.find((tier) => totalTopupToman < tier.minTotalTopupToman) ?? null;
  const remainingToNextTierToman = nextTier
    ? Math.max(0, nextTier.minTotalTopupToman - totalTopupToman)
    : 0;

  let discountPercent = 0;
  if (config.enabled) {
    if (user.resellerDiscountOverride !== null && user.resellerDiscountOverride !== undefined) {
      discountPercent = Math.min(
        config.maxDiscountPercent,
        HARD_MAX_RESELLER_DISCOUNT,
        Math.max(0, Math.trunc(user.resellerDiscountOverride)),
      );
    } else if (unlockedTier) {
      discountPercent = Math.min(
        config.maxDiscountPercent,
        HARD_MAX_RESELLER_DISCOUNT,
        unlockedTier.discountPercent,
      );
    }
  }

  return {
    enabled: config.enabled,
    isReseller: discountPercent > 0 || user.resellerEnabled,
    discountPercent,
    discountOverride: user.resellerDiscountOverride,
    totalTopupToman,
    tier: unlockedTier,
    nextTier,
    remainingToNextTierToman,
  };
}
