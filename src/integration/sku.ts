import type { SiteProduct } from "../site/site-types.js";

export interface SkuEntity {
  id: string;
  sku: string;
  title: string;
}

export function normalizeSku(value: string): string {
  return value.trim().toUpperCase();
}

export function flattenSiteSkus(products: SiteProduct[]): SkuEntity[] {
  return products.flatMap((product) => {
    const variants = product.variants ?? [];

    if (variants.length > 0) {
      return variants
        .filter((variant) => Boolean(variant.sku?.trim()))
        .map((variant) => ({
          id: variant.id,
          sku: normalizeSku(variant.sku),
          title: `${product.name} / ${variant.name ?? variant.sku}`
        }));
    }

    if (!product.sku?.trim()) {
      return [];
    }

    return [
      {
        id: product.id,
        sku: normalizeSku(product.sku),
        title: product.name
      }
    ];
  });
}

export function findDuplicateSkus(items: SkuEntity[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();

  for (const item of items) {
    if (seen.has(item.sku)) {
      duplicates.add(item.sku);
    }
    seen.add(item.sku);
  }

  return [...duplicates].sort();
}
