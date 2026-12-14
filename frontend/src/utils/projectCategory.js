export const PROJECT_CATEGORIES = ['Data Analytics', 'Backend', 'Full Stack'];

// The saved category order, cleaned up: unknown or repeated entries dropped, and any category
// missing from it appended in the default order, so every category always has a place.
export const resolveCategoryOrder = (saved) => {
  const valid = (Array.isArray(saved) ? saved : []).filter(
    (category, index, list) => PROJECT_CATEGORIES.includes(category) && list.indexOf(category) === index
  );
  return [...valid, ...PROJECT_CATEGORIES.filter((category) => !valid.includes(category))];
};

// Groups projects by category in the given order. Within a category, featured projects come
// first, then the rest keep their saved order (Array.prototype.sort is stable).
export const sortProjectsByCategory = (projects, categoryOrder) => {
  const rank = new Map(resolveCategoryOrder(categoryOrder).map((category, index) => [category, index]));
  return [...projects].sort((a, b) => {
    const byCategory = (rank.get(a.category) ?? rank.size) - (rank.get(b.category) ?? rank.size);
    if (byCategory !== 0) return byCategory;
    return Number(Boolean(b.isFeatured)) - Number(Boolean(a.isFeatured));
  });
};

const FRONTEND_TECH_HINTS = ['react', 'next.js', 'nextjs', 'javascript', 'html', 'html5', 'css', 'css3', 'tailwind css', 'tailwindcss'];
const BACKEND_TECH_HINTS = ['node.js', 'nodejs', 'express', 'django', 'fastapi', 'flask', 'mongodb', 'mongoose', 'postgresql', 'mysql', 'rest api', 'jwt'];
const ANALYTICS_TECH_HINTS = ['pandas', 'numpy', 'matplotlib', 'scikit-learn', 'tensorflow', 'pytorch', 'power bi', 'excel', 'jupyter', 'plotly', 'seaborn', 'sql'];

// Best-effort category for projects saved before the category field existed — display-only, never persisted.
const inferProjectCategory = (technologies = []) => {
  const techList = technologies.map((tech) => String(tech).toLowerCase());
  const hasFrontend = techList.some((tech) => FRONTEND_TECH_HINTS.includes(tech));
  const hasBackend = techList.some((tech) => BACKEND_TECH_HINTS.includes(tech));
  const hasAnalytics = techList.some((tech) => ANALYTICS_TECH_HINTS.includes(tech));

  if (hasAnalytics && !hasBackend) return 'Data Analytics';
  if (hasFrontend && hasBackend) return 'Full Stack';
  if (hasBackend) return 'Backend';
  return 'Full Stack';
};

export const normalizeProjectCategory = (project) => {
  return PROJECT_CATEGORIES.includes(project?.category)
    ? project.category
    : inferProjectCategory(project?.technologies);
};
