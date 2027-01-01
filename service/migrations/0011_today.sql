ALTER TABLE city ADD COLUMN today TEXT NOT NULL DEFAULT '{}'; -- how often the bot did today what is limited per day: {day, at, counts: {key: [done or null, most]}}, see COUNTERS in public/schema.js
