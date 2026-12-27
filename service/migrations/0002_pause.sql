-- 0 = not paused, -1 = until the player switches the bot on again, else the time it ends (seconds since 1970)
ALTER TABLE city ADD COLUMN paused INTEGER NOT NULL DEFAULT 0;
