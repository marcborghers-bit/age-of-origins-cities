CREATE TABLE account (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE,  -- lower case
  salt TEXT NOT NULL,
  hash TEXT NOT NULL,             -- of the key the browser makes from the password
  recovery TEXT NOT NULL,         -- hash of the recovery code
  bot_key TEXT UNIQUE,            -- hash of the bot key
  admin INTEGER NOT NULL DEFAULT 0, -- 1: this bot key reads the cities of all accounts
  made TEXT NOT NULL
);
CREATE TABLE session (
  hash TEXT PRIMARY KEY,
  account TEXT NOT NULL REFERENCES account(id) ON DELETE CASCADE,
  until INTEGER NOT NULL
);
CREATE INDEX session_account ON session(account);
CREATE TABLE city (
  id TEXT PRIMARY KEY,
  account TEXT NOT NULL REFERENCES account(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  nation INTEGER NOT NULL,
  config TEXT NOT NULL,
  updated TEXT NOT NULL,
  UNIQUE (account, name_key, nation)
);
