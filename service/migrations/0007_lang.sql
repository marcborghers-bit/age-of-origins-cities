ALTER TABLE account ADD COLUMN lang TEXT NOT NULL DEFAULT ''; -- language of the page and the messages, one of public/lang.js; empty = not known yet
