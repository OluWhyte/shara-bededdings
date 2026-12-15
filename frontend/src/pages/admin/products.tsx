import { useCallback, useEffect, useState, type FormEvent } from 'react';
import AdminLayout from '@/components/admin/AdminLayout';
import Alert from '@/components/ui/Alert';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import EmptyState from '@/components/ui/EmptyState';
import {
  Checkbox,
  FileInput,
  Input,
  Select,
  Textarea,
  fieldLabelClass
} from '@/components/ui/Field';
import { apiFetch, formatPrice, type Category, type Product } from '@/lib/api';
import { useAuth } from '@/lib/auth';

type ProductForm = {
  name: string;
  slug: string;
  category_id: string;
  brand: string;
  sku: string;
  description: string;
  short_description: string;
  material: string;
  thread_count: string;
  size: string;
  color: string;
  pattern: string;
  price: string;
  compare_at_price: string;
  stock_quantity: string;
  low_stock_threshold: string;
  is_active: boolean;
  is_featured: boolean;
  care_instructions: string;
};

const EMPTY_FORM: ProductForm = {
  name: '',
  slug: '',
  category_id: '',
  brand: 'Shara',
  sku: '',
  description: '',
  short_description: '',
  material: '',
  thread_count: '',
  size: '',
  color: '',
  pattern: '',
  price: '',
  compare_at_price: '',
  stock_quantity: '0',
  low_stock_threshold: '5',
  is_active: true,
  is_featured: false,
  care_instructions: ''
};

function formFromProduct(product: Product): ProductForm {
  const text = (value: string | number | null | undefined) =>
    value === null || value === undefined ? '' : String(value);
  return {
    name: text(product.name),
    slug: text(product.slug),
    category_id: text(product.category_id),
    brand: text(product.brand),
    sku: text(product.sku),
    description: text(product.description),
    short_description: text(product.short_description),
    material: text(product.material),
    thread_count: text(product.thread_count),
    size: text(product.size),
    color: text(product.color),
    pattern: text(product.pattern),
    price: text(product.price),
    compare_at_price: text(product.compare_at_price),
    stock_quantity: text(product.stock_quantity),
    low_stock_threshold: text(product.low_stock_threshold),
    is_active: Boolean(product.is_active),
    is_featured: Boolean(product.is_featured),
    care_instructions: text(product.care_instructions)
  };
}

export default function AdminProductsPage() {
  const { user, isAdmin, authedFetch } = useAuth();

  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<ProductForm>(EMPTY_FORM);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [galleryFiles, setGalleryFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);

  const loadAll = useCallback(async () => {
    if (!user || !isAdmin) return;
    setLoading(true);
    setError(null);
    try {
      const [nextCategories, nextProducts] = await Promise.all([
        apiFetch<Category[]>('/api/categories'),
        authedFetch<Product[]>('/api/admin/products')
      ]);
      setCategories(nextCategories);
      setProducts(nextProducts);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load products.');
    } finally {
      setLoading(false);
    }
  }, [user, isAdmin, authedFetch]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  function updateForm<K extends keyof ProductForm>(key: K, value: ProductForm[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function startCreate() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setImageFile(null);
    setGalleryFiles([]);
  }

  function startEdit(product: Product) {
    setEditingId(product.id);
    setForm(formFromProduct(product));
    setImageFile(null);
    setGalleryFiles([]);
    setNotice(null);
    setError(null);
  }

  async function saveProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const data = new FormData();
      const fields: Array<[string, string]> = [
        ['name', form.name.trim()],
        ['slug', form.slug.trim()],
        ['category_id', form.category_id],
        ['brand', form.brand.trim()],
        ['sku', form.sku.trim()],
        ['description', form.description.trim()],
        ['short_description', form.short_description.trim()],
        ['material', form.material.trim()],
        ['thread_count', form.thread_count],
        ['size', form.size.trim()],
        ['color', form.color.trim()],
        ['pattern', form.pattern.trim()],
        ['price', form.price],
        ['compare_at_price', form.compare_at_price],
        ['stock_quantity', form.stock_quantity],
        ['low_stock_threshold', form.low_stock_threshold],
        ['care_instructions', form.care_instructions.trim()],
        ['is_active', form.is_active ? 'true' : 'false'],
        ['is_featured', form.is_featured ? 'true' : 'false']
      ];
      for (const [key, value] of fields) data.append(key, value);
      if (imageFile) data.append('image', imageFile);
      for (const file of galleryFiles) data.append('images', file);

      const message = editingId ? 'Product updated.' : 'Product created.';
      if (editingId) {
        await authedFetch(`/api/admin/products/${editingId}`, { method: 'PUT', body: data });
      } else {
        await authedFetch('/api/admin/products', { method: 'POST', body: data });
      }
      startCreate();
      await loadAll();
      setNotice(message);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not save the product.');
    } finally {
      setSaving(false);
    }
  }

  async function deleteProduct(product: Product) {
    if (!window.confirm(`Delete “${product.name}”? This cannot be undone.`)) return;
    setError(null);
    setNotice(null);
    try {
      await authedFetch(`/api/admin/products/${product.id}`, { method: 'DELETE' });
      if (editingId === product.id) startCreate();
      await loadAll();
      setNotice('Product deleted.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not delete the product.');
    }
  }

  async function deleteImage(productId: string, imageId: string) {
    setError(null);
    setNotice(null);
    try {
      await authedFetch(`/api/admin/products/${productId}/images/${imageId}`, {
        method: 'DELETE'
      });
      await loadAll();
      setNotice('Photo removed.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not remove the photo.');
    }
  }

  const editingProduct = editingId ? products.find((item) => item.id === editingId) ?? null : null;

  return (
    <AdminLayout
      title="Products"
      subtitle="Add, edit and retire items in the catalogue."
      actions={
        <Button onClick={() => void loadAll()} disabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh'}
        </Button>
      }
    >
      {error && (
        <Alert role="alert" className="mt-4">
          {error}
        </Alert>
      )}
      {notice && (
        <Alert tone="success" role="status" className="mt-4">
          {notice}
        </Alert>
      )}

      <div className="mt-6 space-y-8">
        <Card as="form" onSubmit={(event) => void saveProduct(event)} className="p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-medium">{editingId ? 'Edit product' : 'Add a product'}</h2>
            {editingId && (
              <Button variant="link" size="inline" onClick={startCreate}>
                Cancel edit
              </Button>
            )}
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className={fieldLabelClass}>
              Name *
              <Input required value={form.name} onChange={(e) => updateForm('name', e.target.value)} />
            </label>
            <label className={fieldLabelClass}>
              Slug *
              <Input required value={form.slug} onChange={(e) => updateForm('slug', e.target.value)} placeholder="egyptian-cotton-sheet-set" />
            </label>
            <label className={fieldLabelClass}>
              Category
              <Select value={form.category_id} onChange={(e) => updateForm('category_id', e.target.value)}>
                <option value="">No category</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>{category.name}</option>
                ))}
              </Select>
            </label>
            <label className={fieldLabelClass}>
              Brand *
              <Input required value={form.brand} onChange={(e) => updateForm('brand', e.target.value)} />
            </label>
            <label className={fieldLabelClass}>
              SKU
              <Input value={form.sku} onChange={(e) => updateForm('sku', e.target.value)} />
            </label>
            <label className={fieldLabelClass}>
              Size *
              <Input required value={form.size} onChange={(e) => updateForm('size', e.target.value)} placeholder="Queen" />
            </label>
            <label className={fieldLabelClass}>
              Colour *
              <Input required value={form.color} onChange={(e) => updateForm('color', e.target.value)} placeholder="Ivory" />
            </label>
            <label className={fieldLabelClass}>
              Material
              <Input value={form.material} onChange={(e) => updateForm('material', e.target.value)} placeholder="Egyptian cotton" />
            </label>
            <label className={fieldLabelClass}>
              Thread count
              <Input type="number" min={0} value={form.thread_count} onChange={(e) => updateForm('thread_count', e.target.value)} />
            </label>
            <label className={fieldLabelClass}>
              Pattern
              <Input value={form.pattern} onChange={(e) => updateForm('pattern', e.target.value)} placeholder="Sateen" />
            </label>
            <label className={fieldLabelClass}>
              Price *
              <Input required type="number" min={0} step="0.01" value={form.price} onChange={(e) => updateForm('price', e.target.value)} />
            </label>
            <label className={fieldLabelClass}>
              Compare-at price
              <Input type="number" min={0} step="0.01" value={form.compare_at_price} onChange={(e) => updateForm('compare_at_price', e.target.value)} />
            </label>
            <label className={fieldLabelClass}>
              Stock quantity
              <Input type="number" min={0} value={form.stock_quantity} onChange={(e) => updateForm('stock_quantity', e.target.value)} />
            </label>
            <label className={fieldLabelClass}>
              Low stock threshold
              <Input type="number" min={0} value={form.low_stock_threshold} onChange={(e) => updateForm('low_stock_threshold', e.target.value)} />
            </label>
            <label className={`${fieldLabelClass} sm:col-span-2`}>
              Short description
              <Input value={form.short_description} onChange={(e) => updateForm('short_description', e.target.value)} />
            </label>
            <label className={`${fieldLabelClass} sm:col-span-2`}>
              Description *
              <Textarea required rows={3} value={form.description} onChange={(e) => updateForm('description', e.target.value)} />
            </label>
            <label className={`${fieldLabelClass} sm:col-span-2`}>
              Care instructions
              <Textarea rows={2} value={form.care_instructions} onChange={(e) => updateForm('care_instructions', e.target.value)} />
            </label>
          </div>
          <div className="mt-4 flex flex-wrap gap-6">
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={form.is_active} onChange={(e) => updateForm('is_active', e.target.checked)} />
              Active (visible in the shop)
            </label>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={form.is_featured} onChange={(e) => updateForm('is_featured', e.target.checked)} />
              Featured
            </label>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className={fieldLabelClass}>
              {editingId ? 'Replace hero photo' : 'Hero photo'}
              <FileInput accept="image/*" onChange={(e) => setImageFile(e.target.files?.[0] ?? null)} />
              <span className="mt-1 block text-xs text-faint">
                Up to 4 MB. Becomes the product&apos;s main image.
              </span>
            </label>
            <label className={fieldLabelClass}>
              Gallery photos (up to 6)
              <FileInput
                accept="image/*"
                multiple
                onChange={(e) => setGalleryFiles(Array.from(e.target.files ?? []).slice(0, 6))}
              />
              <span className="mt-1 block text-xs text-faint">
                Appended to the product gallery.
              </span>
            </label>
          </div>

          {editingProduct && (editingProduct.product_images ?? []).length > 0 && (
            <div className="mt-4">
              <p className="text-sm font-medium text-label">Current gallery</p>
              <div className="mt-2 flex flex-wrap gap-3">
                {(editingProduct.product_images ?? []).map((image) => (
                  <figure key={image.id} className="w-28">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={image.url}
                      alt={image.alt_text ?? editingProduct.name}
                      className="aspect-square w-full rounded-control border border-line object-cover"
                    />
                    <Button
                      variant="danger-ghost"
                      size="inline-xs"
                      onClick={() => void deleteImage(editingProduct.id, image.id)}
                      className="mt-1 w-full"
                    >
                      Remove{image.is_primary ? ' (primary)' : ''}
                    </Button>
                  </figure>
                ))}
              </div>
            </div>
          )}
          <div className="mt-5 flex flex-wrap gap-3">
            <Button type="submit" variant="primary" size="lg" disabled={saving}>
              {saving ? 'Saving…' : editingId ? 'Save changes' : 'Create product'}
            </Button>
            <Button variant="secondary" size="lg" onClick={startCreate}>
              Clear form
            </Button>
          </div>
        </Card>
        <section>
          <h2 className="font-medium">All products</h2>
          <p className="mt-1 text-sm text-subtle">
            Includes inactive products. Only active ones appear in the shop.
          </p>
          <ul className="mt-4 space-y-3">
            {products.map((product) => (
              <Card
                as="li"
                key={product.id}
                className="flex flex-wrap items-center gap-4 p-4"
              >
                <div className="h-16 w-16 shrink-0 overflow-hidden rounded-control bg-canvas">
                  {product.image_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={product.image_url}
                      alt={product.name}
                      className="h-full w-full object-cover"
                    />
                  ) : null}
                </div>
                <div className="min-w-0 flex-1 break-words">
                  <p className="font-medium">{product.name}</p>
                  <p className="text-xs text-faint">
                    {product.slug} · {product.sku || 'no SKU'} ·{' '}
                    {product.categories?.name ?? 'no category'}
                  </p>
                  <p className="mt-1 text-sm text-muted">
                    {formatPrice(product.price)} · stock {product.stock_quantity}
                    {product.is_active ? '' : ' · inactive'}
                    {product.is_featured ? ' · featured' : ''}
                  </p>
                </div>
                <div className="flex w-full gap-2 sm:w-auto">
                  <Button
                    variant="outline"
                    className="flex-1 sm:flex-none"
                    onClick={() => startEdit(product)}
                  >
                    Edit
                  </Button>
                  <Button
                    variant="danger"
                    className="flex-1 sm:flex-none"
                    onClick={() => void deleteProduct(product)}
                  >
                    Delete
                  </Button>
                </div>
              </Card>
            ))}
            {products.length === 0 && !loading && (
              <EmptyState as="li" className="py-10">
                No products yet. Use the form above to add the first one.
              </EmptyState>
            )}
          </ul>
        </section>
      </div>
    </AdminLayout>
  );
}


