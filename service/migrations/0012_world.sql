-- The world scan: its rules and what it found, per account and world (nation number), not per city.
CREATE TABLE world (
  account TEXT NOT NULL,
  nation INTEGER NOT NULL,
  config TEXT NOT NULL DEFAULT '{}',
  updated TEXT NOT NULL DEFAULT '',
  found TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (account, nation)
);
