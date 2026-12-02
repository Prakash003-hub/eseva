/**
 * Utility functions for generating stable, unique, SEO-friendly slugs and route paths
 * for jobs, forms, and info articles.
 */

export const slugifyTitle = (title) => {
  return String(title || '')
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')     // keep alphanumeric characters, whitespace, and hyphens
    .replace(/[\s_-]+/g, '-')     // collapse spaces and underscores into hyphens
    .replace(/^-+|-+$/g, '');     // trim leading/trailing hyphens
};

/**
 * Generates deterministic, unique, URL-safe slugs for any collection of items.
 */
export const generateUniqueSlugs = (items, prefix = 'item') => {
  if (!Array.isArray(items)) return [];
  const slugCounts = new Map();

  return items.map((item) => {
    let baseSlug = item.slug ? slugifyTitle(item.slug) : slugifyTitle(item.title);
    if (!baseSlug) {
      const cleanId = slugifyTitle(item.id);
      if (cleanId) {
        baseSlug = cleanId.startsWith(`${prefix}-`) ? cleanId : `${prefix}-${cleanId}`;
      } else {
        baseSlug = `${prefix}-item`;
      }
    }

    let finalSlug = baseSlug;
    if (slugCounts.has(baseSlug)) {
      const count = slugCounts.get(baseSlug) + 1;
      slugCounts.set(baseSlug, count);
      const idSuffix = item.id ? slugifyTitle(String(item.id).slice(-6)) || count : count;
      finalSlug = `${baseSlug}-${idSuffix}`;
    } else {
      slugCounts.set(baseSlug, 1);
    }

    return {
      ...item,
      slug: finalSlug
    };
  });
};

export const generateUniqueJobSlugs = (jobs) => generateUniqueSlugs(jobs, 'job');
export const generateUniqueFormSlugs = (forms) => generateUniqueSlugs(forms, 'form');
export const generateUniqueInfoSlugs = (infoItems) => generateUniqueSlugs(infoItems, 'info');
