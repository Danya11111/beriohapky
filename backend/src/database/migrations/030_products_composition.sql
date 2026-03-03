-- Migration 030: product composition lines for admin/editor
ALTER TABLE products
ADD COLUMN IF NOT EXISTS composition JSONB DEFAULT '[]'::jsonb;
