-- keys of computers that were linked with a code; an account can have several, next to the key it can make by hand
CREATE TABLE computer (
  hash TEXT PRIMARY KEY,          -- of the key
  account TEXT NOT NULL REFERENCES account(id) ON DELETE CASCADE,
  made INTEGER NOT NULL           -- milliseconds since 1970
);
CREATE INDEX computer_account ON computer(account);
-- a bot that waits until somebody allows it on the page
CREATE TABLE link (
  code TEXT PRIMARY KEY,
  secret TEXT NOT NULL UNIQUE,    -- hash of what the bot picks its key up with
  account TEXT REFERENCES account(id) ON DELETE CASCADE, -- who allowed it
  until INTEGER NOT NULL
);
