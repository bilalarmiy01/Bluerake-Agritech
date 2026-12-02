# BlueRake AgriTech Ghana

BlueRake rates every registered farmer **Low, Medium or High risk** so that input suppliers can decide who to supply
with seed, fertilizer and tools on credit. It records what was supplied and whether it was repaid, and that record
feeds back into the next rating. BlueRake is not a lender: it does not hold money, supply inputs, or decide who gets
inputs.

## Who uses it

| Role | Where | What they do |
| --- | --- | --- |
| Farmer | `/farmer` | Registers, sees their rating and how to improve it, answers supplier offers, sees repayments and who has looked at their profile |
| Input supplier | `/supplier` | Browses rated farmers, opens or downloads a farm report, offers inputs, records deliveries and repayments |
| BlueRake team (admin) | `/admin` | Registers farmers, enters field findings and issues ratings, maps fields, approves suppliers, manages model farms |

Each portal is reachable only by its own role. Suppliers see nothing until a team member approves them.

## Setup

```bash
npm install
cp .env.example .env   # set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
npm run dev
```

### Database

The schema lives in `supabase/migrations/` and is in third normal form: every fact is stored once, and derived
values (risk band, repayment status and balance, farmer age, field area) are computed on read, never stored.

1. Apply the migrations to your Supabase project (`supabase db push`, or run the files in order in the SQL editor).
   `20261128000000_input_supplier_3nf_schema.sql` renames the old bank-shaped tables to `legacy_*`, seals them, and
   copies their data into the new tables. It does not drop anything. Drop the `legacy_*` tables in a later migration
   once you have checked the copy.
2. Create the first team member. Sign up in the app (as a farmer), then promote that user in the SQL editor:

   ```sql
   insert into user_roles (user_id, role)
   select id, 'admin' from auth.users where email = 'you@example.com'
   on conflict (user_id) do update set role = 'admin';
   ```

3. Approve suppliers from the **Suppliers** tab of the team console.
4. Extension officers sign in to a read-only **Field console** (`/officer`) that shows farmers, farms, evidence,
   ratings and model farms, and lets them record a farm visit (a field review and an optional soil sample). They cannot
   rate farms, change farmers or farms, approve suppliers or see supplies and repayments.

   Officers sign up themselves at `/register?as=officer` (linked from the sign-in and sign-up pages). They can sign in
   straight away but see nothing until a team member approves them from the **Officers** tab of the team console,
   because the role opens every farmer's contact details. Apply
   `20261201000000_extension_officer_role.sql` and `20261202000000_extension_officer_signup.sql` first.

   To skip the approval step for someone, grant the role by hand. The officer signs up in the app first, then:

   ```sql
   insert into user_roles (user_id, role)
   select id, 'extension_officer' from auth.users where email = 'officer@example.com'
   on conflict (user_id) do update set role = 'extension_officer';

   -- Optional: put their name on the visits they record.
   insert into extension_officers (name, user_id)
   select 'Officer Name', id from auth.users where email = 'officer@example.com'
   on conflict (name) do update set user_id = excluded.user_id;
   ```

   In the SQL editor, run each migration file whole, one after the other.

Data that only ever existed in a browser's localStorage (the previous version kept a local copy) cannot be recovered
by the migration.

### Tests

```bash
npm run test:db   # runs every migration on an in-memory Postgres and checks backfill, security rules and supply flow
```

## How the rating works

`src/services/centralIntelligence.ts` combines the farmer's own answers, the team's evidence (soil test, satellite
observation, extension review) and the supply and repayment record into a score from 0 to 100. Bands come from the
`risk_bands` table (Low from 70, Medium from 50). Once a farmer has at least one supply that is repaid or overdue, the
share repaid moves the score by up to 10 points either way. The team console's **Refresh** button recalculates a
rating from the latest repayments.

### Several farms per farmer

A farmer can have more than one farm and adds or changes them from their dashboard (the team can do the same from the
Farmers tab). Each farm has its own soil, satellite, extension and field-map evidence and is **rated on its own**. The
farmer's overall rating is derived by the database (the `farmer_overall_rating` view), never stored: the latest rating of each
rated farm, averaged by the farm's size at the time it was rated, with suggested credit limits added up. A farm that has
not been rated yet is not counted. A rated farm cannot be deleted by the farmer, and editing a farm's size later does not
change an old rating's weight, so neither can be used to lift the overall rating. Suppliers see one row per farmer in the
directory and each farm's own rating in the report.

### Supplier reliability

Suppliers get an automatic delivery record, never a manual score. Once a farmer accepts an offer, the supplier either
delivers it or withdraws it. Delivered within 14 days of acceptance counts as on time. With at least 3 settled orders:
90% or more delivered and mostly on time is **Reliable**, 70% or more is **Fair**, otherwise **Poor**; fewer than 3 is
**New**. Farmers see the band on each offer, suppliers see their own record, and the team sees every supplier's in the
Suppliers tab. The acceptance date is set by the farmer's answer and the delivery date by the database, so neither can
be edited to look better.

Known gaps: labour source, temperature trend and distance to market are not collected yet and use neutral values;
"default risk" is the inverse of the score and is not yet calibrated on real outcomes.
