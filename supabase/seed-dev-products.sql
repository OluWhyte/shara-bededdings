-- Sample catalogue rows so the storefront has something to render in dev.
--
-- These are NOT real products: every row uses an sku starting with 'DEV-'.
-- Remove all of them again with:
--   delete from public.products where sku like 'DEV-%';
--
-- The insert is idempotent (it skips any slug that already exists) and runs as
-- the database owner via `supabase db query`, which is the only place in this
-- repo where a write does not go through PostgREST + RLS.

insert into public.products (
  name, slug, category_id, brand, sku, short_description, description,
  material, thread_count, size, color, pattern, price, compare_at_price,
  stock_quantity, low_stock_threshold, is_active, is_featured, care_instructions
)
select
  v.name, v.slug, c.id, 'AffordableComfort', v.sku, v.short_description, v.description,
  v.material, v.thread_count, v.size, v.color, v.pattern,
  v.price, v.compare_at_price, v.stock_quantity, v.low_stock_threshold,
  true, v.is_featured, v.care_instructions
from (values
  (
    'Cotton Sateen Sheet Set — Queen',
    'cotton-sateen-sheet-set-queen',
    'sheet-sets',
    'DEV-SS-Q-IV',
    '400-thread-count Egyptian cotton, flat sheet + fitted sheet + two pillowcases.',
    'A four-piece Queen set in long-staple Egyptian cotton with a soft sateen finish. '
      || 'The fitted sheet has a deep 40 cm pocket, so it stays put on thicker mattresses.',
    'Egyptian cotton', 400, 'Queen', 'Ivory', 'Sateen',
    129.99, 159.99, 24, 5, true,
    'Machine wash warm with like colours. Tumble dry low. Warm iron if needed.'
  ),
  (
    'Goose-Down Duvet — King',
    'goose-down-duvet-king',
    'duvets-covers',
    'DEV-DV-K-WH',
    'All-season 90/10 goose-down duvet with a 300-thread-count cotton shell.',
    'Baffle-box construction keeps the down evenly distributed, so there are no cold spots. '
      || 'Warm enough for winter with a top sheet, light enough for summer on its own.',
    'Goose down', 300, 'King', 'White', 'Baffle box',
    249.00, null, 8, 3, true,
    'Dry clean only. Air outside between seasons to restore loft.'
  ),
  (
    'Hotel Support Pillow',
    'hotel-support-pillow',
    'pillows',
    'DEV-PL-STD',
    'Medium-firm pillow with a breathable cotton cover, the kind hotels use.',
    'A medium-firm fill that supports the neck without pushing the head forward. '
      || 'Holds its shape after washing and comes with a removable, zipped cover.',
    'Microfibre', null, 'Standard', 'White', 'Plain',
    39.50, null, 60, 10, false,
    'Machine wash the cover at 40°C. Air the pillow itself and spot clean.'
  ),
  (
    'Zero-Twist Bath Towel Set',
    'zero-twist-bath-towel-set',
    'towels',
    'DEV-TW-6',
    'Six-piece zero-twist cotton set: two bath towels, two hand towels, two face cloths.',
    'Zero-twist cotton is lighter than standard terry but dries faster and gets softer '
      || 'with every wash. Sold as a matching six-piece set in a single colour.',
    'Zero-twist cotton', null, '70 × 140 cm', 'Slate', 'Ribbed',
    59.00, 69.00, 3, 5, false,
    'Wash before first use. Machine wash warm, no fabric softener, tumble dry low.'
  )
) as v(
  name, slug, category_slug, sku, short_description, description,
  material, thread_count, size, color, pattern,
  price, compare_at_price, stock_quantity, low_stock_threshold, is_featured, care_instructions
)
join public.categories c on c.slug = v.category_slug
where not exists (
  select 1 from public.products p where p.slug = v.slug
);
