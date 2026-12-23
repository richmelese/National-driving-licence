-- NDIN format change: "ET" + 9 digits + check digit  ->  "ETH" + the same 9 digits + the same check digit.
-- Only the live driver record changes; audit and licence-event history keep the number as it was written.
UPDATE "Driver" SET "ndin" = 'ETH' || substring("ndin" from 3) WHERE "ndin" ~ '^ET[0-9]{10}$';
