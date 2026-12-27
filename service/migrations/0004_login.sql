-- the login in the game that opens the city: what kind, and a nickname the player gives it. Never a password.
ALTER TABLE city ADD COLUMN login_kind TEXT NOT NULL DEFAULT '';
ALTER TABLE city ADD COLUMN login_name TEXT NOT NULL DEFAULT '';
