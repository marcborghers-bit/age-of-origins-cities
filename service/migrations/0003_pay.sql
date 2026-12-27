ALTER TABLE account ADD COLUMN customer TEXT;                     -- number at Stripe
ALTER TABLE account ADD COLUMN sub TEXT NOT NULL DEFAULT '{}';    -- last known subscription: {until, ending, late}, see service/pay.js
ALTER TABLE account ADD COLUMN checked INTEGER NOT NULL DEFAULT 0; -- when Stripe was last asked (milliseconds since 1970)
