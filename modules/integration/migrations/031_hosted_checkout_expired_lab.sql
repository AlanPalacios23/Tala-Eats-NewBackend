BEGIN;
DO $$ BEGIN
 IF current_database()<>'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN RAISE EXCEPTION 'M11_LAB_ONLY'; END IF;
END $$;
ALTER TABLE tala_integration_v2.stripe_test_checkout_intents DROP CONSTRAINT stripe_test_checkout_intents_state_check;
ALTER TABLE tala_integration_v2.stripe_test_checkout_intents ADD CONSTRAINT stripe_test_checkout_intents_state_check CHECK(state IN ('started','reserved','order_created','payment_created','verified','review','expired'));
ALTER TABLE tala_integration_v2.stripe_test_intent_events DROP CONSTRAINT stripe_test_intent_events_event_type_check;
ALTER TABLE tala_integration_v2.stripe_test_intent_events ADD CONSTRAINT stripe_test_intent_events_event_type_check CHECK(event_type IN ('stripe.started','stripe.reserved','stripe.order_created','stripe.payment_created','stripe.verified','stripe.review','stripe.expired'));
COMMIT;
