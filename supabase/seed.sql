-- Shara Beddings and Interiors - seed reference data
-- Run after supabase/schema.sql. Safe to re-run (idempotent).

-- ---------- Categories ----------
insert into public.categories (name, slug, description, sort_order) values
  ('Sheet Sets',        'sheet-sets',        'Complete flat sheet, fitted sheet and pillowcase sets.', 1),
  ('Duvets & Covers',   'duvets-covers',     'Duvet inserts and removable covers in every size.',      2),
  ('Pillows',           'pillows',           'Support and comfort pillows for sleeping and decor.',    3),
  ('Pillowcases',       'pillowcases',       'Standard, king and decorative pillowcases.',             4),
  ('Towels',            'towels',            'Bath towels, hand towels and face cloths.',              5),
  ('Throws & Blankets', 'throws-blankets',   'Layering pieces for beds and sofas.',                    6),
  ('Interior Decor',    'interior-decor',    'Cushions, runners and finishing touches.',               7)
on conflict (slug) do nothing;

-- ---------- Size guide ----------
insert into public.size_guide
  (product_category, size_name, dimensions_cm, dimensions_inches, guide_text)
select v.product_category, v.size_name, v.dimensions_cm, v.dimensions_inches, v.guide_text
from (values
  ('Sheet Sets', 'Twin',       '99 x 191 cm',    '39 x 75 in',    'Fitted sheet depth fits mattresses up to 30 cm.'),
  ('Sheet Sets', 'Full',       '137 x 191 cm',   '54 x 75 in',    'Fitted sheet depth fits mattresses up to 30 cm.'),
  ('Sheet Sets', 'Queen',      '152 x 203 cm',   '60 x 80 in',    'Fitted sheet depth fits mattresses up to 35 cm.'),
  ('Sheet Sets', 'King',       '193 x 203 cm',   '76 x 80 in',    'Fitted sheet depth fits mattresses up to 35 cm.'),
  ('Sheet Sets', 'Super King', '203 x 218 cm',   '80 x 86 in',    'Fitted sheet depth fits mattresses up to 40 cm.'),
  ('Duvets & Covers', 'Twin',       '168 x 218 cm', '66 x 86 in',  'Use with a twin duvet insert.'),
  ('Duvets & Covers', 'Full',       '203 x 218 cm', '80 x 86 in',  'Use with a full duvet insert.'),
  ('Duvets & Covers', 'Queen',      '218 x 218 cm', '86 x 86 in',  'Use with a queen duvet insert.'),
  ('Duvets & Covers', 'King',       '259 x 218 cm', '102 x 86 in', 'Use with a king duvet insert.'),
  ('Duvets & Covers', 'Super King', '274 x 239 cm', '108 x 94 in', 'Use with a super king duvet insert.'),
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
