-- what players ask their bot to do, from Telegram (service/commands.js)
CREATE TABLE command (
  id TEXT PRIMARY KEY,
  account TEXT NOT NULL REFERENCES account(id) ON DELETE CASCADE,
  city TEXT REFERENCES city(id) ON DELETE CASCADE, -- NULL: about all cities of the account
  kind TEXT NOT NULL,
  made INTEGER NOT NULL,            -- milliseconds since 1970
  taken INTEGER NOT NULL DEFAULT 0, -- when a bot began with it
  done INTEGER NOT NULL DEFAULT 0   -- when the player got the outcome
);
CREATE INDEX command_open ON command(done, made);
ALTER TABLE bot ADD COLUMN hears INTEGER NOT NULL DEFAULT 0; -- 1: this version of the bot asks for commands
