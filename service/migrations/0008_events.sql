ALTER TABLE account ADD COLUMN events INTEGER NOT NULL DEFAULT 1; -- 1: also a message when a special event starts in the game
-- the last message about each event
CREATE TABLE event (
  account TEXT NOT NULL REFERENCES account(id) ON DELETE CASCADE,
  event TEXT NOT NULL,
  city TEXT NOT NULL,             -- '' for an event of the whole game
  at INTEGER NOT NULL,            -- milliseconds since 1970
  PRIMARY KEY (account, event, city)
);
