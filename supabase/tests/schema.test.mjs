// Runs the Supabase migrations on an in-memory Postgres (PGlite) and checks the backfill,
// row level security, the supply life cycle and the transactional functions.
// Usage: npm run test:db
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const MIG = fileURLToPath(new URL('../migrations/', import.meta.url));
const db = new PGlite();
let failures = 0;
const ok = (name, cond, extra = '') => {
  if (!cond) failures++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  -> ' + extra : ''}`);
};

// ---- Supabase stand-ins -------------------------------------------------
await db.exec(`
  create role anon nologin; create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}');
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.sub', true), '')::uuid $$;
  grant usage on schema public, auth to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on functions to anon, authenticated;
`);

// ---- legacy schema + sample data ---------------------------------------
await db.exec(fs.readFileSync(MIG + '20260930032646_create_agrorisk_schema.sql', 'utf8'));
await db.exec(fs.readFileSync(MIG + '20261109000000_create_field_boundaries.sql', 'utf8'));

const F1 = '00000000-0000-4000-8000-000000000001';
const F2 = '00000000-0000-4000-8000-000000000002';
const F3 = '8a1f0c52-5e3a-4d0e-9b84-6f2f2c1d9a10'; // real uuid, no ghfa id, duplicate card
const ext1 = {
  ghfaId: 'GHFA001', primaryCrop: 'Maize', landTenure: 'owned',
  cropManagement: { practicesCropRotation: true, previousCrops: { maize: true, cassava: true, oilPalm: true, cocoa: false } },
  inputAccess: { qualitySeeds: true, fertilizer: true, tools: false, subsidies: false },
  infrastructure: { roadAccess: true, storageFacilities: true },
  socialFinancial: { cooperativeMember: true, cooperativeName: 'Ejura Maize Growers Cooperative', vslaMember: true, offFarmIncome: true, hasSavings: true, familySupport: false },
  adminAugmentation: {
    earthObservation: { ndviScore: 0.68, vhiDroughtStatus: 'normal', soilMoistureIndex: 62, rainfallPattern: 'bimodal', annualRainfallMm: 1350, droughtRisk: 'low', floodRisk: 'low', imagerySource: 'Sentinel-2', observationDate: '2026-05-01' },
    demoPlotData: { farmerExpectedYield: 3.8, benchmarkYield: 3.5, performanceRatio: 1.08, extensionComplianceScore: 82, pestControlCapacity: 'medium', extensionOfficer: 'BlueRake Field Science Team', fieldNotes: 'ok' },
    augmentedAt: '2026-05-02T10:00:00Z',
  },
};
const loc = (r, d, z, lat, lon) => ({ region: r, district: d, community: 'X', agroEcologicalZone: z, latitude: lat, longitude: lon });
await db.query(`insert into farmers (id, full_name, age, gender, education, farming_experience, phone, email, ghana_card_id, language, farm_size, irrigation_access, mechanisation_access, location, extended_data, created_at)
  values ($1,'Kwame Asante',45,'male','secondary',20,'+233 24','k@x.com','GHA-1','en',5.5,true,true,$2,$3,'2025-01-15'),
         ($4,'Ama Serwaa',38,'female','weird-value',15,'+233 25','', 'GHA-2','tw',3.2,false,false,$5,$6,'2025-02-01'),
         ($7,'Dup Card',30,'male','none',3,'','','GHA-2','zz',1,false,false,$8,null,'2025-03-01')`,
  [F1, loc('Ashanti', 'Ejura', 'Forest Zone', 6.6885, -1.6244), ext1,
   F2, loc('Western', 'Sefwi Wiawso', 'Forest Zone', 5.6, -0.18), { primaryCrop: 'Cocoa', landTenure: 'bogus' },
   F3, loc('Mars', '', '', 0, 0)]);
await db.query(`insert into legacy_field_boundaries_probe select 1`).catch(() => {});
await db.query(`insert into field_boundaries (farmer_id, geometry, area_ha, source) values ($1, $2, 5.4, 'kml')`, [F1, { type: 'Polygon', coordinates: [[[0, 0], [0, 1], [1, 1], [0, 0]]] }]);
await db.query(`insert into farmsense_soil_data (farmer_id, report_date, report_type, soil_data, crop_suitability, fertilizer_recommendation)
  values ($1,'2026-05-02','manual',$2,$3,$4)`, [F1,
  { pH: 6.4, nitrogen: 0.18, phosphorus: 28, potassium: 165, soilFertilityScore: 76, soilTexture: 'loamy', moisture: 24, organicMatter: 2.8 },
  JSON.stringify([{ crop: 'Maize', suitabilityScore: 76 }, { crop: 'Maize', suitabilityScore: 70 }]),
  JSON.stringify([{ type: 'NPK', quantity: 22, applicationTiming: 'at planting', cost: 6600 }])]);
await db.query(`insert into risk_assessments (farmer_id, score, risk_level, default_probability, profit_capacity, safe_loan_amount, recommended_repayment_period, recommendations, factors)
  values ($1, 74, 'Low', 26, 40000, 24000, 12, $2, $3)`, [F1, JSON.stringify(['Use NPK', 'Rotate crops']), { soilFertility: 0.76, ndviHealth: 0.68, demoPlotComparison: 1.0, unknownKey: 0.5 }]);
await db.query(`insert into demo_plots (agro_ecological_zone, crop_type, variety, season, year, soil_test_results, fertilizer_used, yield_achieved, weather_conditions, production_cost, market_price, profit, extension_officer)
  values ('Forest Zone','Maize','Obatanpa','Main',2025,$1,$2,3.5,$3,3000,5000,14500,'Officer A')`,
  [{ pH: 6.5, nitrogen: 0.2, phosphorus: 30, potassium: 150, soilFertilityScore: 80 }, JSON.stringify([{ type: 'Urea', quantity: 2, cost: 400 }]), { rainfall: 1200, temperature: 27, humidity: 70 }]);

// ---- apply the new migration ------------------------------------------
try {
  await db.exec(fs.readFileSync(MIG + '20261128000000_input_supplier_3nf_schema.sql', 'utf8'));
  ok('migration applies', true);
  await db.exec(fs.readFileSync(MIG + '20261129000000_supplier_reliability.sql', 'utf8'));
  ok('supplier reliability migration applies', true);
  await db.exec(fs.readFileSync(MIG + '20261130000000_multiple_farms.sql', 'utf8'));
  ok('multiple farms migration applies', true);
  await db.exec(fs.readFileSync(MIG + '20261201000000_extension_officer_role.sql', 'utf8'));
  ok('extension officer migration applies', true);
  await db.exec(fs.readFileSync(MIG + '20261202000000_extension_officer_signup.sql', 'utf8'));
  ok('extension officer sign-up migration applies', true);
} catch (e) {
  ok('migrations apply', false, e.message);
  process.exit(1);
}

const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];

// ---- backfill -----------------------------------------------------------
const fm = await q(`select ghfa_number, full_name, ghana_card_id, language, education_level, birth_year, vsla_member from farmers order by ghfa_number`);
ok('3 farmers backfilled', fm.length === 3, JSON.stringify(fm.map(f => f.ghfa_number)));
ok('GHFA001/002 numbers kept', fm[0].ghfa_number === 1 && fm[1].ghfa_number === 2);
ok('farmer without GHFA id gets next number', fm[2].ghfa_number === 3);
ok('duplicate Ghana card nulled', fm[2].ghana_card_id === null && fm[1].ghana_card_id === 'GHA-2');
ok('bad enum values coerced', fm[1].education_level === 'primary' && fm[2].language === 'en');
ok('age became birth_year', fm[0].birth_year === 1980);
const seq = await one(`insert into farmers (full_name) values ('Next') returning ghfa_number`);
ok('identity continues after backfill', seq.ghfa_number === 4, String(seq.ghfa_number));
await db.exec(`delete from farmers where full_name='Next'`);

const farm = await one(`select fm.size_ha, fm.land_tenure, fm.latitude, c.name crop, d.name district, r.name region, z.name zone, fm.road_access, fm.practices_crop_rotation
  from farms fm join farmers f on f.id=fm.farmer_id left join crops c on c.id=fm.primary_crop_id left join districts d on d.id=fm.district_id left join regions r on r.id=d.region_id left join agro_zones z on z.id=fm.agro_zone_id where f.ghfa_number=1`);
ok('farm joined to lookups', farm.crop === 'Maize' && farm.district === 'Ejura' && farm.region === 'Ashanti' && farm.zone === 'Forest Zone', JSON.stringify(farm));
const farm2 = await one(`select land_tenure from farms fm join farmers f on f.id=fm.farmer_id where f.ghfa_number=2`);
ok('bad tenure coerced', farm2.land_tenure === 'owned');
const pc = await q(`select c.name from farm_previous_crops p join crops c on c.id=p.crop_id order by 1`);
ok('previous crops became rows', JSON.stringify(pc.map(r => r.name)) === JSON.stringify(['Cassava', 'Maize', 'Oil Palm']), JSON.stringify(pc));
ok('cooperative linked', (await one(`select count(*)::int n from farmer_cooperatives`)).n === 1);
ok('boundary migrated (no area column)', (await one(`select count(*)::int n from field_boundaries`)).n === 1);
const st = await one(`select ph, texture, fertility_score, fertilizer_recommendation from soil_tests`);
ok('soil test migrated', Number(st.ph) === 6.4 && st.texture === 'loamy', JSON.stringify(st));
ok('crop suitability de-duplicated', (await one(`select count(*)::int n from soil_test_crop_suitability`)).n === 1);
ok('fertilizer plan row', (await one(`select count(*)::int n from soil_test_fertilizer_plan`)).n === 1);
ok('satellite observation migrated', Number((await one(`select ndvi from satellite_observations`)).ndvi) === 0.68);
const rv = await one(`select expected_yield_t_ha, benchmark_yield_t_ha, extension_compliance_score from farm_reviews`);
ok('review migrated', Number(rv.expected_yield_t_ha) === 3.8 && Number(rv.benchmark_yield_t_ha) === 3.5);
const ra = await one(`select score, recommended_credit_limit_ghs, model_version, risk_band_for(score) band from risk_assessments`);
ok('assessment migrated with derived band', Number(ra.score) === 74 && ra.band === 'Low' && Number(ra.recommended_credit_limit_ghs) === 24000, JSON.stringify(ra));
const fac = await q(`select factor_code from risk_assessment_factors order by 1`);
ok('factors mapped, unknown dropped', JSON.stringify(fac.map(f => f.factor_code)) === JSON.stringify(['demo_plot_comparison', 'ndvi_health', 'soil_fertility']), JSON.stringify(fac));
ok('recommendations ordered', (await q(`select text from risk_assessment_recommendations order by line_no`)).map(r => r.text).join('|') === 'Use NPK|Rotate crops');
ok('demo plot migrated', (await one(`select yield_t_ha from demo_plots`)).yield_t_ha == 3.5 && (await one(`select count(*)::int n from demo_plot_fertilizers`)).n === 1);
ok('legacy tables kept but sealed', (await one(`select count(*)::int n from legacy_farmers`)).n === 3 && (await one(`select count(*)::int n from pg_policies where tablename like 'legacy_%'`)).n === 0);

// ---- security -------------------------------------------------------------
const as = async (uid, fn) => {
  await db.exec(`set role authenticated; select set_config('request.jwt.sub', '${uid ?? ''}', false);`);
  try { return await fn(); } finally { await db.exec(`reset role; select set_config('request.jwt.sub','',false);`); }
};
const denied = async (uid, sql, p = []) => as(uid, async () => { try { const r = await db.query(sql, p); return { rows: r.rows, affected: r.affectedRows }; } catch (e) { return { error: e.message }; } });

// users: sign-up trigger
const U = { farmer: '11111111-1111-1111-1111-111111111111', supplier: '22222222-2222-2222-2222-222222222222', supplier2: '33333333-3333-3333-3333-333333333333', admin: '44444444-4444-4444-4444-444444444444', rando: '55555555-5555-5555-5555-555555555555' };
await db.query(`insert into auth.users (id,email,raw_user_meta_data) values
  ($1,'f@x.com','{"role":"farmer"}'),($2,'s@x.com','{"role":"supplier","organisation":"AgroInputs Ltd"}'),
  ($3,'s2@x.com','{"role":"supplier","organisation":"Other Ltd"}'),($4,'a@x.com','{"role":"admin"}'),($5,'r@x.com','{}')`,
  [U.farmer, U.supplier, U.supplier2, U.admin, U.rando]);
const roles = await q(`select user_id, role from user_roles order by role`);
ok('sign-up trigger: farmer + suppliers only, admin metadata ignored', roles.length === 3 && !roles.some(r => r.user_id === U.admin), JSON.stringify(roles.map(r => r.role)));
ok('supplier starts unapproved', (await one(`select approved from suppliers where user_id=$1`, [U.supplier])).approved === false);
await db.query(`insert into user_roles values ($1,'admin')`, [U.admin]);
await db.query(`update farmers set user_id=$1 where ghfa_number=1`, [U.farmer]); // link seeded farmer to a login

let r;
r = await denied(null, `select * from farmers`);
ok('anonymous-style (no uid) sees no farmers', r.rows?.length === 0, JSON.stringify(r));
r = await denied(U.farmer, `select ghfa_number from farmers`);
ok('farmer sees only self', r.rows?.length === 1 && r.rows[0].ghfa_number === 1);
r = await denied(U.supplier, `select * from farmers`);
ok('supplier cannot read farmers table', r.rows?.length === 0);
r = await denied(U.supplier, `select * from supplier_farmer_directory`);
ok('UNAPPROVED supplier sees empty directory', r.rows?.length === 0);
r = await denied(U.supplier, `select supplier_farm_report($1)`, [F1]);
ok('UNAPPROVED supplier cannot fetch report', !!r.error && /Not authorised/.test(r.error), r.error);
await db.query(`update suppliers set approved=true where user_id=$1`, [U.supplier]);
r = await denied(U.supplier, `select ghfa_number, risk_band, score from supplier_farmer_directory`);
ok('approved supplier sees only RATED farmers w/ band', r.rows?.length === 1 && r.rows[0].risk_band === 'Low', JSON.stringify(r));
r = await denied(U.supplier, `select supplier_farm_report($1,'report_downloaded') as rep`, [F1]);
const rep = r.rows?.[0]?.rep;
ok('report builds', !!rep && rep.rating?.riskBand === 'Low' && rep.farms?.[0]?.primaryCrop === 'Maize' && rep.farms[0].review?.performanceRatio == 1.09, r.error || JSON.stringify(rep?.farms?.[0]?.review));
ok('report hides Ghana Card', !JSON.stringify(rep).includes('GHA-1'));
ok('report hides phone before any accepted supply', rep.farmer.contact === null);
ok('report lists previous crops and cooperative', rep.farms[0].previousCrops.length === 3 && rep.farmer.cooperatives.length === 1);
r = await denied(U.supplier, `select supplier_farm_report($1)`, [F2]);
ok('unrated farmer report refused', !!r.error && /not been rated/.test(r.error), r.error);
r = await denied(U.farmer, `select action, supplier_name from farmer_viewers`);
ok('farmer sees who viewed', r.rows?.length === 1 && r.rows[0].supplier_name === 'AgroInputs Ltd' && r.rows[0].action === 'report_downloaded', JSON.stringify(r));
r = await denied(U.supplier, `insert into supplier_views (supplier_id, farmer_id, action) values ((select id from suppliers where user_id='${U.supplier}'), '${F1}', 'viewed')`);
ok('supplier cannot forge view rows', !!r.error);
r = await denied(U.supplier, `update suppliers set approved=true where user_id='${U.supplier2}'`);
ok('supplier cannot approve another supplier', r.affected === 0, JSON.stringify(r));
r = await denied(U.supplier2, `update suppliers set approved=true where user_id='${U.supplier2}'`);
ok('supplier cannot self-approve', !!r.error || r.affected === 0, JSON.stringify(r));
r = await denied(U.farmer, `update risk_assessments set score=99`);
ok('farmer cannot edit rating', r.affected === 0);
r = await denied(U.farmer, `insert into user_roles values ('${U.rando}','admin')`);
ok('farmer cannot grant roles', !!r.error);
r = await denied(U.rando, `insert into farmers (full_name, user_id) values ('x','${U.rando}')`);
ok('user without farmer role cannot register as farmer', !!r.error);
r = await denied(U.admin, `select count(*)::int n from farmers`);
ok('admin sees all farmers', r.rows?.[0]?.n === 3);
r = await denied(U.farmer, `select * from legacy_farmers`);
ok('legacy tables sealed', !!r.error);

// supply flow
const sup = (await one(`select id from suppliers where user_id=$1`, [U.supplier])).id;
const season = (await one(`select id from seasons where name='Main' and year=2026`)).id;
const prod = (await one(`select id from input_products where name='Urea'`)).id;
r = await denied(U.supplier, `insert into supplies (supplier_id, farmer_id, season_id, due_on) values ('${sup}','${F1}',${season},'2026-12-31') returning id`);
const sid = r.rows?.[0]?.id;
ok('approved supplier creates offer', !!sid, r.error);
r = await denied(U.supplier, `insert into supply_items values ('${sid}',${prod},10,350)`);
ok('supplier adds items to own offer', !r.error, r.error);
r = await denied(U.supplier2, `insert into supplies (supplier_id, farmer_id, season_id) values ('${sup}','${F1}',${season})`);
ok('other supplier cannot offer as someone else', !!r.error);
r = await denied(U.supplier, `update supplies set state='delivered', delivered_on=current_date where id='${sid}'`);
ok('cannot deliver before farmer accepts', !!r.error && /Invalid supply state/.test(r.error), r.error);
r = await denied(U.supplier, `update supplies set state='accepted' where id='${sid}'`);
ok('supplier cannot accept on farmer’s behalf', !!r.error, r.error);
r = await denied(U.farmer, `select supplier_name, state, total_due_ghs from farmer_supply_offers`);
ok('farmer sees offer with total 3500', r.rows?.length === 1 && Number(r.rows[0].total_due_ghs) === 3500, JSON.stringify(r));
r = await denied(U.farmer, `select respond_to_supply('${sid}', true)`);
ok('farmer accepts', !r.error, r.error);
r = await denied(U.farmer, `select respond_to_supply('${sid}', false)`);
ok('farmer cannot answer twice', !!r.error);
r = await denied(U.supplier, `select supplier_farm_report($1) as rep`, [F1]);
ok('phone revealed after acceptance', r.rows?.[0]?.rep?.farmer?.contact?.phone === '+233 24', JSON.stringify(r.rows?.[0]?.rep?.farmer?.contact));
r = await denied(U.supplier, `update supplies set state='delivered', delivered_on=current_date, due_on=current_date + 30 where id='${sid}'`);
ok('supplier marks delivered', !r.error, r.error);
r = await denied(U.supplier, `insert into repayments (supply_id, amount_ghs) values ('${sid}', 1000)`);
ok('supplier records repayment', !r.error, r.error);
r = await denied(U.supplier, `select repayment_status, balance_ghs from supply_balances`);
ok('status partial, balance 2500', r.rows?.[0]?.repayment_status === 'partial' && Number(r.rows[0].balance_ghs) === 2500, JSON.stringify(r));
r = await denied(U.supplier, `delete from repayments`);
ok('repayments are append-only for suppliers', r.affected === 0, JSON.stringify(r));
r = await denied(U.supplier, `insert into supply_items values ('${sid}',${prod},1,1)`);
ok('items locked after offer stage', !!r.error || r.affected === 0, JSON.stringify(r));
await db.query(`insert into repayments (supply_id, amount_ghs) values ('${sid}', 2500)`);
ok('fully repaid -> complete', (await one(`select repayment_status from supply_balances`)).repayment_status === 'complete');
// defaulted
const sid2 = (await one(`insert into supplies (supplier_id,farmer_id,season_id,state,delivered_on,due_on) values ('${sup}','${F1}',${season},'delivered','2026-01-01','2026-02-01') returning id`)).id;
await db.query(`insert into supply_items values ('${sid2}',${prod},2,100)`);
ok('overdue unpaid -> defaulted', (await one(`select repayment_status from supply_balances where supply_id='${sid2}'`)).repayment_status === 'defaulted');
r = await denied(U.supplier, `select supplies_delivered, supplies_repaid, supplies_defaulted, outstanding_ghs from supplier_farmer_directory`);
ok('directory carries repayment record', r.rows?.[0]?.supplies_delivered === 2 && r.rows[0].supplies_repaid === 1 && r.rows[0].supplies_defaulted === 1 && Number(r.rows[0].outstanding_ghs) === 200, JSON.stringify(r));
r = await denied(U.supplier2, `select count(*)::int n from supplies`);
ok('other supplier cannot see these supplies', r.rows?.[0]?.n === 0);
r = await denied(U.farmer, `select ensure_district('Ashanti','Kumasi')`);
ok('farmer can add a district', !r.error, r.error);
r = await denied(U.supplier, `select ensure_district('Ashanti','Obuasi')`);
ok('supplier cannot add districts', !!r.error);
r = await denied(U.farmer, `insert into districts (region_id,name) values (1,'Hack')`);
ok('lookups are not directly writable', !!r.error);
ok('anon has no table access', (await one(`select has_table_privilege('anon','farmers','select') a, has_function_privilege('anon','supplier_farm_report(uuid,text)','execute') b`)).a === false);


// ---- transactional writers ------------------------------------------------
ok('region kept via Unspecified district', (await one(`select count(*)::int n from farms fm join districts d on d.id=fm.district_id where d.name='Unspecified'`)).n === 1);
const payload = {
  season: { name: 'Main', year: 2026 },
  soilTest: { testedOn: '2026-06-01', source: 'manual', ph: 6.1, nitrogen: 0.2, phosphorus: 20, potassium: 150, organicMatter: 2.5, moisture: 22, texture: 'clay', depth: 'deep', fertilityScore: 66, fertilizerRecommendation: 'Urea', cropSuitability: [{ crop: 'Sorghum', score: 70 }], fertilizerPlan: [{ product: 'Urea', quantity: 5, timing: 'week 4', cost: 900 }] },
  observation: { observedOn: '2026-06-01', ndvi: 0.55, vhiDroughtStatus: 'mild', soilMoistureIndex: 40, rainfallPattern: 'unimodal', annualRainfallMm: 900, droughtRisk: 'medium', floodRisk: 'low', imagerySource: 'Sentinel-2' },
  review: { reviewedOn: '2026-06-02', expectedYieldTHa: 2.8, benchmarkYieldTHa: 3.5, extensionComplianceScore: 70, pestControlCapacity: 'low', fieldNotes: 'dry spell', extensionOfficer: 'Officer B' },
  assessment: { score: 55.5, profitCapacityGhs: 9000, recommendedCreditLimitGhs: 5000, repaymentPeriodMonths: 9, modelVersion: 'rules-v2', factors: { soil_fertility: 0.66, ndvi_health: 0.55, not_a_factor: 0.1 }, recommendations: ['Plant early', 'Add compost'] },
};
r = await denied(U.supplier, `select admin_save_rating((select id from public.farms where farmer_id='${F2}'), $1)`, [JSON.stringify(payload)]);
ok('supplier cannot issue ratings', !!r.error && /Not authorised/.test(r.error), r.error);
r = await denied(U.admin, `select admin_save_rating((select id from public.farms where farmer_id='${F2}'), $1) as id`, [JSON.stringify(payload)]);
ok('admin issues rating + evidence atomically', !!r.rows?.[0]?.id, r.error);
const counts = await one(`select
  (select count(*) from risk_assessments where farm_id=(select id from farms where farmer_id='${F2}'))::int a,
  (select count(*) from soil_tests st join farms f on f.id=st.farm_id where f.farmer_id='${F2}')::int s,
  (select count(*) from satellite_observations o join farms f on f.id=o.farm_id where f.farmer_id='${F2}')::int o,
  (select count(*) from farm_reviews v join farms f on f.id=v.farm_id where f.farmer_id='${F2}')::int v,
  (select count(*) from risk_assessment_factors where assessment_id=(select id from risk_assessments where farm_id=(select id from farms where farmer_id='${F2}')))::int f`);
ok('all evidence rows written, unknown factor dropped', counts.a === 1 && counts.s === 1 && counts.o === 1 && counts.v === 1 && counts.f === 2, JSON.stringify(counts));
const bad = JSON.parse(JSON.stringify(payload));
bad.soilTest.texture = 'cheese';
r = await denied(U.admin, `select admin_save_rating((select id from public.farms where farmer_id='${F2}'), $1)`, [JSON.stringify(bad)]);
const after = await one(`select (select count(*) from risk_assessments where farm_id=(select id from farms where farmer_id='${F2}'))::int a, (select count(*) from satellite_observations)::int o`);
ok('invalid evidence rolls the whole write back', !!r.error && after.a === 1 && after.o === 2, JSON.stringify({ err: r.error, after }));
r = await denied(U.supplier, `select ghfa_number from supplier_farmer_directory order by 1`);
ok('newly rated farmer appears in directory', r.rows?.length === 2, JSON.stringify(r.rows));
r = await denied(U.admin, `select admin_add_demo_plot($1) as id`, [JSON.stringify({ agroZone: 'Forest Zone', crop: 'Maize', variety: 'Mamaba', seasonName: 'Main', year: 2026, yieldTHa: 4.1, productionCostGhs: 3000, marketPriceGhs: 5200, extensionOfficer: 'Officer B', fertilizers: [{ product: 'NPK', quantity: 3, cost: 700 }, { product: 'Urea', quantity: 2, cost: 400 }] })]);
ok('admin adds demo plot with fertilizer lines', !!r.rows?.[0]?.id && (await one('select count(*)::int n from demo_plot_fertilizers')).n === 3, r.error);
r = await denied(U.farmer, `select admin_add_demo_plot('{}')`);
ok('farmer cannot add demo plots', !!r.error);

// ---- offers via RPC and role-scoped views ---------------------------------
r = await denied(U.supplier2, `select create_supply_offer('${F1}', current_date + 30, 'x', '[{"productId":${prod},"quantity":1,"unitPriceGhs":10}]'::jsonb)`);
ok('unapproved supplier cannot create offers', !!r.error && /Not authorised/.test(r.error), r.error);
r = await denied(U.supplier, `select create_supply_offer('${F3}', current_date + 30, 'x', '[{"productId":${prod},"quantity":1,"unitPriceGhs":10}]'::jsonb)`);
ok('cannot offer to an unrated farmer', !!r.error && /not been rated/.test(r.error), r.error);
r = await denied(U.supplier, `select create_supply_offer('${F1}', current_date - 1, 'x', '[{"productId":${prod},"quantity":1,"unitPriceGhs":10}]'::jsonb)`);
ok('past due date refused', !!r.error && /future/.test(r.error), r.error);
r = await denied(U.supplier, `select create_supply_offer('${F1}', current_date + 30, 'Season inputs', '[]'::jsonb)`);
ok('empty offer refused', !!r.error);
r = await denied(U.supplier, `select create_supply_offer('${F1}', current_date + 30, 'Season inputs', '[{"productId":${prod},"quantity":4,"unitPriceGhs":350},{"productId":${prod + 1},"quantity":2,"unitPriceGhs":100}]'::jsonb) as id`);
const oid = r.rows?.[0]?.id;
ok('approved supplier creates offer with items atomically', !!oid, r.error);
r = await denied(U.supplier, `select farmer_name, ghfa_number, total_due_ghs, jsonb_array_length(items) n from supplier_supply_list where supply_id='${oid}'`);
ok('supplier list shows farmer name and items', r.rows?.[0]?.farmer_name === 'Kwame Asante' && Number(r.rows[0].total_due_ghs) === 1600 && r.rows[0].n === 2, JSON.stringify(r));
r = await denied(U.supplier2, `select * from supplier_supply_list`);
ok('other supplier sees none of it', r.rows?.length === 0);
r = await denied(U.farmer, `select supplier_name, jsonb_array_length(items) n from farmer_supply_offers where supply_id='${oid}'`);
ok('farmer sees offer items', r.rows?.[0]?.n === 2, JSON.stringify(r));
r = await denied(U.farmer, `select * from supplier_supply_list`);
ok('farmer cannot read supplier list view', r.rows?.length === 0);


// ---- supplier reliability ---------------------------------------------------
const reliability = async (uid) => denied(uid, `select band, accepted_count, delivered_count, withdrawn_after_accept_count, timed_count, on_time_count from supplier_reliability`);
r = await reliability(U.supplier);
ok('few settled orders -> New', r.rows?.length === 1 && r.rows[0].band === 'New', JSON.stringify(r.rows));

const mkOffer = async () => {
  const x = await denied(U.supplier, `select create_supply_offer('${F1}', current_date + 30, 'r', '[{"productId":${prod},"quantity":1,"unitPriceGhs":10}]'::jsonb) as id`);
  return x.rows?.[0]?.id;
};
const accept = (id) => denied(U.farmer, `select respond_to_supply('${id}', true)`);
const o2 = await mkOffer(), o3 = await mkOffer(), o4 = await mkOffer();
await accept(o2); await accept(o3); await accept(o4);
const acc = await one(`select accepted_on from supplies where id='${o2}'`);
ok('acceptance date recorded by the farmer answer', String(acc.accepted_on).length > 0 && acc.accepted_on !== null);

r = await denied(U.supplier, `update supplies set accepted_on = current_date - 30 where id='${o2}'`);
ok('supplier cannot edit the acceptance date', !!r.error && /acceptance date/.test(r.error), r.error);

r = await denied(U.supplier, `update supplies set state='delivered', delivered_on = current_date - 20, due_on = current_date + 30 where id='${o2}'`);
const delivered = await one(`select delivered_on = current_date as today from supplies where id='${o2}'`);
ok('back-dated delivery date is overwritten with today', !r.error && delivered.today === true, r.error);
r = await denied(U.supplier, `update supplies set delivered_on = current_date - 20 where id='${o2}'`);
ok('delivered supply cannot be edited afterwards', !!r.error && /cannot be changed/.test(r.error), r.error);
r = await denied(U.supplier, `update supplies set state='delivered', due_on = current_date + 30 where id='${o3}'`);
ok('second delivery', !r.error, r.error);
r = await reliability(U.supplier);
ok('4 delivered, none withdrawn, all on time -> Reliable', r.rows?.[0]?.band === 'Reliable' && r.rows[0].delivered_count === 4 && r.rows[0].on_time_count >= 2, JSON.stringify(r.rows));

r = await denied(U.supplier, `update supplies set state='cancelled' where id='${o4}'`);
ok('supplier withdraws an accepted order', !r.error, r.error);
r = await reliability(U.supplier);
ok('withdrawing after acceptance drops to Fair (4 of 5)', r.rows?.[0]?.band === 'Fair' && r.rows[0].withdrawn_after_accept_count === 1, JSON.stringify(r.rows));

const o5 = await mkOffer();
r = await denied(U.supplier, `update supplies set state='cancelled' where id='${o5}'`);
r = await reliability(U.supplier);
ok('withdrawing an unanswered offer is not held against them', r.rows?.[0]?.withdrawn_after_accept_count === 1 && r.rows[0].band === 'Fair', JSON.stringify(r.rows));

r = await denied(U.farmer, `select supplier_name, supplier_reliability, supplier_delivered_count from farmer_supply_offers where supply_id='${o2}'`);
ok('farmer sees the supplier band on the offer', r.rows?.[0]?.supplier_reliability === 'Fair' && r.rows[0].supplier_delivered_count === 4, JSON.stringify(r.rows));
r = await denied(U.farmer, `select * from supplier_reliability`);
ok('farmer cannot read the reliability view directly', r.rows?.length === 0);
r = await denied(U.farmer, `select * from supplier_reliability_calc`);
ok('calculation view is not readable by app users', !!r.error);
r = await denied(U.supplier2, `select supplier_id from supplier_reliability`);
ok('another supplier sees only their own row', r.rows?.length === 1 && r.rows[0].supplier_id !== sup, JSON.stringify(r.rows));
r = await denied(U.admin, `select count(*)::int n from supplier_reliability`);
ok('admin sees every supplier', r.rows?.[0]?.n === 2, JSON.stringify(r.rows));
ok('anon has no access to reliability', (await one(`select has_table_privilege('anon','supplier_reliability','select') a`)).a === false);

// A poor supplier: accepts then withdraws most orders.
const poorSupplier = (await one(`select id from suppliers where user_id='${U.supplier2}'`)).id;
await db.query(`update suppliers set approved=true where id='${poorSupplier}'`);
for (const st of ['cancelled', 'cancelled', 'cancelled', 'delivered']) {
  await db.query(`insert into supplies (supplier_id,farmer_id,season_id,state,accepted_on,delivered_on,due_on) values ('${poorSupplier}','${F1}',${season},'${st}',current_date - 3,${st === 'delivered' ? 'current_date' : 'null'},${st === 'delivered' ? 'current_date + 5' : 'null'})`);
}
r = await denied(U.supplier2, `select band from supplier_reliability`);
ok('mostly withdrawn after acceptance -> Poor', r.rows?.[0]?.band === 'Poor', JSON.stringify(r.rows));


// ---- several farms per farmer ------------------------------------------------
const firstFarm = (await one(`select id from farms where farmer_id='${F1}'`)).id;
r = await denied(U.farmer, `insert into farms (farmer_id, name, size_ha, land_tenure) values ('${F1}', 'River field', 2, 'lease') returning id`);
const secondFarm = r.rows?.[0]?.id;
ok('farmer adds a second farm', !!secondFarm, r.error);
r = await denied(U.farmer, `insert into farms (farmer_id, name, size_ha) values ('${F1}', 'River field', 1)`);
ok('farm names are unique per farmer', !!r.error, r.error);
r = await denied(U.farmer, `insert into farms (farmer_id, name, size_ha) values ('${F2}', 'Not mine', 1)`);
ok("farmer cannot add a farm to someone else", !!r.error, r.error);
r = await denied(U.supplier, `insert into farms (farmer_id, name, size_ha) values ('${F1}', 'Sneaky', 1)`);
ok('supplier cannot add farms', !!r.error);

r = await denied(U.farmer, `select name from farms order by created_at`);
ok('farmer sees both of their farms', r.rows?.length === 2 && r.rows[1].name === 'River field', JSON.stringify(r.rows));

// unrated farm does not change the overall rating
r = await denied(U.farmer, `select risk_band, score, rated_farms, total_farms from farmer_overall_rating`);
ok('unrated farm does not dilute the overall rating', r.rows?.[0]?.rated_farms === 1 && r.rows[0].total_farms === 2 && Number(r.rows[0].score) === 74, JSON.stringify(r.rows));

// rate the second farm: 2 ha, score 50
const rate2 = { season: { name: 'Main', year: 2026 }, assessment: { score: 50, profitCapacityGhs: 4000, recommendedCreditLimitGhs: 3000, repaymentPeriodMonths: 6, modelVersion: 'rules-v2', factors: { soil_fertility: 0.5 }, recommendations: ['Rotate crops'] } };
r = await denied(U.admin, `select admin_save_rating('${secondFarm}', $1) as id`, [JSON.stringify(rate2)]);
ok('admin rates the second farm on its own', !!r.rows?.[0]?.id, r.error);
r = await denied(U.farmer, `select score, risk_band, recommended_credit_limit_ghs, repayment_period_months, rated_farms, total_farms from farmer_overall_rating`);
const ovr = r.rows?.[0];
// (74 * 5.5 + 50 * 2) / 7.5 = 67.60 ; credit 24000 + 3000 ; period (12*5.5 + 6*2)/7.5 = 10.4 -> 10
ok('overall score is weighted by farm size', Number(ovr?.score) === 67.6 && ovr.risk_band === 'Medium', JSON.stringify(ovr));
ok('credit limits add up, period is size-weighted', Number(ovr.recommended_credit_limit_ghs) === 27000 && ovr.repayment_period_months === 10 && ovr.rated_farms === 2, JSON.stringify(ovr));

// gaming: editing a farm's size after rating cannot change its weight
r = await denied(U.farmer, `update farms set size_ha = 50 where id='${firstFarm}'`);
r = await denied(U.farmer, `select score from farmer_overall_rating`);
ok('changing a farm size later does not move the overall rating', Number(r.rows?.[0]?.score) === 67.6, JSON.stringify(r.rows));
await denied(U.farmer, `update farms set size_ha = 5.5 where id='${firstFarm}'`);

// gaming: deleting a weak, rated farm
r = await denied(U.farmer, `delete from farms where id='${secondFarm}'`);
const still = await one(`select count(*)::int n from farms where id='${secondFarm}'`);
ok('farmer cannot delete a rated farm', still.n === 1, JSON.stringify(r));
r = await denied(U.farmer, `insert into farms (farmer_id, name, size_ha) values ('${F1}', 'Scratch', 1) returning id`);
const scratch = r.rows?.[0]?.id;
r = await denied(U.farmer, `delete from farms where id='${scratch}'`);
ok('farmer can delete a farm that has not been rated', (await one(`select count(*)::int n from farms where id='${scratch}'`)).n === 0, r.error);

// supplier side
r = await denied(U.supplier, `select farms_count, size_ha, rated_farms, risk_band, score, primary_crop from supplier_farmer_directory where ghfa_number = 1`);
ok('directory shows one row per farmer with totals', r.rows?.length === 1 && r.rows[0].farms_count === 2 && Number(r.rows[0].size_ha) === 7.5 && r.rows[0].rated_farms === 2 && Number(r.rows[0].score) === 67.6, JSON.stringify(r.rows));
r = await denied(U.supplier, `select supplier_farm_report('${F1}') as rep`);
const rep2 = r.rows?.[0]?.rep;
ok('report lists every farm with its own rating', rep2?.farms?.length === 2 && rep2.rating.farmsRated === 2 && rep2.rating.riskBand === 'Medium' && rep2.farms.every((x) => x.rating), r.error || JSON.stringify(rep2?.rating));
ok('report orders farms largest first', rep2.farms[0].name === 'Main farm' && Number(rep2.farms[1].sizeHa) === 2, JSON.stringify(rep2.farms.map((x) => x.name)));
r = await denied(U.farmer, `select * from farmer_overall_rating_calc`);
ok('overall calculation view is not readable by app users', !!r.error);
ok('anon has no access to the overall rating or directory',
  (await one(`select has_table_privilege('anon','farmer_overall_rating','select') a, has_table_privilege('anon','supplier_farmer_directory','select') b`)).a === false);
r = await denied(U.rando, `select count(*)::int n from farmer_overall_rating`);
ok('a user who is neither farmer, admin nor approved supplier sees no ratings', r.rows?.[0]?.n === 0, JSON.stringify(r));

// ---- extension officer ----------------------------------------------------------
const OFF = '66666666-6666-6666-6666-666666666666';
// An officer signs up by themselves: they get the role but nothing is open until approval.
await db.query(`insert into auth.users (id,email,raw_user_meta_data) values ($1,'o@x.com',$2)`,
  [OFF, JSON.stringify({ role: 'extension_officer', full_name: 'Officer Mensah', phone: '+233 24 000 0000', organisation: 'Ejura District Office' })]);
ok('officer sign-up creates the role and a pending account',
  (await one(`select role from user_roles where user_id=$1`, [OFF]))?.role === 'extension_officer' &&
  (await one(`select approved, organisation, name from officer_accounts where user_id=$1`, [OFF])).approved === false);
r = await denied(OFF, `select count(*)::int n from farmers`);
ok('a pending officer sees no farmers', r.rows?.[0]?.n === 0, JSON.stringify(r));
r = await denied(OFF, `select count(*)::int n from farm_reviews`);
ok('a pending officer sees no field reviews', r.rows?.[0]?.n === 0, JSON.stringify(r));
r = await denied(OFF, `select count(*)::int n from farmer_overall_rating`);
ok('a pending officer sees no ratings', r.rows?.[0]?.n === 0, JSON.stringify(r));
r = await denied(OFF, `select record_field_visit('${firstFarm}', $1) as id`, [JSON.stringify({ expected_yield_t_ha: 1, benchmark_yield_t_ha: 1, extension_compliance_score: 50, pest_control_capacity: 'low' })]);
ok('a pending officer cannot record a visit', !!r.error, r.error);
r = await denied(OFF, `select status from (select approved as status from officer_accounts) s`);
ok('a pending officer can read their own account status', r.rows?.length === 1 && r.rows[0].status === false, JSON.stringify(r));
r = await denied(OFF, `update officer_accounts set approved = true`);
ok('an officer cannot approve themselves', (await one(`select approved from officer_accounts where user_id=$1`, [OFF])).approved === false, JSON.stringify(r));
r = await denied(OFF, `select admin_set_officer_approved($1, true)`, [OFF]);
ok('an officer cannot call the approval function', !!r.error, r.error);
r = await denied(U.farmer, `select admin_set_officer_approved($1, true)`, [OFF]);
ok('a farmer cannot approve an officer', !!r.error, r.error);
r = await denied(U.farmer, `select count(*)::int n from officer_accounts`);
ok('farmers cannot read officer accounts', r.rows?.[0]?.n === 0, JSON.stringify(r));
r = await denied(U.admin, `select admin_set_officer_approved($1, true)`, [OFF]);
ok('the team approves an officer', !r.error && (await one(`select approved from officer_accounts where user_id=$1`, [OFF])).approved === true, r.error);
const offName = await one(`select id, name from extension_officers where user_id=$1`, [OFF]);
ok('approval links the officer to a name for their visits', offName?.name === 'Officer Mensah', JSON.stringify(offName));
await denied(U.admin, `select admin_set_officer_approved($1, true)`, [OFF]);
ok('approving twice adds no second name', (await one(`select count(*)::int n from extension_officers where user_id=$1`, [OFF])).n === 1);
// suspending shuts the door again
await denied(U.admin, `select admin_set_officer_approved($1, false)`, [OFF]);
r = await denied(OFF, `select count(*)::int n from farmers`);
ok('a suspended officer sees no farmers again', r.rows?.[0]?.n === 0, JSON.stringify(r));
await denied(U.admin, `select admin_set_officer_approved($1, true)`, [OFF]);
// an officer granted by hand needs no approval row
const HAND = '77777777-7777-7777-7777-777777777777';
await db.query(`insert into auth.users (id,email,raw_user_meta_data) values ($1,'h@x.com','{}')`, [HAND]);
await db.query(`insert into user_roles values ($1,'extension_officer')`, [HAND]);
r = await denied(HAND, `select count(*)::int n from farmers`);
ok('an officer granted by hand works without an approval row', r.rows?.[0]?.n === 3, JSON.stringify(r));
await db.exec(`delete from user_roles where user_id='${HAND}'`);

r = await denied(OFF, `select current_app_role() as role`);
ok('officer role is reported by current_app_role', r.rows?.[0]?.role === 'extension_officer', JSON.stringify(r));
r = await denied(OFF, `select count(*)::int n from farmers`);
ok('officer reads every farmer', r.rows?.[0]?.n === 3, JSON.stringify(r));
r = await denied(OFF, `select count(*)::int n from farms`);
ok('officer reads every farm', r.rows?.[0]?.n >= 3, JSON.stringify(r));
r = await denied(OFF, `select count(*)::int n from risk_assessments`);
ok('officer reads ratings', r.rows?.[0]?.n >= 1, JSON.stringify(r));
r = await denied(OFF, `select count(*)::int n from soil_tests`);
ok('officer reads soil tests', r.rows?.[0]?.n >= 1, JSON.stringify(r));
r = await denied(OFF, `select count(*)::int n from farmer_overall_rating`);
ok('officer reads overall ratings', r.rows?.[0]?.n >= 1, JSON.stringify(r));

// what an officer must not see or do
r = await denied(OFF, `select count(*)::int n from supplies`);
ok('officer cannot see supplies', r.rows?.[0]?.n === 0, JSON.stringify(r));
r = await denied(OFF, `select count(*)::int n from repayments`);
ok('officer cannot see repayments', r.rows?.[0]?.n === 0, JSON.stringify(r));
r = await denied(OFF, `select count(*)::int n from suppliers`);
ok('officer cannot see supplier accounts', r.rows?.[0]?.n === 0, JSON.stringify(r));
r = await denied(OFF, `select count(*)::int n from user_roles`);
ok('officer sees only their own role row', r.rows?.[0]?.n === 1, JSON.stringify(r));
r = await denied(OFF, `update user_roles set role='admin' where user_id=$1`, [OFF]);
ok('officer cannot promote themselves', (await one(`select role from user_roles where user_id=$1`, [OFF])).role === 'extension_officer', JSON.stringify(r));
r = await denied(OFF, `update farms set size_ha = 99 where id='${firstFarm}'`);
ok('officer cannot change a farm', Number((await one(`select size_ha from farms where id='${firstFarm}'`)).size_ha) === 5.5, JSON.stringify(r));
r = await denied(OFF, `update farmers set full_name = 'Hacked' where ghfa_number = 1`);
ok('officer cannot change a farmer', (await one(`select full_name from farmers where ghfa_number=1`)).full_name === 'Kwame Asante', JSON.stringify(r));
r = await denied(OFF, `delete from farms where id='${secondFarm}'`);
ok('officer cannot delete a farm', (await one(`select count(*)::int n from farms where id='${secondFarm}'`)).n === 1, JSON.stringify(r));
r = await denied(OFF, `insert into farm_reviews (farm_id, expected_yield_t_ha, benchmark_yield_t_ha, extension_compliance_score, pest_control_capacity) values ('${firstFarm}', 1, 1, 50, 'low')`);
ok('officer cannot write a review directly', !!r.error, JSON.stringify(r));
r = await denied(OFF, `insert into field_boundaries (farm_id, geometry, source) values ('${secondFarm}', '{"type":"Polygon","coordinates":[[[0,0],[0,1],[1,1],[0,0]]]}', 'kml')`);
ok('officer cannot add field boundaries', !!r.error, JSON.stringify(r));
r = await denied(OFF, `select admin_save_rating('${secondFarm}', $1) as id`, [JSON.stringify(rate2)]);
ok('officer cannot rate a farm', !!r.error, JSON.stringify(r));
r = await denied(OFF, `select admin_add_demo_plot($1) as id`, [JSON.stringify({ agroZone: 'Forest Zone', crop: 'Maize', variety: 'x', yieldTHa: 1 })]);
ok('officer cannot add model farms', !!r.error, JSON.stringify(r));
r = await denied(OFF, `update suppliers set approved = true`);
ok('officer cannot approve suppliers', r.affected === 0 || !!r.error, JSON.stringify(r));
r = await denied(OFF, `select supplier_farm_report('${F1}') as rep`);
ok('officer cannot open the supplier report', !!r.error, JSON.stringify(r));

// the one thing an officer writes
const visit = { expected_yield_t_ha: 3.2, benchmark_yield_t_ha: 3.5, extension_compliance_score: 70, pest_control_capacity: 'high', field_notes: 'Weeds under control.' };
const reviewsBefore = (await one(`select count(*)::int n from farm_reviews where farm_id='${firstFarm}'`)).n;
const soilBefore = (await one(`select count(*)::int n from soil_tests where farm_id='${firstFarm}'`)).n;
r = await denied(OFF, `select record_field_visit('${firstFarm}', $1, $2) as id`, [JSON.stringify(visit), JSON.stringify({ ph: 6.1, texture: 'loamy', nitrogen: '' })]);
ok('officer records a field visit', !!r.rows?.[0]?.id, r.error);
const added = await one(`select extension_officer_id, field_notes, pest_control_capacity from farm_reviews where farm_id='${firstFarm}' order by created_at desc limit 1`);
ok('visit is credited to the officer', added.extension_officer_id === offName.id && added.field_notes === 'Weeds under control.', JSON.stringify(added));
ok('visit added one review and one soil test',
  (await one(`select count(*)::int n from farm_reviews where farm_id='${firstFarm}'`)).n === reviewsBefore + 1 &&
  (await one(`select count(*)::int n from soil_tests where farm_id='${firstFarm}'`)).n === soilBefore + 1);
r = await denied(OFF, `select record_field_visit('${firstFarm}', $1) as id`, [JSON.stringify({ ...visit, extension_compliance_score: 150 })]);
ok('a visit with an impossible score is refused and leaves nothing behind', !!r.error &&
  (await one(`select count(*)::int n from farm_reviews where farm_id='${firstFarm}'`)).n === reviewsBefore + 1, r.error);
r = await denied(OFF, `select record_field_visit('${firstFarm}', $1, $2) as id`, [JSON.stringify(visit), JSON.stringify({ ph: 99 })]);
ok('a bad soil value rolls the whole visit back', !!r.error &&
  (await one(`select count(*)::int n from farm_reviews where farm_id='${firstFarm}'`)).n === reviewsBefore + 1, r.error);
r = await denied(U.farmer, `select record_field_visit('${firstFarm}', $1) as id`, [JSON.stringify(visit)]);
ok('a farmer cannot record a field visit', !!r.error, r.error);
r = await denied(U.supplier, `select record_field_visit('${firstFarm}', $1) as id`, [JSON.stringify(visit)]);
ok('a supplier cannot record a field visit', !!r.error, r.error);
ok('anon cannot run record_field_visit', (await one(`select has_function_privilege('anon','record_field_visit(uuid,jsonb,jsonb)','execute') a`)).a === false);

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures ? 1 : 0);
