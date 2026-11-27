/**
 * Utility functions for generating stable, unique, SEO-friendly job slugs and route paths.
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
 * Ensures every job in an array has a deterministic, unique, URL-safe slug.
 * If a job already has a custom slug, it uses that; otherwise it generates
 * one from the title, disambiguating duplicates by appending a stable suffix.
 */
export const generateUniqueJobSlugs = (jobs) => {
  if (!Array.isArray(jobs)) return [];
  const slugCounts = new Map();

  return jobs.map((job) => {
    let baseSlug = job.slug ? slugifyTitle(job.slug) : slugifyTitle(job.title);
    if (!baseSlug) {
      baseSlug = `job-${job.id || 'alert'}`;
    }

    let finalSlug = baseSlug;
    if (slugCounts.has(baseSlug)) {
      const count = slugCounts.get(baseSlug) + 1;
      slugCounts.set(baseSlug, count);
      const idSuffix = job.id ? String(job.id).slice(-6) : count;
      finalSlug = `${baseSlug}-${idSuffix}`;
    } else {
      slugCounts.set(baseSlug, 1);
    }

    return {
      ...job,
      slug: finalSlug
    };
  });
};
