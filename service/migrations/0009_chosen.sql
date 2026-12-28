ALTER TABLE city ADD COLUMN chosen INTEGER NOT NULL DEFAULT 1; -- when the player chose to pay for this city (milliseconds since 1970; 1 = before there was a choice); 0 = does not want to pay for it
