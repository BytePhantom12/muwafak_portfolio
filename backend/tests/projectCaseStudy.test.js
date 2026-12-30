const test = require('node:test');
const assert = require('node:assert/strict');
const Portfolio = require('../models/Portfolio');

test('legacy project without optional case-study fields remains valid', () => {
  const portfolio = new Portfolio({ projects: [{ title: 'Legacy', category: 'Backend', featured: true }] });
  assert.equal(portfolio.validateSync(), undefined);
  assert.equal(portfolio.projects[0].featuredPriority, undefined);
});

test('case-study and priority persist through a project update without erasing legacy fields', () => {
  const portfolio = new Portfolio({ projects: [{ title: 'Sample', categories: ['Data Analytics', 'Full Stack'], features: ['Existing highlight'] }] });
  portfolio.projects[0].set({
    featured: true, featuredPriority: 1,
    caseStudy: { problem: '  Problem  ', approach: 'Approach', results: 'Results', individualContribution: 'Contribution', evidenceUrl: 'https://example.com/docs' }
  });
  assert.equal(portfolio.validateSync(), undefined);
  const project = portfolio.toObject().projects[0];
  assert.deepEqual(project.caseStudy, { problem: 'Problem', approach: 'Approach', results: 'Results', individualContribution: 'Contribution', evidenceUrl: 'https://example.com/docs' });
  assert.deepEqual(project.features, ['Existing highlight']);
  assert.deepEqual(project.categories, ['Data Analytics', 'Full Stack']);
  assert.equal(project.featuredPriority, 1);
  portfolio.projects[0].set({ featuredPriority: null, caseStudy: { problem: '', approach: '', results: '', individualContribution: '', evidenceUrl: '' } });
  assert.equal(portfolio.validateSync(), undefined);
  assert.equal(portfolio.projects[0].caseStudy.problem, '');
});

test('invalid priority and executable evidence URLs fail validation', () => {
  const portfolio = new Portfolio({ projects: [{ featuredPriority: 1.5, caseStudy: { evidenceUrl: 'javascript:alert(1)' } }] });
  const errors = portfolio.validateSync().errors;
  assert.ok(errors['projects.0.featuredPriority']);
  assert.ok(errors['projects.0.caseStudy.evidenceUrl']);
});
