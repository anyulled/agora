ALTER TABLE presentations ADD COLUMN slug TEXT;
CREATE UNIQUE INDEX idx_presentations_slug ON presentations(slug);
