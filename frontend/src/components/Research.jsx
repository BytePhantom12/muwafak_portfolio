import { HiAcademicCap, HiArrowTopRightOnSquare } from 'react-icons/hi2';

const researchAreas = ['Healthcare ML', 'Prediction stability', 'Calibration', 'Experimental design'];

export default function Research() {
  return (
    <section id="research" className="section-space bg-[#F8FAFC]" aria-labelledby="research-heading">
      <div className="container-custom">
        <header className="mb-10 sm:mb-14">
          <h2 id="research-heading" className="section-title">Research</h2>
          <p className="section-subtitle mx-0">Current undergraduate research in machine learning reliability.</p>
        </header>

        <article className="glass-card min-w-0 rounded-2xl p-5 sm:p-8">
          <div className="flex flex-wrap items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#36454F]/10 text-[#36454F]">
              <HiAcademicCap className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className="rounded-full border border-[#C9A227]/40 bg-[#C9A227]/10 px-3 py-1 text-xs font-semibold text-[#785E0B]">
              In preparation
            </span>
          </div>
          <h3 className="mt-4 break-words font-display text-xl font-bold leading-snug text-[#0F172A] sm:text-2xl">
            Training Data and the Stability of Hospital Readmission Predictions
          </h3>
          <p className="mt-3 text-sm leading-7 text-[#475569] sm:text-base">
            Examining how smaller training datasets affect the consistency of machine learning
            models' predicted 30-day hospital readmission risk, and how closely those predictions
            align with recorded readmissions.
          </p>
          <dl className="mt-6 grid gap-5 border-t border-[#E2E8F0] pt-5 sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="font-semibold text-sm text-[#0F172A]">Proposed approach</dt>
              <dd className="mt-1 text-sm leading-6 text-[#64748B]">
                Compare logistic regression and random forest models across progressively smaller
                training sets, using a fixed patient-disjoint test set to evaluate prediction
                stability and calibration.
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="font-semibold text-sm text-[#0F172A]">Current stage</dt>
              <dd className="mt-1 text-sm leading-6 text-[#64748B]">
                Literature review and preliminary analysis plan prepared. Manuscript introduction
                and model experiments are pending; no findings or clinical validation to report.
              </dd>
            </div>
          </dl>
          <ul className="mt-5 flex flex-wrap gap-2" aria-label="Research areas">
            {researchAreas.map(area => (
              <li key={area} className="rounded-full bg-[#36454F]/10 px-3 py-1 text-xs font-medium text-[#242E35]">{area}</li>
            ))}
          </ul>
          <a
            href="https://doi.org/10.24432/C5230J"
            target="_blank"
            rel="noopener noreferrer"
            className="mt-6 inline-flex max-w-full items-center gap-2 text-sm font-medium text-[#36454F] transition-colors hover:text-[#242E35] hover:underline"
          >
            <span>Dataset: UCI Diabetes 130-US Hospitals (1999–2008)</span>
            <HiArrowTopRightOnSquare className="h-4 w-4 shrink-0" aria-hidden="true" />
          </a>
        </article>
      </div>
    </section>
  );
}
