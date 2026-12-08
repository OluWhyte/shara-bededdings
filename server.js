require('dotenv').config();
const express = require('express');
const bodyParser = require('body-parser');
const cors = require('cors');
const multer = require('multer');
const { createClient } = require('@supabase/supabase-js');

const app = express();
const PORT = process.env.PORT || 3000;

// Multer configuration for file uploads
const storage = multer.memoryStorage();
const upload = multer({ storage: storage });

app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

// Server-side client: prefer the service role key (Storage writes and admin
// routes need to bypass RLS). Falls back to the anon key for read-only setups.
const supabaseKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;

if (!process.env.SUPABASE_URL || !supabaseKey) {
  console.error(
    'Missing SUPABASE_URL / SUPABASE_ANON_KEY. Copy .env.example to .env and fill it in.'
  );
  process.exit(1);
}

const supabase = createClient(process.env.SUPABASE_URL, supabaseKey);

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Categories endpoint
app.get('/api/categories', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('categories')
      .select('*')
      .order('sort_order');
    if (error) throw error;
    res.json(data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Products list endpoint
app.get('/api/products', async (req, res) => {
  try {
    let query = supabase.from('products').select('*, categories (name, slug)');
    const category = req.query.category;
    if (category) query = query.eq('category_id', category);
    const search = req.query.search;
    if (search) query = query.or(`name.ilike.%${search}%,description.ilike.%${search}%`);
    const { data, error } = await query.order('created_at', { ascending: false });
    if (error) throw error;
    res.json(data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Product detail endpoint
app.get('/api/products/:slug', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('products')
      .select('*, categories (name, slug), product_images (*)')
      .eq('slug', req.params.slug)
      .single();
    if (error) throw error;
    res.json(data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Cart endpoints
app.get('/api/cart', async (req, res) => {
  try {
    const { userId } = req.query;
    let query = supabase.from('cart_items').select('*, products (*)');
    if (userId) query = query.eq('user_id', userId);
    const { data, error } = await query;
    if (error) throw error;
    res.json(data || []);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/cart', async (req, res) => {
  try {
    const { product_id, quantity, selected_options, user_id } = req.body;
    const { data: existing } = await supabase
      .from('cart_items')
      .select('*')
      .eq('product_id', product_id)
      .maybeSingle();
    if (existing && user_id) {
      const { data, error } = await supabase
        .from('cart_items')
        .update({ quantity: existing.quantity + (quantity || 1) })
        .eq('id', existing.id)
        .select()
        .single();
      if (error) throw error;
      res.json(data);
    } else {
      const { data, error } = await supabase
        .from('cart_items')
        .insert({ product_id, quantity: quantity || 1, selected_options, user_id })
        .select()
        .single();
      if (error) throw error;
      res.json(data);
    }
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.delete('/api/cart/:item_id', async (req, res) => {
  try {
    const { error } = await supabase
      .from('cart_items')
      .delete()
      .eq('id', req.params.item_id);
    if (error) throw error;
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Orders endpoint
app.post('/api/orders', async (req, res) => {
  try {
    const {
      user_id, email, phone,
      shipping_address, billing_address,
      payment_method, stripe_payment_id,
      items, subtotal, tax, shipping, total
    } = req.body;
    const { data: order, error: orderError } = await supabase
      .from('orders')
      .insert({
        user_id, email, phone,
        status: 'pending',
        payment_status: payment_method ? 'pending' : 'pending',
        subtotal, tax, shipping, total,
        shipping_address, billing_address,
        payment_method, stripe_payment_id
      })
      .select()
      .single();
    if (orderError) throw orderError;
    if (items && items.length > 0) {
      const orderItems = items.map(item => (
        { order_id: order.id, product_id: item.product_id, quantity: item.quantity, price: item.price, selected_options: item.selected_options }
      ));
      const { error: itemsError } = await supabase
        .from('order_items')
        .insert(orderItems);
      if (itemsError) throw itemsError;
    }
    if (user_id) {
      await supabase.from('cart_items').delete().eq('user_id', user_id);
    }
    res.json({ success: true, order });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Orders by user endpoint
app.get('/api/orders/:userId', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('orders')
      .select('*, order_items (*, products (*))')
      .eq('user_id', req.params.userId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    res.json(data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Reviews endpoints
app.get('/api/products/:productId/reviews', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('reviews')
      .select('*, profiles (full_name)')
      .eq('product_id', req.params.productId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    res.json(data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/reviews', async (req, res) => {
  try {
    const { product_id, rating, title, review_text, user_id } = req.body;
    const { data, error } = await supabase
      .from('reviews')
      .insert({ product_id, rating, title, review_text, user_id })
      .select()
      .single();
    if (error) throw error;
    res.json(data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Size guide endpoint
app.get('/api/size-guide', async (req, res) => {
  try {
    const { category } = req.query;
    let query = supabase.from('size_guide').select('*');
    if (category) query = query.eq('product_category', category);
    const { data, error } = await query.order('created_at');
    if (error) throw error;
    res.json(data || []);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Material info endpoint
app.get('/api/material-info', async (req, res) => {
  try {
    const { material } = req.query;
    let query = supabase.from('material_info').select('*');
    if (material) query = query.eq('material_name', material);
    const { data, error } = await query.order('created_at');
    if (error) throw error;
    res.json(data || []);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ===== ADMIN: Product Management =====

// Add new product with image upload
app.post('/api/admin/products', upload.single('image'), async (req, res) => {
  try {
    const file = req.file;
    const {
      name, slug, category_id, brand, sku,
      description, short_description, material,
      thread_count, size, color, pattern,
      price, compare_at_price, stock_quantity,
      low_stock_threshold, is_active, is_featured,
      care_instructions
    } = req.body;

    // Upload image to Supabase Storage if provided
    let image_url = null;
    if (file) {
      const { data, error } = await supabase
        .storage
        .from('product-images')
        .upload(`${slug}-${Date.now()}-${file.originalname}`, file.buffer, {
          contentType: file.mimetype
        });
      if (error) throw error;

      // Get public URL
      const { data: urlData } = supabase
        .storage
        .from('product-images')
        .getPublicUrl(data.path);
      image_url = urlData.publicUrl;
    }

    const { data, error } = await supabase
      .from('products')
      .insert({
        name, slug, category_id, brand, sku,
        description, short_description, material,
        thread_count, size, color, pattern,
        price: parseFloat(price),
        compare_at_price: compare_at_price ? parseFloat(compare_at_price) : null,
        stock_quantity: parseInt(stock_quantity),
        low_stock_threshold: parseInt(low_stock_threshold),
        is_active: is_active === 'true',
        is_featured: is_featured === 'true',
        care_instructions,
        image_url
      })
      .select()
      .single();

    if (error) throw error;
    res.json({ success: true, product: data });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Edit product
app.put('/api/admin/products/:id', upload.single('image'), async (req, res) => {
  try {
    const file = req.file;
    const {
      name, slug, category_id, brand, sku,
      description, short_description, material,
      thread_count, size, color, pattern,
      price, compare_at_price, stock_quantity,
      low_stock_threshold, is_active, is_featured,
      care_instructions
    } = req.body;

    // Prepare update object
    const updateData = {
      name, slug, category_id, brand, sku,
      description, short_description, material,
      thread_count, size, color, pattern,
      price: price ? parseFloat(price) : null,
      compare_at_price: compare_at_price ? parseFloat(compare_at_price) : null,
      stock_quantity: parseInt(stock_quantity),
      low_stock_threshold: parseInt(low_stock_threshold),
      is_active: is_active === 'true',
      is_featured: is_featured === 'true',
      care_instructions
    };

    // Upload new image if provided
    if (file) {
      const { data, error } = await supabase
        .storage
        .from('product-images')
        .upload(`${slug}-${Date.now()}-${file.originalname}`, file.buffer, {
          contentType: file.mimetype
        });
      if (error) throw error;

      const { data: urlData } = supabase
        .storage
        .from('product-images')
        .getPublicUrl(data.path);
      updateData.image_url = urlData.publicUrl;
    }

    const { data, error } = await supabase
      .from('products')
      .update(updateData)
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) throw error;
    res.json({ success: true, product: data });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Delete product
app.delete('/api/admin/products/:id', async (req, res) => {
  try {
    const { error } = await supabase
      .from('products')
      .delete()
      .eq('id', req.params.id);
    if (error) throw error;
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ===== ADMIN: Order Management =====

// Get all orders
app.get('/api/admin/orders', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('orders')
      .select('*, order_items (*, products (*))')
      .order('created_at', { ascending: false });
    if (error) throw error;
    res.json(data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Update order status
app.put('/api/admin/orders/:id', async (req, res) => {
  try {
    const { status, payment_status } = req.body;
    const { data, error } = await supabase
      .from('orders')
      .update({ status, payment_status })
      .eq('id', req.params.id)
      .select()
      .single();
    if (error) throw error;
    res.json({ success: true, order: data });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ===== Endpoints =====

app.listen(PORT, () => {
  console.log('Shara Beddings API running on port ' + PORT);
  console.log('Environment: ' + (process.env.NODE_ENV || 'development'));
});

module.exports = app;
