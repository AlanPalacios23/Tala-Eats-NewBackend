-- Preserve ordinary accounting validation; add only explicit coupon LAB policy.
BEGIN;
DO $guard$ BEGIN IF current_database() <> 'tala_finance_v2_test' THEN RAISE EXCEPTION 'FINANCE_LAB_ONLY'; END IF; END $guard$;
CREATE OR REPLACE FUNCTION tala_finance_v2.valid_snapshot(s jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $fn$
DECLARE
  key text;
  money numeric;
  items numeric;
  commission numeric;
  merchant numeric;
  service numeric;
  delivery numeric;
  driver numeric;
  tip numeric;
  total numeric;
  platform numeric;
BEGIN
  IF s->>'policyVersion'='pilot-2026-12-v4-crece-platform-coupon-lab' THEN
    IF (SELECT count(*) FROM jsonb_object_keys(s))<>15 OR s->>'fulfillment' IS DISTINCT FROM 'pickup' OR
       jsonb_typeof(s->'originalTotalMinor') IS DISTINCT FROM 'string' OR
       jsonb_typeof(s->'discountMinor') IS DISTINCT FROM 'string' OR
       jsonb_typeof(s->'couponPercentBps') IS DISTINCT FROM 'string' OR
       (s->>'originalTotalMinor') !~ '^[1-9][0-9]{0,12} OR jsonb_typeof(s) IS DISTINCT FROM 'object' OR
     (s - ARRAY['currency','fulfillment','policyVersion','itemsMinor',
       'merchantCommissionMinor','merchantPayableMinor','serviceFeeMinor',
       'deliveryFeeMinor','driverPayableMinor','tipMinor','totalMinor',
       'platformGrossMinor'])<>'{}'::jsonb OR
     (SELECT count(*) FROM jsonb_object_keys(s))<>12 OR
     jsonb_typeof(s->'currency') IS DISTINCT FROM 'string' OR
     jsonb_typeof(s->'fulfillment') IS DISTINCT FROM 'string' OR
     jsonb_typeof(s->'policyVersion') IS DISTINCT FROM 'string' OR
     s->>'currency'<>'MXN' OR
     s->>'fulfillment' NOT IN ('pickup','delivery') OR
     (s->>'policyVersion') !~ '^[A-Za-z0-9_.:-]{1,96}$' THEN
    RETURN false;
  END IF;
  FOREACH key IN ARRAY ARRAY['itemsMinor','merchantCommissionMinor',
    'merchantPayableMinor','serviceFeeMinor','deliveryFeeMinor',
    'driverPayableMinor','tipMinor','totalMinor','platformGrossMinor']
  LOOP
    IF jsonb_typeof(s->key) IS DISTINCT FROM 'string'
      OR (s->>key) !~ '^(0|[1-9][0-9]{0,15})$' THEN RETURN false; END IF;
    money:=(s->>key)::numeric;
    IF money>1000000000000 THEN RETURN false; END IF;
  END LOOP;
  items:=(s->>'itemsMinor')::numeric;
  commission:=(s->>'merchantCommissionMinor')::numeric;
  merchant:=(s->>'merchantPayableMinor')::numeric;
  service:=(s->>'serviceFeeMinor')::numeric;
  delivery:=(s->>'deliveryFeeMinor')::numeric;
  driver:=(s->>'driverPayableMinor')::numeric;
  tip:=(s->>'tipMinor')::numeric;
  total:=(s->>'totalMinor')::numeric;
  platform:=(s->>'platformGrossMinor')::numeric;
  IF items<=0 OR commission>=items OR merchant<>items-commission
    OR total<>items+service+delivery+tip
    OR total<>merchant+driver+platform THEN RETURN false; END IF;
  IF s->>'fulfillment'='pickup'
     AND (delivery<>0 OR driver<>0 OR tip<>0) THEN RETURN false; END IF;
  IF s->>'fulfillment'='delivery'
     AND (delivery=0 OR driver=0) THEN RETURN false; END IF;
  RETURN true;
EXCEPTION WHEN OTHERS THEN
  RETURN false;
END
$fn$;

 OR
       (s->>'discountMinor') !~ '^[1-9][0-9]{0,12} OR jsonb_typeof(s) IS DISTINCT FROM 'object' OR
     (s - ARRAY['currency','fulfillment','policyVersion','itemsMinor',
       'merchantCommissionMinor','merchantPayableMinor','serviceFeeMinor',
       'deliveryFeeMinor','driverPayableMinor','tipMinor','totalMinor',
       'platformGrossMinor'])<>'{}'::jsonb OR
     (SELECT count(*) FROM jsonb_object_keys(s))<>12 OR
     jsonb_typeof(s->'currency') IS DISTINCT FROM 'string' OR
     jsonb_typeof(s->'fulfillment') IS DISTINCT FROM 'string' OR
     jsonb_typeof(s->'policyVersion') IS DISTINCT FROM 'string' OR
     s->>'currency'<>'MXN' OR
     s->>'fulfillment' NOT IN ('pickup','delivery') OR
     (s->>'policyVersion') !~ '^[A-Za-z0-9_.:-]{1,96}$' THEN
    RETURN false;
  END IF;
  FOREACH key IN ARRAY ARRAY['itemsMinor','merchantCommissionMinor',
    'merchantPayableMinor','serviceFeeMinor','deliveryFeeMinor',
    'driverPayableMinor','tipMinor','totalMinor','platformGrossMinor']
  LOOP
    IF jsonb_typeof(s->key) IS DISTINCT FROM 'string'
      OR (s->>key) !~ '^(0|[1-9][0-9]{0,15})$' THEN RETURN false; END IF;
    money:=(s->>key)::numeric;
    IF money>1000000000000 THEN RETURN false; END IF;
  END LOOP;
  items:=(s->>'itemsMinor')::numeric;
  commission:=(s->>'merchantCommissionMinor')::numeric;
  merchant:=(s->>'merchantPayableMinor')::numeric;
  service:=(s->>'serviceFeeMinor')::numeric;
  delivery:=(s->>'deliveryFeeMinor')::numeric;
  driver:=(s->>'driverPayableMinor')::numeric;
  tip:=(s->>'tipMinor')::numeric;
  total:=(s->>'totalMinor')::numeric;
  platform:=(s->>'platformGrossMinor')::numeric;
  IF items<=0 OR commission>=items OR merchant<>items-commission
    OR total<>items+service+delivery+tip
    OR total<>merchant+driver+platform THEN RETURN false; END IF;
  IF s->>'fulfillment'='pickup'
     AND (delivery<>0 OR driver<>0 OR tip<>0) THEN RETURN false; END IF;
  IF s->>'fulfillment'='delivery'
     AND (delivery=0 OR driver=0) THEN RETURN false; END IF;
  RETURN true;
EXCEPTION WHEN OTHERS THEN
  RETURN false;
END
$fn$;

 OR
       (s->>'couponPercentBps') !~ '^[1-9][0-9]{2,3} OR jsonb_typeof(s) IS DISTINCT FROM 'object' OR
     (s - ARRAY['currency','fulfillment','policyVersion','itemsMinor',
       'merchantCommissionMinor','merchantPayableMinor','serviceFeeMinor',
       'deliveryFeeMinor','driverPayableMinor','tipMinor','totalMinor',
       'platformGrossMinor'])<>'{}'::jsonb OR
     (SELECT count(*) FROM jsonb_object_keys(s))<>12 OR
     jsonb_typeof(s->'currency') IS DISTINCT FROM 'string' OR
     jsonb_typeof(s->'fulfillment') IS DISTINCT FROM 'string' OR
     jsonb_typeof(s->'policyVersion') IS DISTINCT FROM 'string' OR
     s->>'currency'<>'MXN' OR
     s->>'fulfillment' NOT IN ('pickup','delivery') OR
     (s->>'policyVersion') !~ '^[A-Za-z0-9_.:-]{1,96}$' THEN
    RETURN false;
  END IF;
  FOREACH key IN ARRAY ARRAY['itemsMinor','merchantCommissionMinor',
    'merchantPayableMinor','serviceFeeMinor','deliveryFeeMinor',
    'driverPayableMinor','tipMinor','totalMinor','platformGrossMinor']
  LOOP
    IF jsonb_typeof(s->key) IS DISTINCT FROM 'string'
      OR (s->>key) !~ '^(0|[1-9][0-9]{0,15})$' THEN RETURN false; END IF;
    money:=(s->>key)::numeric;
    IF money>1000000000000 THEN RETURN false; END IF;
  END LOOP;
  items:=(s->>'itemsMinor')::numeric;
  commission:=(s->>'merchantCommissionMinor')::numeric;
  merchant:=(s->>'merchantPayableMinor')::numeric;
  service:=(s->>'serviceFeeMinor')::numeric;
  delivery:=(s->>'deliveryFeeMinor')::numeric;
  driver:=(s->>'driverPayableMinor')::numeric;
  tip:=(s->>'tipMinor')::numeric;
  total:=(s->>'totalMinor')::numeric;
  platform:=(s->>'platformGrossMinor')::numeric;
  IF items<=0 OR commission>=items OR merchant<>items-commission
    OR total<>items+service+delivery+tip
    OR total<>merchant+driver+platform THEN RETURN false; END IF;
  IF s->>'fulfillment'='pickup'
     AND (delivery<>0 OR driver<>0 OR tip<>0) THEN RETURN false; END IF;
  IF s->>'fulfillment'='delivery'
     AND (delivery=0 OR driver=0) THEN RETURN false; END IF;
  RETURN true;
EXCEPTION WHEN OTHERS THEN
  RETURN false;
END
$fn$;

 OR
       (s->>'couponPercentBps')::numeric NOT BETWEEN 100 AND 5000 THEN RETURN false; END IF;
    IF NOT tala_finance_v2.valid_snapshot((s-ARRAY['originalTotalMinor','discountMinor','couponPercentBps']) ||
       jsonb_build_object('policyVersion','pilot-2026-12-v4-17pct-7pct-cap2500',
         'totalMinor',s->>'originalTotalMinor',
         'platformGrossMinor',((s->>'platformGrossMinor')::numeric+(s->>'discountMinor')::numeric)::text)) THEN RETURN false; END IF;
    IF jsonb_typeof(s->'totalMinor') IS DISTINCT FROM 'string' OR jsonb_typeof(s->'platformGrossMinor') IS DISTINCT FROM 'string' OR
       (s->>'totalMinor') !~ '^[1-9][0-9]{0,12} OR jsonb_typeof(s) IS DISTINCT FROM 'object' OR
     (s - ARRAY['currency','fulfillment','policyVersion','itemsMinor',
       'merchantCommissionMinor','merchantPayableMinor','serviceFeeMinor',
       'deliveryFeeMinor','driverPayableMinor','tipMinor','totalMinor',
       'platformGrossMinor'])<>'{}'::jsonb OR
     (SELECT count(*) FROM jsonb_object_keys(s))<>12 OR
     jsonb_typeof(s->'currency') IS DISTINCT FROM 'string' OR
     jsonb_typeof(s->'fulfillment') IS DISTINCT FROM 'string' OR
     jsonb_typeof(s->'policyVersion') IS DISTINCT FROM 'string' OR
     s->>'currency'<>'MXN' OR
     s->>'fulfillment' NOT IN ('pickup','delivery') OR
     (s->>'policyVersion') !~ '^[A-Za-z0-9_.:-]{1,96}$' THEN
    RETURN false;
  END IF;
  FOREACH key IN ARRAY ARRAY['itemsMinor','merchantCommissionMinor',
    'merchantPayableMinor','serviceFeeMinor','deliveryFeeMinor',
    'driverPayableMinor','tipMinor','totalMinor','platformGrossMinor']
  LOOP
    IF jsonb_typeof(s->key) IS DISTINCT FROM 'string'
      OR (s->>key) !~ '^(0|[1-9][0-9]{0,15})$' THEN RETURN false; END IF;
    money:=(s->>key)::numeric;
    IF money>1000000000000 THEN RETURN false; END IF;
  END LOOP;
  items:=(s->>'itemsMinor')::numeric;
  commission:=(s->>'merchantCommissionMinor')::numeric;
  merchant:=(s->>'merchantPayableMinor')::numeric;
  service:=(s->>'serviceFeeMinor')::numeric;
  delivery:=(s->>'deliveryFeeMinor')::numeric;
  driver:=(s->>'driverPayableMinor')::numeric;
  tip:=(s->>'tipMinor')::numeric;
  total:=(s->>'totalMinor')::numeric;
  platform:=(s->>'platformGrossMinor')::numeric;
  IF items<=0 OR commission>=items OR merchant<>items-commission
    OR total<>items+service+delivery+tip
    OR total<>merchant+driver+platform THEN RETURN false; END IF;
  IF s->>'fulfillment'='pickup'
     AND (delivery<>0 OR driver<>0 OR tip<>0) THEN RETURN false; END IF;
  IF s->>'fulfillment'='delivery'
     AND (delivery=0 OR driver=0) THEN RETURN false; END IF;
  RETURN true;
EXCEPTION WHEN OTHERS THEN
  RETURN false;
END
$fn$;

 OR (s->>'platformGrossMinor') !~ '^(0|[1-9][0-9]{0,12}) OR jsonb_typeof(s) IS DISTINCT FROM 'object' OR
     (s - ARRAY['currency','fulfillment','policyVersion','itemsMinor',
       'merchantCommissionMinor','merchantPayableMinor','serviceFeeMinor',
       'deliveryFeeMinor','driverPayableMinor','tipMinor','totalMinor',
       'platformGrossMinor'])<>'{}'::jsonb OR
     (SELECT count(*) FROM jsonb_object_keys(s))<>12 OR
     jsonb_typeof(s->'currency') IS DISTINCT FROM 'string' OR
     jsonb_typeof(s->'fulfillment') IS DISTINCT FROM 'string' OR
     jsonb_typeof(s->'policyVersion') IS DISTINCT FROM 'string' OR
     s->>'currency'<>'MXN' OR
     s->>'fulfillment' NOT IN ('pickup','delivery') OR
     (s->>'policyVersion') !~ '^[A-Za-z0-9_.:-]{1,96}$' THEN
    RETURN false;
  END IF;
  FOREACH key IN ARRAY ARRAY['itemsMinor','merchantCommissionMinor',
    'merchantPayableMinor','serviceFeeMinor','deliveryFeeMinor',
    'driverPayableMinor','tipMinor','totalMinor','platformGrossMinor']
  LOOP
    IF jsonb_typeof(s->key) IS DISTINCT FROM 'string'
      OR (s->>key) !~ '^(0|[1-9][0-9]{0,15})$' THEN RETURN false; END IF;
    money:=(s->>key)::numeric;
    IF money>1000000000000 THEN RETURN false; END IF;
  END LOOP;
  items:=(s->>'itemsMinor')::numeric;
  commission:=(s->>'merchantCommissionMinor')::numeric;
  merchant:=(s->>'merchantPayableMinor')::numeric;
  service:=(s->>'serviceFeeMinor')::numeric;
  delivery:=(s->>'deliveryFeeMinor')::numeric;
  driver:=(s->>'driverPayableMinor')::numeric;
  tip:=(s->>'tipMinor')::numeric;
  total:=(s->>'totalMinor')::numeric;
  platform:=(s->>'platformGrossMinor')::numeric;
  IF items<=0 OR commission>=items OR merchant<>items-commission
    OR total<>items+service+delivery+tip
    OR total<>merchant+driver+platform THEN RETURN false; END IF;
  IF s->>'fulfillment'='pickup'
     AND (delivery<>0 OR driver<>0 OR tip<>0) THEN RETURN false; END IF;
  IF s->>'fulfillment'='delivery'
     AND (delivery=0 OR driver=0) THEN RETURN false; END IF;
  RETURN true;
EXCEPTION WHEN OTHERS THEN
  RETURN false;
END
$fn$;

 THEN RETURN false; END IF;
    RETURN (s->>'discountMinor')::numeric=floor(((s->>'itemsMinor')::numeric*(s->>'couponPercentBps')::numeric+5000)/10000)
       AND (s->>'originalTotalMinor')::numeric=(s->>'totalMinor')::numeric+(s->>'discountMinor')::numeric
       AND (s->>'totalMinor')::numeric=(s->>'merchantPayableMinor')::numeric+(s->>'platformGrossMinor')::numeric
       AND (s->>'merchantCommissionMinor')::numeric=floor(((s->>'itemsMinor')::numeric*1700+5000)/10000)
       AND (s->>'serviceFeeMinor')::numeric=least(2500,floor(((s->>'itemsMinor')::numeric*700+5000)/10000));
  END IF;
  IF s IS NULL OR jsonb_typeof(s) IS DISTINCT FROM 'object' OR
     (s - ARRAY['currency','fulfillment','policyVersion','itemsMinor',
       'merchantCommissionMinor','merchantPayableMinor','serviceFeeMinor',
       'deliveryFeeMinor','driverPayableMinor','tipMinor','totalMinor',
       'platformGrossMinor'])<>'{}'::jsonb OR
     (SELECT count(*) FROM jsonb_object_keys(s))<>12 OR
     jsonb_typeof(s->'currency') IS DISTINCT FROM 'string' OR
     jsonb_typeof(s->'fulfillment') IS DISTINCT FROM 'string' OR
     jsonb_typeof(s->'policyVersion') IS DISTINCT FROM 'string' OR
     s->>'currency'<>'MXN' OR
     s->>'fulfillment' NOT IN ('pickup','delivery') OR
     (s->>'policyVersion') !~ '^[A-Za-z0-9_.:-]{1,96}$' THEN
    RETURN false;
  END IF;
  FOREACH key IN ARRAY ARRAY['itemsMinor','merchantCommissionMinor',
    'merchantPayableMinor','serviceFeeMinor','deliveryFeeMinor',
    'driverPayableMinor','tipMinor','totalMinor','platformGrossMinor']
  LOOP
    IF jsonb_typeof(s->key) IS DISTINCT FROM 'string'
      OR (s->>key) !~ '^(0|[1-9][0-9]{0,15})$' THEN RETURN false; END IF;
    money:=(s->>key)::numeric;
    IF money>1000000000000 THEN RETURN false; END IF;
  END LOOP;
  items:=(s->>'itemsMinor')::numeric;
  commission:=(s->>'merchantCommissionMinor')::numeric;
  merchant:=(s->>'merchantPayableMinor')::numeric;
  service:=(s->>'serviceFeeMinor')::numeric;
  delivery:=(s->>'deliveryFeeMinor')::numeric;
  driver:=(s->>'driverPayableMinor')::numeric;
  tip:=(s->>'tipMinor')::numeric;
  total:=(s->>'totalMinor')::numeric;
  platform:=(s->>'platformGrossMinor')::numeric;
  IF items<=0 OR commission>=items OR merchant<>items-commission
    OR total<>items+service+delivery+tip
    OR total<>merchant+driver+platform THEN RETURN false; END IF;
  IF s->>'fulfillment'='pickup'
     AND (delivery<>0 OR driver<>0 OR tip<>0) THEN RETURN false; END IF;
  IF s->>'fulfillment'='delivery'
     AND (delivery=0 OR driver=0) THEN RETURN false; END IF;
  RETURN true;
EXCEPTION WHEN OTHERS THEN
  RETURN false;
END
$fn$;

COMMIT;
