-- A-154 Pillar 1 / A-415: Hollow Building Shell Mother Containers
-- Allows an operator or condo/shop host to register the first child space in a
-- building that has not yet joined ScoutIt, attaching under an unsearchable,
-- unclaimed mother shell (`is_building_shell = true`, `owner_id = NULL`).
-- Automatically graduates `is_building_shell = false` when a real owner or
-- property manager claims the building (`owner_id` set or `verified = true`).
-- Strictly additive; does not touch `property_units` RLS or existing rows.

BEGIN;

ALTER TABLE public.properties
  ADD COLUMN IF NOT EXISTS is_building_shell boolean NOT NULL DEFAULT false;

ALTER TABLE public.properties
  ADD COLUMN IF NOT EXISTS shell_created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_properties_building_shells
  ON public.properties (is_building_shell, space_category)
  WHERE is_building_shell = true;

CREATE OR REPLACE FUNCTION public.graduate_building_shell_on_claim()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.is_building_shell = true
     AND (NEW.owner_id IS NOT NULL OR COALESCE(NEW.verified, false) = true) THEN
    NEW.is_building_shell := false;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_graduate_building_shell_on_claim ON public.properties;

CREATE TRIGGER trg_graduate_building_shell_on_claim
  BEFORE INSERT OR UPDATE OF owner_id, verified, is_building_shell ON public.properties
  FOR EACH ROW
  EXECUTE FUNCTION public.graduate_building_shell_on_claim();

COMMIT;
