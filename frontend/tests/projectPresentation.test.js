import test from 'node:test';
import assert from 'node:assert/strict';
import { visibleCaseStudyFields, normalizeCaseStudy, normalizeEvidenceUrl } from '../src/utils/projectCaseStudy.js';
import { projectMatchesCategory, sortProjectsByCategory } from '../src/utils/projectCategory.js';

test('only nonempty case-study fields appear in order; old records stay readable', () => {
  assert.deepEqual(visibleCaseStudyFields(undefined), []);
  assert.deepEqual(visibleCaseStudyFields({ problem: '  Challenge  ', approach: '\n', results: 'Outcome' }), [
    { key: 'problem', label: 'Problem', value: 'Challenge' },
    { key: 'results', label: 'Results', value: 'Outcome' },
  ]);
  assert.equal(normalizeCaseStudy({ problem: 4 }).problem, '');
  assert.equal(normalizeEvidenceUrl('javascript:alert(1)'), '');
  assert.equal(normalizeEvidenceUrl(' https://example.com/walkthrough '), 'https://example.com/walkthrough');
});

test('global priority features only explicit projects and leaves legacy category order stable', () => {
  const projects = [
    { id: 'one', category: 'Data Analytics' },
    { id: 'two', category: 'Backend', isFeatured: true },
    { id: 'three', categories: ['Backend','Full Stack'], isFeatured: true, featuredPriority: 1 },
    { id: 'four', category: 'Data Analytics', isFeatured: true },
    { id: 'five', category: 'Backend', featuredPriority: 1 },
    { id: 'six', category: 'Full Stack', isFeatured: true, featuredPriority: 2 },
  ];
  const sorted = sortProjectsByCategory(projects, ['Data Analytics','Backend','Full Stack']);
  assert.deepEqual(sorted.map(p => p.id), ['three','six','four','one','two','five']);
  assert.deepEqual(sorted.filter(p => projectMatchesCategory(p, 'Backend')).map(p => p.id), ['three','two','five']);
  assert.deepEqual(sorted.filter(p => projectMatchesCategory(p, 'Full Stack')).map(p => p.id), ['three','six']);
  assert.equal(new Set(sorted.map(p => p.id)).size, projects.length);
  assert.deepEqual(projects.map(p => p.id), ['one','two','three','four','five','six']);
});
