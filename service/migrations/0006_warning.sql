ALTER TABLE account ADD COLUMN telegram TEXT;                     -- number of the chat on Telegram that gets the warnings
ALTER TABLE account ADD COLUMN telegram_code TEXT;                -- hash of the code in the link that connects a chat
ALTER TABLE account ADD COLUMN telegram_until INTEGER NOT NULL DEFAULT 0; -- how long that code is good (milliseconds since 1970)
ALTER TABLE account ADD COLUMN silent INTEGER NOT NULL DEFAULT 1; -- 1: also warn when nothing is heard from the bot
-- how each bot is doing, by the key it uses
CREATE TABLE bot (
  hash TEXT PRIMARY KEY,          -- of the key
  account TEXT NOT NULL REFERENCES account(id) ON DELETE CASCADE,
  seen INTEGER NOT NULL,          -- last sign of life (milliseconds since 1970), 0 = stopped on purpose
  told TEXT NOT NULL DEFAULT '',  -- the problem that the player got a message about
  message INTEGER                 -- number of that message
);
CREATE INDEX bot_account ON bot(account);
CREATE INDEX bot_seen ON bot(seen);
