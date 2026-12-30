-- AffordableComfort - seed reference data
-- Run after supabase/schema.sql. Safe to re-run (idempotent).

-- ---------- Categories ----------
-- The shop's category list, in the order the storefront shows it. This block is
-- also the upgrade path for a database seeded with the older list: the upsert
-- renames the two slugs that survived (Pillows, Towels) in place, the UPDATE
-- below moves products off the categories that were retired, and only then are
-- the retired rows deleted. A product is therefore never left pointing at
-- nothing, and a re-run is a no-op.
insert into public.categories (name, slug, description, sort_order) values
  ('Bedsheets',           'bedsheets',           'Flat sheets, fitted sheets and complete sheet sets.',          1),
  ('Duvet Sets',          'duvet-sets',          'Duvet inserts, duvet covers and matching sets.',               2),
  ('Mattresses',          'mattresses',          'Spring, foam and hybrid mattresses in every size.',            3),
  ('Mattress Toppers',    'mattress-toppers',    'Padded toppers that soften or firm up a mattress.',            4),
  ('Mattress Protectors', 'mattress-protectors', 'Waterproof and quilted protectors that keep mattresses clean.', 5),
  ('Pillows',             'pillows',             'Support and comfort pillows, plus pillowcase pairs.',          6),
  ('Towels',              'towels',              'Bath towels, hand towels and face cloths.',                    7),
  ('Blankets',            'blankets',            'Throws and blankets for layering on beds and sofas.',          8),
  ('Rugs & Mats',         'rugs-mats',           'Area rugs, runners and floor mats.',                           9),
  ('Curtains',            'curtains',            'Ready-made curtains and sheers for every window.',            10),
  ('Window Blinds',       'window-blinds',       'Roller, Venetian and vertical blinds.',                       11),
  ('Combos & Bundles',    'combos-bundles',      'Bundled sets that dress a whole bed or a room.',              12)
on conflict (slug) do update
  set name = excluded.name,
      description = excluded.description,
      sort_order = excluded.sort_order;

-- Products filed under a retired category move to its replacement. The retired
-- slugs are named explicitly so a category the admin adds later is never touched
-- by a re-run of this file. 'interior-decor' has no replacement in the bedding
-- list: its products keep their rows and simply lose the category (the FK is
-- `on delete set null`), ready to be re-filed from the admin product form.
update public.products p
   set category_id = keep.id
  from (values
    ('sheet-sets',      'bedsheets'),
    ('duvets-covers',   'duvet-sets'),
    ('pillowcases',     'pillows'),
    ('throws-blankets', 'blankets')
  ) as move (retired_slug, slug),
       public.categories retired,
       public.categories keep
 where retired.slug = move.retired_slug
   and keep.slug = move.slug
   and p.category_id = retired.id;

delete from public.categories
 where slug in ('sheet-sets', 'duvets-covers', 'pillowcases', 'throws-blankets', 'interior-decor');

-- ---------- Size guide ----------
-- Rows recorded against a category that has since been renamed follow the new
-- name before the seed rows are inserted, so an upgraded database does not end
-- up with both a "Sheet Sets" and a "Bedsheets" table on the size guide page.
update public.size_guide set product_category = 'Bedsheets'  where product_category = 'Sheet Sets';
update public.size_guide set product_category = 'Duvet Sets' where product_category = 'Duvets & Covers';

insert into public.size_guide
  (product_category, size_name, dimensions_cm, dimensions_inches, guide_text)
select v.product_category, v.size_name, v.dimensions_cm, v.dimensions_inches, v.guide_text
from (values
  ('Bedsheets', 'Twin',       '99 x 191 cm',    '39 x 75 in',    'Fitted sheet depth fits mattresses up to 30 cm.'),
  ('Bedsheets', 'Full',       '137 x 191 cm',   '54 x 75 in',    'Fitted sheet depth fits mattresses up to 30 cm.'),
  ('Bedsheets', 'Queen',      '152 x 203 cm',   '60 x 80 in',    'Fitted sheet depth fits mattresses up to 35 cm.'),
  ('Bedsheets', 'King',       '193 x 203 cm',   '76 x 80 in',    'Fitted sheet depth fits mattresses up to 35 cm.'),
  ('Bedsheets', 'Super King', '203 x 218 cm',   '80 x 86 in',    'Fitted sheet depth fits mattresses up to 40 cm.'),
  ('Duvet Sets', 'Twin',       '168 x 218 cm', '66 x 86 in',  'Use with a twin duvet insert.'),
  ('Duvet Sets', 'Full',       '203 x 218 cm', '80 x 86 in',  'Use with a full duvet insert.'),
  ('Duvet Sets', 'Queen',      '218 x 218 cm', '86 x 86 in',  'Use with a queen duvet insert.'),
  ('Duvet Sets', 'King',       '259 x 218 cm', '102 x 86 in', 'Use with a king duvet insert.'),
  ('Duvet Sets', 'Super King', '274 x 239 cm', '108 x 94 in', 'Use with a super king duvet insert.'),
  ('Pillows', 'Standard', '51 x 66 cm', '20 x 26 in', 'Fits a standard pillowcase.'),
  ('Pillows', 'King',     '51 x 91 cm', '20 x 36 in', 'Fits a king pillowcase.')
) as v(product_category, size_name, dimensions_cm, dimensions_inches, guide_text)
where not exists (
  select 1 from public.size_guide s
  where s.product_category = v.product_category and s.size_name = v.size_name
);

-- ---------- Material info / care ----------
insert into public.material_info
  (material_name, care_instructions, washing_temp_celsius, drying_method, iron_temp_celsius, special_care)
select v.material_name, v.care_instructions, v.washing_temp_celsius,
       v.drying_method, v.iron_temp_celsius, v.special_care
from (values
  ('Cotton Percale',   'Machine wash cold, tumble dry low. Remove promptly to minimise creasing.', 40, 'tumble', 180, 'Softens with every wash.'),
  ('Cotton Sateen',    'Machine wash cold on a gentle cycle. Tumble dry low.',                    30, 'tumble', 150, 'Do not bleach - it dulls the sheen.'),
  ('Linen',            'Machine wash warm with mild detergent. Tumble dry low or line dry.',       40, 'line',   200, 'Wrinkles are part of the look; avoid over-drying.'),
  ('Bamboo Viscose',   'Machine wash cold, gentle cycle. Line dry or tumble dry low.',             30, 'line',   110, 'Do not use fabric softener.'),
  ('Microfibre',       'Machine wash cold. Tumble dry low.',                                       40, 'tumble', 110, 'Do not iron.')
) as v(material_name, care_instructions, washing_temp_celsius, drying_method, iron_temp_celsius, special_care)
where not exists (
  select 1 from public.material_info m where m.material_name = v.material_name
);
