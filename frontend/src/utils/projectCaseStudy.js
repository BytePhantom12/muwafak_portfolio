export const CASE_STUDY_FIELDS = [
  { key: 'problem', label: 'Problem', placeholder: 'What problem does this project address?' },
  { key: 'approach', label: 'Approach', placeholder: 'How was the project designed and implemented?' },
  { key: 'results', label: 'Results', placeholder: 'What measurable or demonstrated outcomes were achieved?' },
  { key: 'individualContribution', label: 'My contribution', placeholder: 'What did you personally design, build, or evaluate?' },
];

export const normalizeEvidenceUrl = (value) => {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const url = new URL(value.trim());
    return ['https:', 'http:'].includes(url.protocol) ? value.trim() : '';
  } catch {
    return '';
  }
};

export const normalizeCaseStudy = (caseStudy) => ({
  ...Object.fromEntries(
  CASE_STUDY_FIELDS.map(({ key }) => [
    key, typeof caseStudy?.[key] === 'string' ? caseStudy[key].trim() : '',
  ])
  ),
  evidenceUrl: normalizeEvidenceUrl(caseStudy?.evidenceUrl),
});

export const visibleCaseStudyFields = (caseStudy) => {
  const normalized = normalizeCaseStudy(caseStudy);
  return CASE_STUDY_FIELDS
    .filter(({ key }) => normalized[key])
    .map(({ key, label }) => ({ key, label, value: normalized[key] }));
};
