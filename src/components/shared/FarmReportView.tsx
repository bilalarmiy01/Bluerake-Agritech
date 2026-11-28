import React from 'react';
import type { FarmReport, ReportFarm } from '../../services/supplierService';
import { dateText, ghs } from '../../lib/format';
import RiskBandBadge from './RiskBandBadge';

const FACTOR_LABELS: Record<string, string> = {
  repayment_record: 'Repayment record',
  soil_fertility: 'Soil quality',
  ndvi_health: 'Crop health (satellite)',
  climate_risk: 'Weather risk',
  pest_history: 'Pest and disease control',
  demo_plot_comparison: 'Yield vs model farms',
  farmer_performance: 'Following extension advice',
  market_access: 'Market access',
  infrastructure: 'Water and storage',
  land_tenure: 'Land security',
};

const TENURE: Record<string, string> = {
  owned: 'Owned / family / customary',
  lease: 'Rented',
  sharecrop: 'Share-cropping',
};

const yesNo = (v: boolean) => (v ? 'Yes' : 'No');

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="break-inside-avoid">
    <h3 className="text-sm font-semibold uppercase tracking-wide text-gray-500 border-b border-gray-200 pb-1 mb-3">
      {title}
    </h3>
    {children}
  </section>
);

const Facts: React.FC<{ rows: [string, React.ReactNode][] }> = ({ rows }) => (
  <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-2 text-sm">
    {rows.map(([k, v]) => (
      <div key={k}>
        <dt className="text-gray-500">{k}</dt>
        <dd className="font-medium text-gray-900">{v === '' || v === null || v === undefined ? '–' : v}</dd>
      </div>
    ))}
  </dl>
);

/** A small outline of the mapped field, drawn from its polygon. */
const FieldOutline: React.FC<{ ring: number[][] }> = ({ ring }) => {
  const lons = ring.map((p) => p[0]);
  const lats = ring.map((p) => p[1]);
  const minLon = Math.min(...lons), maxLon = Math.max(...lons);
  const minLat = Math.min(...lats), maxLat = Math.max(...lats);
  const w = 220, h = 160, pad = 10;
  const scale = Math.min((w - 2 * pad) / Math.max(maxLon - minLon, 1e-9), (h - 2 * pad) / Math.max(maxLat - minLat, 1e-9));
  const pts = ring
    .map(([lon, lat]) => `${(pad + (lon - minLon) * scale).toFixed(1)},${(h - pad - (lat - minLat) * scale).toFixed(1)}`)
    .join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-56 h-40 bg-green-50 border border-green-200 rounded" role="img" aria-label="Outline of the mapped field">
      <polygon points={pts} fill="rgba(34,197,94,0.35)" stroke="#15803d" strokeWidth="2" />
    </svg>
  );
};

const FarmBlock: React.FC<{ farm: ReportFarm; many: boolean }> = ({ farm, many }) => {
  const { soilTest, satellite, review, rating } = farm;
  const factors = rating ? Object.entries(rating.factors).sort((a, b) => a[1] - b[1]) : [];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 border-t-2 border-gray-300 pt-4 break-inside-avoid">
        <div>
          <h3 className="text-lg font-bold text-gray-900">{many ? farm.name : 'Farm'}</h3>
          <p className="text-sm text-gray-600">
            {farm.sizeHa} ha
            {farm.primaryCrop ? ` · ${farm.primaryCrop}` : ''}
            {farm.district && farm.district !== 'Unspecified' ? ` · ${farm.district}` : ''}
            {farm.region ? `, ${farm.region}` : ''}
          </p>
        </div>
        {rating ? (
          <div className="text-right">
            <RiskBandBadge band={rating.riskBand} />
            <span className="ml-2 text-lg font-bold">{Math.round(rating.score)}</span>
            <p className="text-xs text-gray-500">
              Rated {dateText(rating.assessedAt)} · limit {ghs(rating.recommendedCreditLimitGhs)}
            </p>
          </div>
        ) : (
          <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-gray-100 text-gray-700 border border-gray-300">
            Not rated yet
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-6 items-start break-inside-avoid">
        <div className="flex-1 min-w-[16rem]">
          <Facts
            rows={[
              ['Land', TENURE[farm.landTenure] ?? farm.landTenure],
              ['Farming zone', farm.agroZone],
              ['Irrigation', yesNo(farm.irrigation)],
              ['Machinery', yesNo(farm.mechanisation)],
              ['Crop rotation', yesNo(farm.cropRotation)],
              ['Road access', yesNo(farm.roadAccess)],
              ['Storage', yesNo(farm.storage)],
              ['Certified seed', yesNo(farm.qualitySeeds)],
              ['Previous crops', farm.previousCrops.join(', ')],
            ]}
          />
        </div>
        {farm.boundary && <FieldOutline ring={farm.boundary.coordinates[0]} />}
      </div>

      {soilTest && (
        <Section title="Soil test">
          <Facts
            rows={[
              ['Tested on', dateText(soilTest.tested_on)],
              ['pH', soilTest.ph],
              ['Texture', soilTest.texture],
              ['Fertility score', soilTest.fertility_score !== null ? `${Math.round(soilTest.fertility_score)} / 100` : ''],
              ['Nitrogen', soilTest.nitrogen],
              ['Phosphorus', soilTest.phosphorus],
              ['Potassium', soilTest.potassium],
              ['Organic matter', soilTest.organic_matter !== null ? `${soilTest.organic_matter}%` : ''],
              ['Recommended fertilizer', soilTest.fertilizer_recommendation],
            ]}
          />
        </Section>
      )}

      {satellite && (
        <Section title="Satellite and weather">
          <Facts
            rows={[
              ['Observed on', dateText(satellite.observed_on)],
              ['Crop health index (NDVI)', satellite.ndvi],
              ['Drought risk', satellite.drought_risk],
              ['Flood risk', satellite.flood_risk],
              ['Rainfall pattern', satellite.rainfall_pattern],
              ['Annual rainfall', satellite.annual_rainfall_mm !== null ? `${Math.round(satellite.annual_rainfall_mm)} mm` : ''],
            ]}
          />
        </Section>
      )}

      {review && (
        <Section title="Extension review">
          <Facts
            rows={[
              ['Reviewed on', dateText(review.reviewedOn)],
              ['Expected yield', `${review.expectedYieldTHa} t/ha`],
              ['Model-farm yield', `${review.benchmarkYieldTHa} t/ha`],
              ['Compared with model farms', `${review.performanceRatio}×`],
              ['Follows advice', `${Math.round(review.extensionComplianceScore)} / 100`],
              ['Pest control', review.pestControlCapacity],
              ['Field officer', review.extensionOfficer],
              ['Notes', review.fieldNotes],
            ]}
          />
        </Section>
      )}

      {rating && (
        <Section title={many ? `What drives the rating of ${farm.name}` : 'What drives the rating'}>
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-2">
            {factors.map(([code, value]) => (
              <li key={code} className="text-sm">
                <div className="flex justify-between">
                  <span>{FACTOR_LABELS[code] ?? code}</span>
                  <span className="text-gray-500">{value >= 0.7 ? 'Strong' : value >= 0.45 ? 'Fair' : 'Weak'}</span>
                </div>
                <div className="h-1.5 rounded bg-gray-100">
                  <div
                    className={`h-full rounded ${value >= 0.7 ? 'bg-green-500' : value >= 0.45 ? 'bg-amber-500' : 'bg-red-500'}`}
                    style={{ width: `${Math.round(value * 100)}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
          {rating.recommendations.length > 0 && (
            <ul className="mt-3 list-disc pl-5 text-sm text-gray-700 space-y-1">
              {rating.recommendations.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          )}
        </Section>
      )}
    </div>
  );
};

const FarmReportView: React.FC<{ report: FarmReport }> = ({ report }) => {
  const { farmer, farms, rating, repaymentRecord } = report;
  const age = farmer.birthYear ? new Date().getFullYear() - farmer.birthYear : null;
  const ghfa = `GHFA${String(farmer.ghfaNumber).padStart(3, '0')}`;
  const resolved = repaymentRecord.suppliesRepaid + repaymentRecord.suppliesDefaulted;
  const totalHa = Math.round(farms.reduce((t, f) => t + f.sizeHa, 0) * 100) / 100;
  const crops = [...new Set(farms.map((f) => f.primaryCrop).filter(Boolean))].join(', ');
  const many = farms.length > 1;

  return (
    <article className="space-y-6 text-gray-900">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-wide text-gray-500">BlueRake farm report</p>
          <h2 className="text-2xl font-bold">{farmer.fullName}</h2>
          <p className="text-sm text-gray-600">
            {ghfa}
            {many ? ` · ${farms.length} farms` : ''}
            {crops ? ` · ${crops}` : ''}
            {` · ${totalHa} ha`}
          </p>
          <p className="text-xs text-gray-500 mt-1">Prepared {dateText(report.generatedAt)}</p>
        </div>
        <div className="text-right">
          <RiskBandBadge band={rating.riskBand} className="text-sm px-3 py-1" />
          <p className="mt-1 text-3xl font-bold">
            {Math.round(rating.score)}
            <span className="text-base font-normal text-gray-500"> / 100</span>
          </p>
          <p className="text-xs text-gray-500">
            {many ? 'Overall, ' : ''}rated {dateText(rating.assessedAt)}
          </p>
        </div>
      </header>

      {many && (
        <p className="text-sm text-gray-700 bg-gray-50 border border-gray-200 rounded-lg p-3 break-inside-avoid">
          The overall rating averages the rated farms, weighted by farm size, and adds up their suggested credit limits.
          {rating.farmsRated < rating.farmsTotal
            ? ` ${rating.farmsRated} of ${rating.farmsTotal} farms have been rated so far; the others are not counted yet.`
            : ` All ${rating.farmsTotal} farms are rated.`}
        </p>
      )}

      <Section title="Suggested terms">
        <Facts
          rows={[
            ['Credit limit', ghs(rating.recommendedCreditLimitGhs)],
            ['Repayment period', `${rating.repaymentPeriodMonths} months`],
            ['Expected profit capacity', ghs(rating.profitCapacityGhs)],
          ]}
        />
        <p className="mt-2 text-xs text-gray-500">
          A guide, not a decision. You decide who to supply and on what terms.
        </p>
      </Section>

      <Section title="Repayment record">
        {repaymentRecord.suppliesDelivered === 0 ? (
          <p className="text-sm text-gray-700">No supplies recorded yet on BlueRake. This is a first-time borrower.</p>
        ) : (
          <Facts
            rows={[
              ['Supplies delivered', repaymentRecord.suppliesDelivered],
              ['Repaid in full', repaymentRecord.suppliesRepaid],
              ['Overdue', repaymentRecord.suppliesDefaulted],
              ['Total supplied', ghs(repaymentRecord.totalSuppliedGhs)],
              ['Still owed', ghs(repaymentRecord.outstandingGhs)],
              ['Repaid share of settled', resolved > 0 ? `${Math.round((repaymentRecord.suppliesRepaid / resolved) * 100)}%` : '–'],
            ]}
          />
        )}
      </Section>

      {farms.map((farm) => (
        <FarmBlock key={farm.id} farm={farm} many={many} />
      ))}

      <Section title="The farmer">
        <Facts
          rows={[
            ['Age', age],
            ['Years farming', farmer.farmingExperienceYears],
            ['Farmer group', farmer.cooperatives.join(', ')],
            ['Savings group', yesNo(farmer.vslaMember)],
            ['Phone', farmer.contact?.phone ?? 'Shared once the farmer accepts your offer'],
          ]}
        />
      </Section>

      <footer className="text-xs text-gray-400 border-t border-gray-200 pt-3">
        Prepared for the supplier named on this account. Please do not share it with others.
      </footer>
    </article>
  );
};

export default FarmReportView;
