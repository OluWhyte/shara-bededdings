-- Sample catalogue rows so the storefront has something to render in dev.
--
-- These are NOT real products: every row uses an sku starting with 'DEV-'.
-- Remove all of them again with:
--   delete from public.products where sku like 'DEV-%';
--
-- Between the two inserts below every one of the twelve shop categories has at
-- least one sample product, so the storefront category tiles, the /products
-- filter pills and the category pages all render something instead of an empty
-- state. They are placeholders: the admin deletes them and files real stock.
--
-- Both inserts are idempotent (they skip any slug that already exists) and run
-- as the database owner via `supabase db query`, which is the only place in
-- this repo where a write does not go through PostgREST + RLS.

insert into public.products (
  name, slug, category_id, brand, sku, short_description, description,
  material, thread_count, size, color, pattern, price, compare_at_price,
  stock_quantity, low_stock_threshold, is_active, is_featured, care_instructions,
  image_url
)
select
  v.name, v.slug, c.id, 'AffordableComfort', v.sku, v.short_description, v.description,
  v.material, v.thread_count, v.size, v.color, v.pattern,
  v.price, v.compare_at_price, v.stock_quantity, v.low_stock_threshold,
  true, v.is_featured, v.care_instructions, v.image_url
from (values
  (
    'Cotton Sateen Sheet Set — Queen',
    'cotton-sateen-sheet-set-queen',
    'bedsheets',
    'DEV-SS-Q-IV',
    '400-thread-count Egyptian cotton, flat sheet + fitted sheet + two pillowcases.',
    'A four-piece Queen set in long-staple Egyptian cotton with a soft sateen finish. '
      || 'The fitted sheet has a deep 40 cm pocket, so it stays put on thicker mattresses.',
    'Egyptian cotton', 400, 'Queen', 'Ivory', 'Sateen',
    129.99, 159.99, 24, 5, true,
    'Machine wash warm with like colours. Tumble dry low. Warm iron if needed.',
    'https://images.unsplash.com/photo-1616594039964-ae9021a400a0?w=600&h=600&fit=crop'
  ),
  (
    'Goose-Down Duvet — King',
    'goose-down-duvet-king',
    'duvet-sets',
    'DEV-DV-K-WH',
    'All-season 90/10 goose-down duvet with a 300-thread-count cotton shell.',
    'Baffle-box construction keeps the down evenly distributed, so there are no cold spots. '
      || 'Warm enough for winter with a top sheet, light enough for summer on its own.',
    'Goose down', 300, 'King', 'White', 'Baffle box',
    249.00, null, 8, 3, true,
    'Dry clean only. Air outside between seasons to restore loft.',
    'https://images.pexels.com/photos/212269/pexels-photo-212269.jpeg?auto=compress&cs=tinysrgb&w=600&h=600&fit=crop'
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
    'Machine wash the cover at 40°C. Air the pillow itself and spot clean.',
    'https://images.pexels.com/photos/3755585/pexels-photo-3755585.jpeg?auto=compress&cs=tinysrgb&w=600&h=600&fit=crop'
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
    'Wash before first use. Machine wash warm, no fabric softener, tumble dry low.',
    'https://images.unsplash.com/photo-1638232928539-6e91c47ddec5?w=600&h=600&fit=crop'
  )
) as v(
  name, slug, category_slug, sku, short_description, description,
  material, thread_count, size, color, pattern,
  price, compare_at_price, stock_quantity, low_stock_threshold, is_featured,
  care_instructions, image_url
)
join public.categories c on c.slug = v.category_slug
where not exists (
  select 1 from public.products p where p.slug = v.slug
);

-- The four rows above only cover Bedsheets, Duvet Sets, Pillows and Towels, which
-- left the other eight shop categories empty on a fresh database and their
-- storefront filters blank, so the block below adds one or two samples for each
-- of the categories the first block never reaches - Blankets included, which in
-- the dev database only had stock that was not seeded anywhere. Same DEV- prefix
-- and the same delete command, and each row carries a hero photo so the product
-- card has something to show.

insert into public.products (
  name, slug, category_id, brand, sku, short_description, description,
  material, size, color, pattern, price, compare_at_price,
  stock_quantity, low_stock_threshold, is_active, is_featured, care_instructions,
  image_url
)
select
  v.name, v.slug, c.id, 'AffordableComfort', v.sku, v.short_description, v.description,
  v.material, v.size, v.color, v.pattern,
  v.price, v.compare_at_price, v.stock_quantity, v.low_stock_threshold,
  true, v.is_featured, v.care_instructions, v.image_url
from (values
  (
    'Orthopedic Pocket-Spring Mattress — Queen',
    'orthopedic-pocket-spring-mattress-queen',
    'mattresses',
    'DEV-MT-Q-01',
    'Pocket-spring core under a quilted pillow-top, medium-firm, 30 cm deep.',
    'Individually pocketed springs move on their own, so one sleeper turning over does not '
      || 'roll the other across the bed. A layer of high-density foam and a quilted pillow-top '
      || 'soften the first few centimetres without giving up support at the edges.',
    'Pocket spring & high-density foam', 'Queen — 152 x 203 cm', 'Ivory', 'Quilted',
    385000.00, 450000.00, 6, 2, true,
    'Rotate head to foot every three months. Spot clean only, and always use a mattress protector.',
    'https://images.unsplash.com/photo-1505693416388-ac5ce068fe85?w=600&h=600&fit=crop'
  ),
  (
    'High-Density Foam Mattress — Double',
    'high-density-foam-mattress-double',
    'mattresses',
    'DEV-MT-D-02',
    'Solid high-density foam, firm feel, no springs to squeak or sag.',
    'A single block of high-density foam on a breathable knitted cover. Firm from the first '
      || 'night and quiet, which makes it a good fit for bunk beds, guest rooms and anyone who '
      || 'dislikes the bounce of springs.',
    'High-density foam', 'Double — 137 x 191 cm', 'White', 'Knitted',
    168000.00, 195000.00, 9, 2, false,
    'Rotate every three months. Spot clean with a mild detergent and let it dry fully before use.',
    'https://images.unsplash.com/photo-1616486029423-aaa4789e8c9a?w=600&h=600&fit=crop'
  ),
  (
    'Memory Foam Mattress Topper — Queen',
    'memory-foam-mattress-topper-queen',
    'mattress-toppers',
    'DEV-MTP-Q-01',
    '8 cm of memory foam that softens a firm mattress and eases pressure points.',
    'Eight centimetres of open-cell memory foam that warms to your shape and spreads your '
      || 'weight, which is what takes the ache out of hips and shoulders on a hard mattress. '
      || 'The zipped cover is removable and machine washable.',
    'Memory foam', 'Queen — 152 x 203 cm', 'White', 'Egg-crate',
    74000.00, 89000.00, 14, 4, true,
    'Machine wash the cover at 30°C. Spot clean the foam and air it dry away from direct sun.',
    'https://images.unsplash.com/photo-1540518614846-7eded433c457?w=600&h=600&fit=crop'
  ),
  (
    'Quilted Fibre Mattress Topper — Double',
    'quilted-fibre-mattress-topper-double',
    'mattress-toppers',
    'DEV-MTP-D-02',
    'Quilted hollow-fibre pad with elasticated corners, an easy layer of padding.',
    'A light quilted pad filled with hollow fibre, held down by elasticated corners so it '
      || 'stays flat through the night. The cheapest way to add warmth and a little give to a '
      || 'mattress that has started to feel thin.',
    'Hollow-fibre', 'Double — 137 x 191 cm', 'White', 'Diamond quilted',
    42500.00, 52000.00, 18, 5, false,
    'Machine wash at 40°C on a gentle cycle and tumble dry low.',
    'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=600&h=600&fit=crop'
  ),
  (
    'Waterproof Mattress Protector — Queen',
    'waterproof-mattress-protector-queen',
    'mattress-protectors',
    'DEV-MPR-Q-01',
    'Quiet, breathable waterproof membrane, fitted-sheet style with a 35 cm skirt.',
    'A towelling top over a thin waterproof membrane: spills and accidents stop at the '
      || 'surface, but air still moves through, so the mattress underneath does not feel '
      || 'clammy. The skirt stretches to 35 cm and the corners are elasticated.',
    'Polyester with TPU membrane', 'Queen — 152 x 203 cm', 'White', 'Plain',
    26500.00, 32000.00, 25, 5, true,
    'Machine wash warm at 40°C, tumble dry low. Do not iron or bleach.',
    'https://images.unsplash.com/photo-1522771739844-6a9f6d5f14af?w=600&h=600&fit=crop'
  ),
  (
    'Quilted Cotton Mattress Protector — Double',
    'quilted-cotton-mattress-protector-double',
    'mattress-protectors',
    'DEV-MPR-D-02',
    'Quilted cotton surface with a waterproof backing, quiet and breathable.',
    'Breathable quilted cotton on top with a waterproof backing underneath, so it protects '
      || 'the mattress and still feels like bedding rather than plastic. The deep elasticated '
      || 'skirt grips a mattress up to 30 cm.',
    'Cotton', 'Double — 137 x 191 cm', 'White', 'Diamond quilted',
    31500.00, 38000.00, 20, 5, false,
    'Machine wash at 40°C. Tumble dry low; do not iron the waterproof side.',
    'https://images.unsplash.com/photo-1615874959474-d609969a20ed?w=600&h=600&fit=crop'
  ),
  (
    'Shaggy Area Rug — 200 x 300 cm',
    'shaggy-area-rug-200-x-300-cm',
    'rugs-mats',
    'DEV-RG-2030',
    'Deep-pile shag rug with a non-slip backing, soft underfoot beside a bed.',
    'A long-pile shag rug that takes the cold off a tiled or wooden floor and absorbs some '
      || 'of the echo in a hard room. The backing is already non-slip, so a rug pad is '
      || 'optional rather than required.',
    'Polypropylene shag', '200 x 300 cm', 'Cream', 'Shag',
    89000.00, 105000.00, 7, 2, true,
    'Shake out weekly and vacuum without a beater bar. Spot clean with a damp cloth.',
    'https://images.unsplash.com/photo-1600166898405-da9535204843?w=600&h=600&fit=crop'
  ),
  (
    'Non-Slip Bedside Mat — Pair',
    'non-slip-bedside-mat-pair',
    'rugs-mats',
    'DEV-RG-MAT2',
    'Two 60 x 90 cm bedside mats with a rubber backing that grips the floor.',
    'A pair of low-pile mats sized for each side of the bed. The rubber backing holds them '
      || 'flat on tile and laminate, which is what stops the morning slide on a cold floor.',
    'Microfibre', '60 x 90 cm — pair', 'Charcoal', 'Plain',
    17500.00, 21000.00, 30, 6, false,
    'Machine wash cold at 30°C and air dry flat. Do not tumble dry.',
    'https://images.unsplash.com/photo-1600166898405-da9535204843?w=600&h=600&fit=crop'
  ),
  (
    'Blackout Eyelet Curtains — Pair, 228 x 218 cm',
    'blackout-eyelet-curtains-pair-228-x-218',
    'curtains',
    'DEV-CR-EY228',
    'Two triple-weave blackout panels on eyelet rings, lined against light and heat.',
    'A triple-weave blackout fabric that blocks daylight and holds back some of the '
      || 'afternoon heat. The eyelet rings slide straight onto a 40 mm pole, and each pack '
      || 'holds two ready-to-hang panels.',
    'Triple-weave polyester', '228 x 218 cm — pair', 'Charcoal', 'Plain',
    54900.00, 62000.00, 12, 3, true,
    'Machine wash cold on a gentle cycle. Hang to dry, warm iron on the reverse.',
    'https://images.unsplash.com/photo-1509644851169-2acc08aa25b5?w=600&h=600&fit=crop'
  ),
  (
    'Sheer Voile Curtain Panels — Pair',
    'sheer-voile-curtain-panels-pair',
    'curtains',
    'DEV-CR-VO195',
    'Two light voile panels that let daylight in while softening the view.',
    'Thin voile that diffuses hard daylight instead of blocking it: the layer that goes '
      || 'under a heavier curtain, or hangs on its own in a room that needs privacy more '
      || 'than darkness.',
    'Voile polyester', '140 x 218 cm — pair', 'Ivory', 'Plain',
    21500.00, 26000.00, 22, 5, false,
    'Hand wash cool or machine wash on a delicate cycle. Hang to dry, do not tumble dry.',
    'https://images.unsplash.com/photo-1629140727571-9b5c6f6267b4?w=600&h=600&fit=crop'
  ),
  (
    'Blackout Roller Blind — 120 x 165 cm',
    'blackout-roller-blind-120-x-165',
    'window-blinds',
    'DEV-BL-ROLL2',
    'Roller blind in a blackout coated fabric, chain operated and trimmable to width.',
    'A single roller panel in a blackout-coated fabric that rolls right out of the way '
      || 'during the day. The aluminium tube can be cut down to width, so one blind fits '
      || 'several of the windows in a house.',
    'Blackout-coated polyester', '120 x 165 cm', 'White', 'Plain',
    38500.00, 45000.00, 10, 3, true,
    'Dust with a dry cloth or a vacuum brush. Spot clean with a damp cloth only.',
    'https://images.unsplash.com/photo-1560448204-e02f11c3d0e2?w=600&h=600&fit=crop'
  ),
  (
    'Queen Bed-in-a-Bag — 7-Piece Combo',
    'queen-bed-in-a-bag-7-piece-combo',
    'combos-bundles',
    'DEV-CB-7PCQ',
    'Fitted sheet, flat sheet, duvet cover, two pillowcases, two shams — one box.',
    'Everything a Queen bed needs in one colour and one fabric: fitted sheet, flat sheet, '
      || 'duvet cover, two pillowcases and two shams. Buying the pieces together costs less '
      || 'than the same items bought separately.',
    'Cotton blend', 'Queen', 'Grey', 'Plain',
    118000.00, 145000.00, 8, 2, true,
    'Machine wash at 40°C with like colours. Tumble dry low and remove promptly.',
    'https://images.unsplash.com/photo-1616594039964-ae9021a400a0?w=600&h=600&fit=crop'
  ),
  (
    'Living Room Refresh Bundle — 3-Piece',
    'living-room-refresh-bundle-3-piece',
    'combos-bundles',
    'DEV-CB-LVN3',
    'A throw, a set of two cushion covers and a reed diffuser, picked to go together.',
    'Three pieces that change a sitting room in an afternoon: a textured throw, a set of '
      || 'two cushion covers and a reed diffuser. Cheaper as a bundle than bought one by one.',
    'Mixed', 'One size', 'Cream', 'Mixed',
    42000.00, 49500.00, 11, 3, false,
    'Care instructions are listed on each piece. Wash the throw and covers at 30°C.',
    'https://images.unsplash.com/photo-1555041469-a586c61ea9bc?w=600&h=600&fit=crop'
  ),
  (
    'Honeycomb Waffle Throw Blanket — 130 x 170 cm',
    'honeycomb-waffle-throw-blanket-130-x-170',
    'blankets',
    'DEV-TH-WAFFLE',
    'Cotton waffle throw with tasselled ends, warm without the bulk of fleece.',
    'A waffle weave traps air without the weight of fleece, so this throw is warm on a '
      || 'sofa and still folds small enough to keep on a bed. The ends are knotted into '
      || 'tassels and the cotton softens with every wash.',
    'Waffle-weave cotton', '130 x 170 cm', 'Oat', 'Waffle',
    19500.00, 24000.00, 20, 5, true,
    'Machine wash at 40°C with like colours and tumble dry low.',
    'https://images.unsplash.com/photo-1579656381226-5fc0f0100c3b?w=600&h=600&fit=crop'
  )
) as v(
  name, slug, category_slug, sku, short_description, description,
  material, size, color, pattern,
  price, compare_at_price, stock_quantity, low_stock_threshold, is_featured,
  care_instructions, image_url
)
join public.categories c on c.slug = v.category_slug
where not exists (
  select 1 from public.products p where p.slug = v.slug
);

