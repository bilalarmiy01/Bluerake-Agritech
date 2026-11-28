/*
# Supplier reliability rating

Rates each supplier automatically from what they do after a farmer says yes:
do they deliver, and how quickly? Nothing is entered by hand and nothing is stored
beyond one new fact on each supply (the date the farmer accepted it).

## Rule
- "Settled" orders = delivered + withdrawn by the supplier after the farmer accepted.
- Delivered within 14 days of acceptance counts as on time.
- Fewer than 3 settled orders        -> New (not enough history)
- 90%+ delivered and 80%+ on time    -> Reliable
- 70%+ delivered                     -> Fair
- otherwise                          -> Poor

## Integrity
- The acceptance date is set only by the farmer's answer (respond_to_supply).
- The delivery date is set by the database to today when a supplier marks delivery,
  and cannot be edited afterwards, so it cannot be back-dated to look on time.

## Who sees what
- Farmers: the band and delivered count next to a supplier's name on their offers.
- A supplier: their own full figures. Admin: every supplier's.
- Nobody else, and the raw calculation view is not readable by app users.
*/

ALTER TABLE supplies ADD COLUMN accepted_on date;

-- Supplies accepted before this column existed keep a NULL date: they count as accepted
-- (their state says so) but are left out of the on-time share, rather than guessing a date.

CREATE OR REPLACE FUNCTION respond_to_supply(p_supply_id uuid, p_accept boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  UPDATE public.supplies
     SET state = CASE WHEN p_accept THEN 'accepted' ELSE 'declined' END,
         accepted_on = CASE WHEN p_accept THEN current_date END
   WHERE id = p_supply_id AND farmer_id = public.my_farmer_id() AND state = 'offered';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No open offer found';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION enforce_supply_transition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF public.is_admin() THEN RETURN new; END IF;
  IF new.supplier_id <> old.supplier_id OR new.farmer_id <> old.farmer_id OR new.season_id <> old.season_id THEN
    RAISE EXCEPTION 'A supply cannot change supplier, farmer or season';
  END IF;
  IF new.accepted_on IS DISTINCT FROM old.accepted_on AND public.current_app_role() IS DISTINCT FROM 'farmer' THEN
    RAISE EXCEPTION 'The acceptance date is set by the farmer''s answer';
  END IF;

  IF new.state = old.state THEN
    IF old.state IN ('declined', 'cancelled') THEN RAISE EXCEPTION 'This supply is closed'; END IF;
    IF old.state = 'delivered'
       AND (new.delivered_on IS DISTINCT FROM old.delivered_on OR new.due_on IS DISTINCT FROM old.due_on) THEN
      RAISE EXCEPTION 'A delivered supply cannot be changed';
    END IF;
    RETURN new;
  END IF;

  IF public.current_app_role() = 'farmer' AND old.state = 'offered' AND new.state IN ('accepted', 'declined') THEN
    RETURN new;
  END IF;
  IF public.current_app_role() = 'supplier' THEN
    IF old.state = 'offered' AND new.state = 'cancelled' THEN RETURN new; END IF;
    IF old.state = 'accepted' AND new.state = 'cancelled' THEN RETURN new; END IF;
    IF old.state = 'accepted' AND new.state = 'delivered' THEN
      new.delivered_on := current_date;   -- never trust a date typed by the supplier
      RETURN new;
    END IF;
  END IF;
  RAISE EXCEPTION 'Invalid supply state change: % to %', old.state, new.state;
END $$;

-- The calculation. Not readable by app users; exposed only through the filtered views below.
CREATE VIEW supplier_reliability_calc AS
WITH agg AS (
  SELECT
    s.id AS supplier_id,
    COUNT(*) FILTER (WHERE su.state IN ('accepted', 'delivered')
                        OR (su.state = 'cancelled' AND su.accepted_on IS NOT NULL)) AS accepted_count,
    COUNT(*) FILTER (WHERE su.state = 'delivered') AS delivered_count,
    COUNT(*) FILTER (WHERE su.state = 'cancelled' AND su.accepted_on IS NOT NULL) AS withdrawn_after_accept_count,
    COUNT(*) FILTER (WHERE su.state = 'delivered' AND su.accepted_on IS NOT NULL) AS timed_count,
    COUNT(*) FILTER (WHERE su.state = 'delivered' AND su.accepted_on IS NOT NULL
                        AND su.delivered_on - su.accepted_on <= 14) AS on_time_count
  FROM suppliers s
  LEFT JOIN supplies su ON su.supplier_id = s.id
  GROUP BY s.id
)
SELECT
  agg.*,
  CASE
    WHEN delivered_count + withdrawn_after_accept_count < 3 THEN 'New'
    WHEN delivered_count::numeric / (delivered_count + withdrawn_after_accept_count) >= 0.9
         AND (timed_count = 0 OR on_time_count::numeric / timed_count >= 0.8) THEN 'Reliable'
    WHEN delivered_count::numeric / (delivered_count + withdrawn_after_accept_count) >= 0.7 THEN 'Fair'
    ELSE 'Poor'
  END AS band
FROM agg;

REVOKE ALL ON supplier_reliability_calc FROM PUBLIC, anon, authenticated;

-- A supplier sees their own figures; the team sees everyone's.
CREATE VIEW supplier_reliability AS
SELECT c.supplier_id, c.band, c.accepted_count, c.delivered_count, c.withdrawn_after_accept_count,
       c.timed_count, c.on_time_count
FROM supplier_reliability_calc c
WHERE public.is_admin() OR c.supplier_id = public.my_supplier_id();

-- Farmers see the band next to each supplier's name.
CREATE OR REPLACE VIEW farmer_supply_offers AS
SELECT
  sb.supply_id, sup.name AS supplier_name, s.state, s.offered_on, s.delivered_on, s.due_on, s.note,
  sb.total_due_ghs, sb.total_paid_ghs, sb.balance_ghs, sb.repayment_status,
  (SELECT jsonb_agg(jsonb_build_object('product', p.name, 'unit', p.unit, 'quantity', i.quantity,
                                       'unitPriceGhs', i.unit_price_ghs) ORDER BY p.name)
     FROM supply_items i JOIN input_products p ON p.id = i.product_id WHERE i.supply_id = sb.supply_id) AS items,
  rel.band AS supplier_reliability,
  rel.delivered_count AS supplier_delivered_count
FROM supply_balances sb
JOIN supplies s ON s.id = sb.supply_id
JOIN suppliers sup ON sup.id = s.supplier_id
JOIN supplier_reliability_calc rel ON rel.supplier_id = s.supplier_id
WHERE s.farmer_id = public.my_farmer_id();

REVOKE ALL ON supplier_reliability FROM anon;
GRANT SELECT ON supplier_reliability TO authenticated;
