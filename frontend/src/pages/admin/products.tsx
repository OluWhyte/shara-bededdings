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
import {
  apiFetch,
  CURRENCY_OPTIONS,
  currencySymbol,
  formatPrice,
  formatPriceInput,
  HOMEPAGE_SECTION_OPTIONS,
  normalizeCurrency,
  type Category,
  type CurrencyCode,
  type HomepageSection,
  type Product
} from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { colorSwatchHex } from '@/lib/productColors';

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
  currency: CurrencyCode;
  price: string;
  compare_at_price: string;
  stock_quantity: string;
  low_stock_threshold: string;
  is_active: boolean;
  is_featured: boolean;
  show_on_homepage: boolean;
  homepage_sections: HomepageSection[];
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
  currency: 'NGN',
  price: '',
  compare_at_price: '',
  stock_quantity: '0',
  low_stock_threshold: '5',
  is_active: true,
  is_featured: false,
  show_on_homepage: true,
  homepage_sections: [],
  care_instructions: ''
};

type ProductColorVariantDraft = {
  key: string;
  name: string;
  /** Empty means "derive from the colour name" in the UI. */
  hex: string;
  /** '', 'hero', 'gallery:<uuid>', 'new-gallery:<index>' or 'url:<absolute url>'. */
  imageRef: string;
};

type ColorImageOption = {
  ref: string;
  label: string;
  preview: string | null;
};

const MAX_COLOR_VARIANTS = 8;
let nextVariantKey = 0;

function newColorVariantDraft(): ProductColorVariantDraft {
  nextVariantKey += 1;
  return { key: `colour-${nextVariantKey}`, name: '', hex: '', imageRef: '' };
}

function colorVariantDraftsFromProduct(product: Product): ProductColorVariantDraft[] {
  const variants = Array.isArray(product.color_variants) ? product.color_variants : [];
  const gallery = product.product_images ?? [];
  return variants.map((variant) => {
    const rawUrl = variant.image_url ? String(variant.image_url) : '';
    let imageRef = '';
    if (rawUrl) {
      if (product.image_url && rawUrl === product.image_url) {
        imageRef = 'hero';
      } else {
        const match = gallery.find((image) => image.url === rawUrl);
        imageRef = match ? `gallery:${match.id}` : `url:${rawUrl}`;
      }
    }
    nextVariantKey += 1;
    return {
      key: `colour-${nextVariantKey}`,
      name: variant.name ?? '',
      hex: variant.hex && /^#[0-9a-f]{6}$/i.test(variant.hex) ? variant.hex : '',
      imageRef
    };
  });
}

function useFilePreview(file: File | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) {
      setUrl(null);
      return;
    }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url;
}

function useFilePreviews(files: File[]): string[] {
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    const next = files.map((file) => URL.createObjectURL(file));
    setUrls(next);
    return () => {
      for (const url of next) URL.revokeObjectURL(url);
    };
  }, [files]);
  return urls;
}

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
    currency: normalizeCurrency(product.currency),
    price: formatPriceInput(product.price),
    compare_at_price: formatPriceInput(product.compare_at_price),
    stock_quantity: text(product.stock_quantity),
    low_stock_threshold: text(product.low_stock_threshold),
    is_active: Boolean(product.is_active),
    is_featured: Boolean(product.is_featured),
    show_on_homepage: product.show_on_homepage !== false,
    homepage_sections: Array.isArray(product.homepage_sections) ? product.homepage_sections : [],
    care_instructions: text(product.care_instructions)
  };
}

function homepageSectionLabels(sections: HomepageSection[] | undefined): string {
  return (sections ?? [])
    .map(
      (section) =>
        HOMEPAGE_SECTION_OPTIONS.find((option) => option.key === section)?.label ?? section
    )
    .join(', ');
}

export default function AdminProductsPage() {
  const { user, isAdmin, authedFetch } = useAuth();

  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<ProductForm>(EMPTY_FORM);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [galleryFiles, setGalleryFiles] = useState<File[]>([]);
  const [colorVariants, setColorVariants] = useState<ProductColorVariantDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [homepageSavingId, setHomepageSavingId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const heroPreview = useFilePreview(imageFile);
  const newGalleryPreviews = useFilePreviews(galleryFiles);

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
    setColorVariants([]);
    setShowForm(true);
  }

  function cancelForm() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setImageFile(null);
    setGalleryFiles([]);
    setColorVariants([]);
    setShowForm(false);
  }

  function startEdit(product: Product) {
    setEditingId(product.id);
    setForm(formFromProduct(product));
    setImageFile(null);
    setGalleryFiles([]);
    setColorVariants(colorVariantDraftsFromProduct(product));
    setNotice(null);
    setError(null);
    setShowForm(true);
  }

  function addColorVariant() {
    setColorVariants((current) =>
      current.length >= MAX_COLOR_VARIANTS ? current : [...current, newColorVariantDraft()]
    );
  }

  function updateColorVariant(key: string, patch: Partial<ProductColorVariantDraft>) {
    setColorVariants((current) =>
      current.map((variant) => (variant.key === key ? { ...variant, ...patch } : variant))
    );
  }

  function removeColorVariant(key: string) {
    setColorVariants((current) => current.filter((variant) => variant.key !== key));
  }

  function toggleHomepageSection(section: HomepageSection, checked: boolean) {
    setForm((current) => {
      const selected = checked
        ? [...current.homepage_sections, section]
        : current.homepage_sections.filter((key) => key !== section);
      return {
        ...current,
        homepage_sections: HOMEPAGE_SECTION_OPTIONS.map((option) => option.key).filter((key) =>
          selected.includes(key)
        )
      };
    });
  }

  async function setProductHomepageVisibility(product: Product, showOnHomepage: boolean) {
    setHomepageSavingId(product.id);
    setError(null);
    setNotice(null);
    try {
      const data = new FormData();
      data.append('show_on_homepage', showOnHomepage ? 'true' : 'false');
      await authedFetch(`/api/admin/products/${product.id}`, { method: 'PUT', body: data });
      await loadAll();
      setNotice(
        showOnHomepage ? 'Product shown on the homepage.' : 'Product hidden from the homepage.'
      );
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : 'Could not update homepage visibility.'
      );
    } finally {
      setHomepageSavingId(null);
    }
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
        ['currency', form.currency],
        ['price', form.price],
        ['compare_at_price', form.compare_at_price],
        ['stock_quantity', form.stock_quantity],
        ['low_stock_threshold', form.low_stock_threshold],
        ['care_instructions', form.care_instructions.trim()],
        ['is_active', form.is_active ? 'true' : 'false'],
        ['is_featured', form.is_featured ? 'true' : 'false'],
        ['show_on_homepage', form.show_on_homepage ? 'true' : 'false']
      ];
      for (const [key, value] of fields) data.append(key, value);
      data.append('homepage_sections', JSON.stringify(form.homepage_sections));

      const variantPayload = colorVariants
        .map((variant) => {
          const directUrl = variant.imageRef.startsWith('url:')
            ? variant.imageRef.slice('url:'.length)
            : '';
          return {
            name: variant.name.trim(),
            hex: variant.hex.trim(),
            image_ref: directUrl ? '' : variant.imageRef,
            image_url: directUrl
          };
        })
        .filter((variant) => variant.name !== '');
      data.append('color_variants', JSON.stringify(variantPayload));

      if (imageFile) data.append('image', imageFile);
      for (const file of galleryFiles) data.append('images', file);

      const message = editingId ? 'Product updated.' : 'Product created.';
      if (editingId) {
        await authedFetch(`/api/admin/products/${editingId}`, { method: 'PUT', body: data });
      } else {
        await authedFetch('/api/admin/products', { method: 'POST', body: data });
      }
      startCreate();
      setShowForm(false);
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
      setColorVariants((current) =>
        current.map((variant) =>
          variant.imageRef === `gallery:${imageId}` ? { ...variant, imageRef: '' } : variant
        )
      );
      await loadAll();
      setNotice('Photo removed.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not remove the photo.');
    }
  }

  const editingProduct = editingId ? products.find((item) => item.id === editingId) ?? null : null;
  const existingGalleryImages = (editingProduct?.product_images ?? []).filter(
    (image) => !image.is_primary && image.url !== editingProduct?.image_url
  );
  const colorImageOptions: ColorImageOption[] = [];
  const materialOptions = Array.from(
    new Set(
      products
        .map((product) => (product.material ?? '').trim())
        .filter((material): material is string => material.length > 0)
    )
  ).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  const heroPreviewUrl = heroPreview || editingProduct?.image_url || null;
  if (heroPreviewUrl) {
    colorImageOptions.push({
      ref: 'hero',
      label: 'Main product photo',
      preview: heroPreviewUrl
    });
  }
  existingGalleryImages.forEach((image, index) => {
    colorImageOptions.push({
      ref: `gallery:${image.id}`,
      label: `Gallery photo ${index + 1}`,
      preview: image.url
    });
  });
  galleryFiles.forEach((_, index) => {
    colorImageOptions.push({
      ref: `new-gallery:${index}`,
      label: `New upload ${index + 1}`,
      preview: newGalleryPreviews[index] ?? null
    });
  });
  for (const variant of colorVariants) {
    if (
      variant.imageRef.startsWith('url:') &&
      !colorImageOptions.some((option) => option.ref === variant.imageRef)
    ) {
      colorImageOptions.push({
        ref: variant.imageRef,
        label: 'Current tagged photo',
        preview: variant.imageRef.slice('url:'.length)
      });
    }
  }

  return (
    <AdminLayout
      title="Products"
      subtitle="Add, edit and retire items in the catalogue."
      actions={
        <div className="flex gap-2">
          <Button onClick={() => void loadAll()} disabled={loading} variant="secondary">
            {loading ? 'Refreshing…' : 'Refresh'}
          </Button>
          <Button onClick={startCreate} variant="primary">
            + Add product
          </Button>
        </div>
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
        {/* ── Add / Edit product modal ── */}
        {showForm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            {/* Backdrop — click to cancel */}
            <div
              className="absolute inset-0 bg-black/40"
              onClick={cancelForm}
              aria-hidden
            />
            {/* Modal panel */}
            <div className="relative z-10 flex max-h-[90vh] w-full max-w-2xl flex-col overflow-y-auto rounded-panel bg-white shadow-2xl">
              <Card as="form" onSubmit={(event) => void saveProduct(event)} className="flex-1 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-medium">{editingId ? 'Edit product' : 'Add a product'}</h2>
                  <Button variant="link" size="inline" onClick={cancelForm}>
                    {editingId ? 'Cancel edit' : 'Cancel'}
                  </Button>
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
              Material (optional)
              <Input
                list="product-material-options"
                value={form.material}
                onChange={(e) => updateForm('material', e.target.value)}
                placeholder="e.g. Egyptian cotton"
              />
              <datalist id="product-material-options">
                {materialOptions.map((material) => (
                  <option key={material} value={material} />
                ))}
              </datalist>
              <span className="mt-1 block text-xs text-faint">
                Type any material, or leave it blank. Suggestions come from existing products.
              </span>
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
              Currency *
              <Select
                value={form.currency}
                onChange={(e) => updateForm('currency', normalizeCurrency(e.target.value))}
              >
                {CURRENCY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
              <span className="mt-1 block text-xs text-faint">
                Stored with the product. Prices show in this currency on the storefront.
              </span>
            </label>
            <label className={fieldLabelClass}>
              Price ({currencySymbol(form.currency)}) *
              <Input
                required
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                placeholder="0.00"
                value={form.price}
                onChange={(e) => updateForm('price', e.target.value)}
              />
            </label>
            <label className={fieldLabelClass}>
              Compare-at price ({currencySymbol(form.currency)})
              <Input
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                placeholder="0.00"
                value={form.compare_at_price}
                onChange={(e) => updateForm('compare_at_price', e.target.value)}
              />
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
              <Checkbox
                checked={form.show_on_homepage}
                onChange={(e) => updateForm('show_on_homepage', e.target.checked)}
              />
              Show on homepage
            </label>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={form.is_featured} onChange={(e) => updateForm('is_featured', e.target.checked)} />
              Featured
            </label>
          </div>
          <p className="mt-2 text-xs text-faint">
            Untick &ldquo;Show on homepage&rdquo; to hide this product from all homepage sections and
            the homepage product grid. It stays active in categories and on its product page.
          </p>

          <div className="mt-4 rounded-control border border-line p-3">
            <p className="text-sm font-medium text-label">Homepage placement</p>
            <p className="mt-1 text-xs text-faint">
              Pick the curated carousels that should include this product (up to 8 shown per
              carousel). &ldquo;New arrivals&rdquo; and the main product grid are automatic. Category
              browsing is unchanged.
            </p>
            <div className="mt-3 flex flex-wrap gap-6">
              {HOMEPAGE_SECTION_OPTIONS.map((option) => (
                <label key={option.key} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={form.homepage_sections.includes(option.key)}
                    onChange={(e) => toggleHomepageSection(option.key, e.target.checked)}
                  />
                  {option.label}
                </label>
              ))}
            </div>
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
          <div className="mt-6 border-t border-line pt-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-sm font-medium text-label">Available colours</p>
                <p className="mt-1 text-xs text-faint">
                  Shown under the product on the landing page. Upload photos above, then tag each
                  colour with a photo — shoppers click a swatch to swap the product image. Up to{' '}
                  {MAX_COLOR_VARIANTS}.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={addColorVariant}
                disabled={colorVariants.length >= MAX_COLOR_VARIANTS}
              >
                Add colour
              </Button>
            </div>

            {colorVariants.length === 0 ? (
              <p className="mt-3 text-sm text-faint">
                No colour options yet. Add one to show a colour palette under this product.
              </p>
            ) : (
              <div className="mt-3 space-y-3">
                {colorVariants.map((variant, index) => {
                  const selectedOption = colorImageOptions.find(
                    (option) => option.ref === variant.imageRef
                  );
                  const previewUrl =
                    variant.imageRef === ''
                      ? colorImageOptions.find((option) => option.ref === 'hero')?.preview ?? null
                      : selectedOption?.preview ??
                        (variant.imageRef.startsWith('url:')
                          ? variant.imageRef.slice('url:'.length)
                          : null);
                  const taggedLabel =
                    variant.imageRef === ''
                      ? 'Same as main photo (automatic)'
                      : selectedOption?.label ?? 'Missing photo';
                  const displayName = variant.name.trim() || 'colour';

                  return (
                    <div key={variant.key} className="rounded-control border border-line p-3">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] sm:items-end">
                        <label className={fieldLabelClass}>
                          Colour name
                          <Input
                            required
                            maxLength={40}
                            value={variant.name}
                            onChange={(e) =>
                              updateColorVariant(variant.key, { name: e.target.value })
                            }
                            placeholder={index === 0 ? 'White' : 'Black'}
                          />
                        </label>
                        <label className={fieldLabelClass}>
                          Swatch
                          <input
                            type="color"
                            value={variant.hex || colorSwatchHex(variant.name)}
                            onChange={(e) =>
                              updateColorVariant(variant.key, { hex: e.target.value })
                            }
                            aria-label={`Swatch colour for ${displayName}`}
                            className="mt-1 block h-[38px] w-14 cursor-pointer rounded-control border border-line-strong bg-surface p-1"
                          />
                        </label>
                        <label className={fieldLabelClass}>
                          Tagged photo
                          <Select
                            value={variant.imageRef}
                            onChange={(e) =>
                              updateColorVariant(variant.key, { imageRef: e.target.value })
                            }
                          >
                            <option value="">Same as main photo (automatic)</option>
                            {colorImageOptions.map((option) => (
                              <option key={option.ref} value={option.ref}>
                                {option.label}
                              </option>
                            ))}
                          </Select>
                        </label>
                        <Button
                          type="button"
                          variant="danger-ghost"
                          size="inline-xs"
                          onClick={() => removeColorVariant(variant.key)}
                          className="sm:mb-2"
                        >
                          Remove
                        </Button>
                      </div>

                      <div className="mt-3 flex items-center gap-3">
                        <div className="h-16 w-16 shrink-0 overflow-hidden rounded-control border border-line bg-canvas">
                          {previewUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={previewUrl}
                              alt={`Preview for ${displayName}`}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full items-center justify-center px-1 text-center text-[10px] uppercase tracking-wide text-faint">
                              No photo
                            </div>
                          )}
                        </div>
                        <div className="min-w-0 text-xs text-faint">
                          <p>
                            <span className="font-medium text-label">Tagged image:</span>{' '}
                            {taggedLabel}
                          </p>
                          <p className="mt-1">
                            Clicking the {displayName} swatch shows this photo on product cards.
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="mt-5 flex flex-wrap gap-3">
            <Button type="submit" variant="primary" size="lg" disabled={saving}>
              {saving ? 'Saving…' : editingId ? 'Save changes' : 'Create product'}
            </Button>
            <Button variant="secondary" size="lg" onClick={startCreate}>
              Clear form
            </Button>
          </div>
        </Card>
            </div>
          </div>
        )}
        <section>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex h-9 min-w-[200px] items-center rounded-control border border-line-strong bg-surface px-3 focus-within:border-ink sm:min-w-[260px]">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="mr-2 h-4 w-4 shrink-0 text-faint" aria-hidden>
                <circle cx="11" cy="11" r="7" /><path d="m21 21-4.35-4.35" />
              </svg>
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search products…"
                aria-label="Search products"
                className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-faint"
              />
            </div>
          </div>
          <ul className="mt-4 space-y-3">
            {products
              .filter((p) => {
                if (!searchQuery.trim()) return true;
                const q = searchQuery.toLowerCase();
                return (
                  p.name.toLowerCase().includes(q) ||
                  (p.sku ?? '').toLowerCase().includes(q) ||
                  (p.brand ?? '').toLowerCase().includes(q) ||
                  (p.color ?? '').toLowerCase().includes(q)
                );
              })
              .map((product) => {
              const sectionLabels = homepageSectionLabels(product.homepage_sections);
              return (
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
                    {formatPrice(product.price, product.currency)} · stock {product.stock_quantity}
                    {product.is_active ? '' : ' · inactive'}
                    {product.is_featured ? ' · featured' : ''}
                    {product.show_on_homepage === false ? ' · hidden from homepage' : ''}
                    {sectionLabels ? ` · ${sectionLabels}` : ''}
                  </p>
                </div>
                <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">
                  <label className="flex items-center gap-2 whitespace-nowrap text-sm">
                    <Checkbox
                      checked={product.show_on_homepage !== false}
                      disabled={homepageSavingId === product.id}
                      onChange={(event) =>
                        void setProductHomepageVisibility(product, event.target.checked)
                      }
                    />
                    {homepageSavingId === product.id ? 'Saving…' : 'Show on homepage'}
                  </label>
                  <div className="flex flex-1 gap-2 sm:flex-none">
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
                </div>
              </Card>
              );
            })}
            {products.filter((p) => {
              if (!searchQuery.trim()) return true;
              const q = searchQuery.toLowerCase();
              return (
                p.name.toLowerCase().includes(q) ||
                (p.sku ?? '').toLowerCase().includes(q) ||
                (p.brand ?? '').toLowerCase().includes(q) ||
                (p.color ?? '').toLowerCase().includes(q)
              );
            }).length === 0 && !loading && (
              <EmptyState as="li" className="py-10">
                {searchQuery.trim() ? `No products match "${searchQuery}".` : 'No products yet. Use the form above to add the first one.'}
              </EmptyState>
            )}
          </ul>
        </section>
      </div>
    </AdminLayout>
  );
}


