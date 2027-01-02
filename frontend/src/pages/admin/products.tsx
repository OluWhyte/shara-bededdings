import { useCallback, useEffect, useState, type FormEvent } from 'react';
import AdminLayout from '@/components/admin/AdminLayout';
import AdminToast from '@/components/admin/AdminToast';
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
  type Product,
  type ProductVariant
} from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { describeError, formError, type FriendlyError } from '@/lib/errors';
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
  brand: 'AffordableComfort',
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

/**
 * One thing the product is sold in - a size, a colour, or a size-and-colour pair
 * - with its own price and its own stock. Saving writes exactly one
 * `products.variants` row (see variants.js) through the product's own variant
 * routes, so two colours of the same size can be priced and stocked separately,
 * which is what the product page, the cart and the order read.
 */
type VariantDraft = {
  size: string;
  color: string;
  price: string;
  compareAt: string;
  sku: string;
  /** Units on the shelf for this exact size/colour. 0 means listed but sold out. */
  stock: string;
};

const EMPTY_VARIANT_DRAFT: VariantDraft = {
  size: '',
  color: '',
  price: '',
  compareAt: '',
  sku: '',
  stock: ''
};

const MAX_COLOR_VARIANTS = 8;
let nextVariantKey = 0;

// The sizes a bedding shop is most likely to type. Only ever shown as
// suggestions under the size inputs - the admin can write anything ("45 x 45 cm",
// "One size") and nothing here is required.
const COMMON_SIZE_SUGGESTIONS = [
  'Single',
  'Double',
  'Twin',
  'Full',
  'Queen',
  'King',
  'Super King',
  'Standard',
  'One size'
];

// Trims, drops blanks and keeps one spelling of each option name, so "Queen"
// typed once is offered as "Queen" the next time rather than "queen".
function uniqueOptionNames(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const name = value.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(name);
  }
  return result;
}

// The Category dropdown offers the shop's own categories plus this sentinel,
// which swaps the select for a text input. Adding a category posts it to
// /api/admin/categories and selects it, so a product never has to be filed under
// a category that does not describe it.
const NEW_CATEGORY_OPTION = '__new__';

function newColorVariantDraft(): ProductColorVariantDraft {
  nextVariantKey += 1;
  return { key: `colour-${nextVariantKey}`, name: '', hex: '', imageRef: '' };
}

// The rows a product is sold in, read straight off products.variants: one entry
// per size+colour the API stored, in the order the admin listed them.
function variantsOfProduct(product: Product | null): ProductVariant[] {
  return Array.isArray(product?.variants) ? (product?.variants ?? []) : [];
}

// The identity the API matches a variant on: its two option values, compared
// case-insensitively (variantKey in variants.js).
function variantRowKey(row: { size?: string | null; color?: string | null }): string {
  const size = (row.size ?? '').trim().toLowerCase();
  const color = (row.color ?? '').trim().toLowerCase();
  return `${size}|${color}`;
}

function variantRowLabel(row: { size?: string | null; color?: string | null }): string {
  return [row.size, row.color]
    .map((part) => (part ?? '').trim())
    .filter(Boolean)
    .join(' / ');
}

function variantDraftFromRow(row: ProductVariant): VariantDraft {
  const text = (value: string | number | null | undefined) =>
    value === null || value === undefined ? '' : String(value);
  return {
    size: text(row.size),
    color: text(row.color),
    price: text(row.price),
    compareAt: text(row.compare_at_price),
    sku: text(row.sku),
    stock: text(row.stock_quantity)
  };
}

// "4 in stock" / "sold out", the way the product page says it. A row written
// before stock moved onto the variant has no number of its own - the product's
// stock is used for it, so say that rather than claiming it is sold out.
function variantStockLabel(row: ProductVariant): string {
  const raw = row.stock_quantity;
  if (raw === null || raw === undefined || raw === '') return 'stock not set';
  const stock = Number(raw);
  if (!Number.isFinite(stock)) return 'stock not set';
  return stock === 0 ? 'sold out' : `${Math.trunc(stock)} in stock`;
}

// "3 variants" / "1 variant" / "sold as one item", for the row and the dialog.
function variantCountLabel(count: number): string {
  if (count === 0) return 'sold as one item';
  return `${count} ${count === 1 ? 'variant' : 'variants'}`;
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

// The slug only feeds the product URL (and the photo path). It is derived from
// the name so the admin never has to think about it, but it stays editable.
function slugifyProductName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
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
  const [error, setError] = useState<FriendlyError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<ProductForm>(EMPTY_FORM);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [galleryFiles, setGalleryFiles] = useState<File[]>([]);
  const [colorVariants, setColorVariants] = useState<ProductColorVariantDraft[]>([]);
  const [saving, setSaving] = useState(false);
  // ── The variants dialog: one product's sizes/colours, one row at a time ──
  // `variantProductId` says which product it is about, `variantDraft` is the row
  // being typed (null while the list is only being looked at), and `variantTarget`
  // names the row that is being changed - null while a new one is being added.
  const [variantProductId, setVariantProductId] = useState<string | null>(null);
  const [variantDraft, setVariantDraft] = useState<VariantDraft | null>(null);
  const [variantTarget, setVariantTarget] = useState<{ size: string; color: string } | null>(null);
  const [variantSaving, setVariantSaving] = useState(false);
  const [variantError, setVariantError] = useState<FriendlyError | null>(null);
  const [homepageSavingId, setHomepageSavingId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [addingCategory, setAddingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [categorySaving, setCategorySaving] = useState(false);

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
      setError(describeError(caught, 'Could not load products.'));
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

  // Typing a name fills the slug until the admin edits the slug themselves.
  // Existing products keep their slug so links never break while editing.
  function updateName(name: string) {
    setForm((current) => {
      const autoSlug =
        current.slug === '' || current.slug === slugifyProductName(current.name);
      return {
        ...current,
        name,
        slug: editingId || !autoSlug ? current.slug : slugifyProductName(name)
      };
    });
  }

  function startCreate() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setImageFile(null);
    setGalleryFiles([]);
    setColorVariants([]);
    setAddingCategory(false);
    setNewCategoryName('');
    setShowForm(true);
  }

  function cancelForm() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setImageFile(null);
    setGalleryFiles([]);
    setColorVariants([]);
    setAddingCategory(false);
    setNewCategoryName('');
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

  // ── Variants dialog ────────────────────────────────────────────────────────
  // Everything about what the product is sold in happens here, one row at a
  // time, through the product's own variant routes: POST to add a row, PATCH to
  // change the row named by `variantTarget`, DELETE to remove one. The product's
  // name, photos and description are never resent, so a price fix on Queen
  // cannot overwrite what another screen just changed.
  function openVariants(product: Product) {
    setVariantProductId(product.id);
    setVariantTarget(null);
    setVariantDraft(null);
    setVariantError(null);
    setNotice(null);
    setError(null);
  }

  function closeVariants() {
    setVariantProductId(null);
    setVariantDraft(null);
    setVariantTarget(null);
    setVariantError(null);
  }

  function startAddVariant(product: Product) {
    setVariantTarget(null);
    setVariantError(null);
    // A first variant starts at the product's own price: the usual case is that
    // the sizes differ only in stock.
    setVariantDraft({
      ...EMPTY_VARIANT_DRAFT,
      price: variantsOfProduct(product).length === 0 ? formatPriceInput(product.price) : ''
    });
  }

  function startEditVariant(row: ProductVariant) {
    setVariantTarget({ size: (row.size ?? '').trim(), color: (row.color ?? '').trim() });
    setVariantError(null);
    setVariantDraft(variantDraftFromRow(row));
  }

  function cancelVariantDraft() {
    setVariantTarget(null);
    setVariantDraft(null);
    setVariantError(null);
  }

  function updateVariantDraft(patch: Partial<VariantDraft>) {
    setVariantDraft((current) => (current ? { ...current, ...patch } : current));
  }

  // The query the API matches a row on: ?size=…&color=…, either one alone, never
  // both blank.
  function variantQuery(target: { size: string; color: string }): string {
    const params = new URLSearchParams();
    if (target.size.trim()) params.set('size', target.size.trim());
    if (target.color.trim()) params.set('color', target.color.trim());
    return params.toString();
  }

  async function saveVariant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!variantProduct || !variantDraft) return;

    const size = variantDraft.size.trim();
    const color = variantDraft.color.trim();
    const stock = variantDraft.stock.trim();
    if (!size && !color) {
      setVariantError(formError('Give this variant a size, a colour, or both.', 'Check the variant'));
      return;
    }
    // Stock is per variant and has to be answered: 0 is a real answer (listed but
    // sold out), a blank would be read as unlimited by one screen and as nothing
    // by the next.
    if (stock === '' || !Number.isFinite(Number(stock)) || Number(stock) < 0) {
      setVariantError(
        formError(
          'Enter how many are in stock. Use 0 if this variant is sold out.',
          'Check the variant'
        )
      );
      return;
    }
    // The same size/colour pair twice would be one row written over another:
    // catch it here, where the row can be pointed at.
    const key = variantRowKey({ size, color });
    const editingKey = variantTarget ? variantRowKey(variantTarget) : null;
    const clash = variantsOfProduct(variantProduct).some(
      (row) => variantRowKey(row) === key && variantRowKey(row) !== editingKey
    );
    if (clash) {
      setVariantError(
        formError(
          `“${variantRowLabel({ size, color })}” is already listed. Edit that variant instead.`,
          'Check the variant'
        )
      );
      return;
    }

    setVariantSaving(true);
    setVariantError(null);
    try {
      const body = JSON.stringify({
        size,
        color,
        price: variantDraft.price,
        compare_at_price: variantDraft.compareAt,
        sku: variantDraft.sku.trim(),
        stock_quantity: stock
      });
      if (variantTarget) {
        await authedFetch(
          `/api/admin/products/${variantProduct.id}/variants?${variantQuery(variantTarget)}`,
          { method: 'PATCH', body }
        );
      } else {
        await authedFetch(`/api/admin/products/${variantProduct.id}/variants`, {
          method: 'POST',
          body
        });
      }
      const message = variantTarget ? 'Variant updated.' : 'Variant added.';
      cancelVariantDraft();
      await loadAll();
      setNotice(message);
    } catch (caught) {
      setVariantError(describeError(caught, 'Could not save the variant.'));
    } finally {
      setVariantSaving(false);
    }
  }

  async function removeVariant(product: Product, row: ProductVariant) {
    const label = variantRowLabel(row) || 'this variant';
    if (!window.confirm(`Remove “${label}” from ${product.name}?`)) return;
    setVariantError(null);
    try {
      await authedFetch(
        `/api/admin/products/${product.id}/variants?${variantQuery({
          size: (row.size ?? '').trim(),
          color: (row.color ?? '').trim()
        })}`,
        { method: 'DELETE' }
      );
      // The row that was open in the form may be the one that just went.
      if (variantTarget && variantRowKey(variantTarget) === variantRowKey(row)) cancelVariantDraft();
      await loadAll();
      const left = variantsOfProduct(product).length - 1;
      setNotice(
        left === 0
          ? `Variant removed. ${product.name} is now sold as one item at ${formatPrice(product.price, product.currency)}.`
          : 'Variant removed.'
      );
    } catch (caught) {
      setVariantError(describeError(caught, 'Could not remove the variant.'));
    }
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

  // Creates the category the admin just typed in and files the product under it.
  // The API derives the slug that `/category/<slug>` needs from the name.
  async function addCategory() {
    const name = newCategoryName.trim();
    if (!name) return;
    setCategorySaving(true);
    setError(null);
    setNotice(null);
    try {
      const created = await authedFetch<Category>('/api/admin/categories', {
        method: 'POST',
        body: JSON.stringify({ name })
      });
      setCategories((current) =>
        [...current, created].sort(
          (a, b) =>
            (a.sort_order ?? Number.MAX_SAFE_INTEGER) - (b.sort_order ?? Number.MAX_SAFE_INTEGER)
        )
      );
      updateForm('category_id', created.id);
      setAddingCategory(false);
      setNewCategoryName('');
      setNotice(`Category “${created.name}” added.`);
    } catch (caught) {
      setError(describeError(caught, 'Could not add the category.'));
    } finally {
      setCategorySaving(false);
    }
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
      setError(describeError(caught, 'Could not update homepage visibility.'));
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
        // Slug and brand live in the optional section but the API needs both, so
        // fall back to the derived slug and the house brand.
        ['slug', form.slug.trim() || slugifyProductName(form.name)],
        ['category_id', form.category_id],
        ['brand', form.brand.trim() || 'AffordableComfort'],
        ['sku', form.sku.trim()],
        ['description', form.description.trim()],
        ['short_description', form.short_description.trim()],
        ['material', form.material.trim()],
        ['thread_count', form.thread_count],
        ['size', form.size.trim()],
        ['color', form.color.trim()],
        ['pattern', form.pattern.trim()],
        ['currency', form.currency],
        // A product sold in variants takes its price and stock from them (the API
        // keeps them at the cheapest variant and their total), and those two
        // fields are read-only here, so they are only sent for a listing sold as
        // one item - sending them for a variant product would fight the variants.
        ...(editingVariantCount > 0
          ? []
          : ([
              ['price', form.price],
              ['compare_at_price', form.compare_at_price],
              ['stock_quantity', form.stock_quantity]
            ] as Array<[string, string]>)),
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
      // `variants` is deliberately not sent: what the product is sold in is
      // changed one row at a time on the variants screen, and leaving the key out
      // keeps a product edit from overwriting the list it does not show.

      if (imageFile) data.append('image', imageFile);
      for (const file of galleryFiles) data.append('images', file);

      const message = editingId ? 'Product updated.' : 'Product created.';
      let created: Product | null = null;
      if (editingId) {
        await authedFetch(`/api/admin/products/${editingId}`, { method: 'PUT', body: data });
      } else {
        created = await authedFetch<Product>('/api/admin/products', {
          method: 'POST',
          body: data
        });
      }
      startCreate();
      setShowForm(false);
      await loadAll();
      // A new product is empty: straight on to the sizes and colours it is sold
      // in, which is the next thing the shop needs and the only place they live.
      if (created) {
        openVariants(created);
        setNotice(
          'Product created. Now add each size or colour it comes in — or close this if it is ' +
            'sold as one item.'
        );
      } else {
        setNotice(message);
      }
    } catch (caught) {
      setError(describeError(caught, 'Could not save the product.'));
    } finally {
      setSaving(false);
    }
  }

  async function deleteProduct(product: Product) {
    if (
      !window.confirm(
        `Delete “${product.name}”? This cannot be undone.\n\n` +
          'Orders that include it keep the name, photo and price that were bought — only the ' +
          'catalogue listing, its gallery and its reviews are removed.'
      )
    )
      return;
    setError(null);
    setNotice(null);
    try {
      await authedFetch(`/api/admin/products/${product.id}`, { method: 'DELETE' });
      if (editingId === product.id) startCreate();
      await loadAll();
      setNotice('Product deleted.');
    } catch (caught) {
      setError(describeError(caught, 'Could not delete the product.'));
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
      setError(describeError(caught, 'Could not remove the photo.'));
    }
  }

  const editingProduct = editingId ? products.find((item) => item.id === editingId) ?? null : null;
  // The product the variants dialog is open for (the dialog reads it from the
  // freshly loaded list, so a save is reflected without closing it).
  const variantProduct = variantProductId
    ? products.find((item) => item.id === variantProductId) ?? null
    : null;
  const variantRows = variantsOfProduct(variantProduct);
  const existingGalleryImages = (editingProduct?.product_images ?? []).filter(
    (image) => !image.is_primary && image.url !== editingProduct?.image_url
  );
  // A product sold in variants takes its price and stock from them: the API keeps
  // products.price at the cheapest variant and stock_quantity at their total, so
  // those two fields are shown read-only here and changed on the variants screen.
  const editingVariantCount = variantsOfProduct(editingProduct).length;
  // Offered as suggestions on the variant form: whatever other listings already
  // call their sizes, then the sizes a bedding shop is likely to type. Typing
  // stays free — this only keeps "Queen" spelled the same way twice.
  const sizeSuggestions = uniqueOptionNames([
    ...variantRows.map((row) => row.size ?? ''),
    ...products.map((product) => product.size ?? ''),
    ...products.flatMap((product) => (product.variants ?? []).map((variant) => variant.size ?? '')),
    ...COMMON_SIZE_SUGGESTIONS
  ]);
  // Colour suggestions for the variant form: the colours this product already
  // uses, then every colour its swatches define, so a second size of "Ivory" is
  // typed the same way as the first.
  const colourSuggestions = uniqueOptionNames([
    ...variantRows.map((row) => row.color ?? ''),
    ...(variantProduct?.color_variants ?? []).map((swatch) => swatch.name ?? ''),
    ...products.flatMap((product) =>
      (product.variants ?? []).map((variant) => variant.color ?? '')
    )
  ]);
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
      <AdminToast
        error={error}
        notice={notice}
        onDismissError={() => setError(null)}
        onDismissNotice={() => setNotice(null)}
      />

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

          {/* ── Essentials: only what a product card and the homepage show ── */}
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className={fieldLabelClass}>
              Name *
              <Input
                required
                value={form.name}
                onChange={(e) => updateName(e.target.value)}
                placeholder="Egyptian cotton sheet set"
              />
            </label>
            <div className={fieldLabelClass}>
              <span>Category</span>
              <Select
                aria-label="Category"
                value={addingCategory ? NEW_CATEGORY_OPTION : form.category_id}
                onChange={(e) => {
                  const value = e.target.value;
                  if (value === NEW_CATEGORY_OPTION) {
                    setNewCategoryName('');
                    setAddingCategory(true);
                    return;
                  }
                  setAddingCategory(false);
                  setNewCategoryName('');
                  updateForm('category_id', value);
                }}
              >
                <option value="">No category</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>{category.name}</option>
                ))}
                <option value={NEW_CATEGORY_OPTION}>+ New category…</option>
              </Select>
              {addingCategory && (
                <div className="mt-2 flex items-start gap-2">
                  <Input
                    autoFocus
                    aria-label="New category name"
                    value={newCategoryName}
                    onChange={(e) => setNewCategoryName(e.target.value)}
                    // Enter would otherwise submit the product form.
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void addCategory();
                      }
                    }}
                    placeholder="e.g. Bedside Lamps"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void addCategory()}
                    disabled={categorySaving || newCategoryName.trim() === ''}
                  >
                    {categorySaving ? 'Adding…' : 'Add'}
                  </Button>
                </div>
              )}
            </div>
            <label className={`${fieldLabelClass} sm:col-span-2`}>
              Short description
              <Input
                value={form.short_description}
                onChange={(e) => updateForm('short_description', e.target.value)}
                placeholder="One line shown under the product name on cards"
              />
            </label>
            <div className="grid grid-cols-2 gap-4 sm:col-span-2 sm:grid-cols-4">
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
                  readOnly={editingVariantCount > 0}
                  onChange={(e) => updateForm('price', e.target.value)}
                />
                <span className="mt-1 block text-xs font-normal text-faint">
                  {editingVariantCount > 0
                    ? `The cheapest of its ${editingVariantCount} ${
                        editingVariantCount === 1 ? 'variant' : 'variants'
                      } — each one charges its own price. Change them with “Variants”.`
                    : 'The price customers pay. Sold in sizes or colours? Add each one as a variant, with its own price and stock.'}
                </span>
              </label>
              <label className={fieldLabelClass}>
                Old price ({currencySymbol(form.currency)})
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={form.compare_at_price}
                  onChange={(e) => updateForm('compare_at_price', e.target.value)}
                />
                <span className="mt-1 block text-xs font-normal text-faint">
                  Leave blank if not on sale. Shown crossed out when higher than Price.
                </span>
              </label>
              <label className={fieldLabelClass}>
                Stock
                <Input
                  type="number"
                  min={0}
                  value={form.stock_quantity}
                  readOnly={editingVariantCount > 0}
                  onChange={(e) => updateForm('stock_quantity', e.target.value)}
                />
                {editingVariantCount > 0 && (
                  <span className="mt-1 block text-xs font-normal text-faint">
                    Total across the variants — each one keeps its own stock.
                  </span>
                )}
              </label>
            </div>
            <label className={fieldLabelClass}>
              {editingId ? 'Replace main photo' : 'Main photo'}
              <div className={`relative mt-1 flex items-center gap-3 rounded-control border-2 border-dashed px-3 py-2 transition-colors cursor-pointer ${imageFile ? 'border-ink bg-canvas' : 'border-line-strong hover:border-ink hover:bg-canvas'}`}>
                <input
                  type="file"
                  accept="image/*"
                  className="absolute inset-0 cursor-pointer opacity-0"
                  onChange={(e) => setImageFile(e.target.files?.[0] ?? null)}
                />
                {heroPreviewUrl ? (
                  <img src={heroPreviewUrl} alt="Main photo preview" className="h-12 w-12 shrink-0 rounded-control object-cover" />
                ) : (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" className="h-8 w-8 shrink-0 text-faint" aria-hidden>
                    <rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><polyline points="21 15 16 10 5 21" />
                  </svg>
                )}
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink truncate">
                    {imageFile ? imageFile.name : 'Click or drag to upload'}
                  </p>
                  <p className="text-xs text-faint">PNG, JPG, WebP — up to 4 MB</p>
                </div>
              </div>
            </label>
          </div>

          {/* ── Colour swatches: how each colour name looks, and the photo it swaps
              to. Only in the edit dialog - a colour is introduced by adding it to a
              variant, so there is nothing to style until one exists. ── */}
          {editingId && (
          <div className="mt-6 rounded-control border border-line p-3 sm:p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-sm font-medium text-label">
                  Colour swatches
                  <span className="ml-2 text-xs font-normal text-faint">
                    optional — looks only
                  </span>
                </p>
                <p className="mt-1 text-xs text-faint">
                  Which colours the product comes in is decided by its variants (“Variants” on the
                  product list). This block only decides how each colour name looks: its swatch
                  colour and the photo a shopper sees when they click it. Type the names exactly as
                  you typed them on the variants; anything you leave out still shows a colour dot,
                  just without its own photo. Up to {MAX_COLOR_VARIANTS}.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={addColorVariant}
                disabled={colorVariants.length >= MAX_COLOR_VARIANTS}
              >
                {colorVariants.length === 0 ? '+ Add a colour' : '+ Add another colour'}
              </Button>
            </div>

            <datalist id="product-colour-options">
              {colourSuggestions.map((option) => (
                <option key={option} value={option} />
              ))}
            </datalist>

            {colorVariants.length === 0 ? (
              <p className="mt-3 text-sm text-faint">
                No colour swatches yet — every colour still shows a plain colour dot on the product
                page, it just swaps no photo.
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
                            // The colour names the product's variants already use, so a
                            // swatch matches a colour instead of inventing a new one.
                            list="product-colour-options"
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
          )}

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
          </div>
          <p className="mt-2 text-xs text-faint">
            Untick &ldquo;Show on homepage&rdquo; to hide this product from all homepage sections and
            the homepage product grid. It stays active in categories and on its product page.
          </p>
          {/* ── Deep details: only shown on the product page. All optional. ── */}
          <details className="mt-5 rounded-control border border-line">
            <summary className="cursor-pointer select-none px-3 py-3 text-sm font-medium text-label">
              More details for the product page (optional)
              <span className="mt-1 block text-xs font-normal text-faint">
                Size, colour, material, care instructions, full description, brand, SKU, slug,
                gallery photos and homepage carousels. Anything left blank is simply not shown on
                the storefront.
              </span>
            </summary>
            <div className="border-t border-line px-3 pb-4 pt-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className={`${fieldLabelClass} sm:col-span-2`}>
                  Full description
                  <Textarea
                    rows={3}
                    value={form.description}
                    onChange={(e) => updateForm('description', e.target.value)}
                    placeholder="Shown on the product page"
                  />
                </label>
                <label className={fieldLabelClass}>
                  Size (only when you sell one size)
                  <Input value={form.size} onChange={(e) => updateForm('size', e.target.value)} placeholder="Queen" />
                  <span className="mt-1 block text-xs font-normal text-faint">
                    Shown on the product page for a listing sold as one item. If it is sold in
                    several sizes (or colours), add them as variants on the product list instead —
                    each variant carries its own price and stock.
                  </span>
                </label>
                <label className={fieldLabelClass}>
                  Colour
                  <Input value={form.color} onChange={(e) => updateForm('color', e.target.value)} placeholder="Ivory" />
                </label>
                <label className={fieldLabelClass}>
                  Material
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
                  Low stock threshold
                  <Input type="number" min={0} value={form.low_stock_threshold} onChange={(e) => updateForm('low_stock_threshold', e.target.value)} />
                </label>
                <label className={`${fieldLabelClass} sm:col-span-2`}>
                  Care instructions
                  <Textarea rows={2} value={form.care_instructions} onChange={(e) => updateForm('care_instructions', e.target.value)} />
                </label>
                <label className={fieldLabelClass}>
                  Slug
                  <Input
                    value={form.slug}
                    onChange={(e) => updateForm('slug', e.target.value)}
                    placeholder="egyptian-cotton-sheet-set"
                  />
                  <span className="mt-1 block text-xs text-faint">
                    The product URL. Filled from the name as you type.
                  </span>
                </label>
                <label className={fieldLabelClass}>
                  Brand
                  <Input value={form.brand} onChange={(e) => updateForm('brand', e.target.value)} placeholder="AffordableComfort" />
                </label>
                <label className={fieldLabelClass}>
                  SKU
                  <Input value={form.sku} onChange={(e) => updateForm('sku', e.target.value)} />
                </label>
                <label className="flex items-center gap-2 text-sm sm:pt-6">
                  <Checkbox checked={form.is_featured} onChange={(e) => updateForm('is_featured', e.target.checked)} />
                  Featured
                </label>
              </div>
              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className={`${fieldLabelClass} sm:col-span-2`}>
                  Gallery photos (up to 6)
                  <div className={`relative mt-1 flex items-center gap-3 rounded-control border-2 border-dashed px-3 py-2 transition-colors cursor-pointer ${galleryFiles.length > 0 ? 'border-ink bg-canvas' : 'border-line-strong hover:border-ink hover:bg-canvas'}`}>
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      className="absolute inset-0 cursor-pointer opacity-0"
                      onChange={(e) => setGalleryFiles(Array.from(e.target.files ?? []).slice(0, 6))}
                    />
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" className="h-8 w-8 shrink-0 text-faint" aria-hidden>
                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" />
                    </svg>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-ink">
                        {galleryFiles.length > 0
                          ? `${galleryFiles.length} file${galleryFiles.length > 1 ? 's' : ''} selected`
                          : 'Click or drag to upload gallery photos'}
                      </p>
                      <p className="text-xs text-faint">Up to 6 photos. Shown on the product detail page.</p>
                    </div>
                    {galleryFiles.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 shrink-0">
                        {newGalleryPreviews.map((url, i) => (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img key={i} src={url} alt={`Gallery ${i + 1}`} className="h-10 w-10 rounded-control object-cover ring-1 ring-line" />
                        ))}
                      </div>
                    )}
                  </div>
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
            </div>
          </details>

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

        {/* ── Variants modal: what the product is actually sold in ── */}
        {variantProductId && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            {/* Backdrop — click to close */}
            <div className="absolute inset-0 bg-black/40" onClick={closeVariants} aria-hidden />
            <div className="relative z-10 flex max-h-[90vh] w-full max-w-2xl flex-col overflow-y-auto rounded-panel bg-white shadow-2xl">
              <Card className="flex-1 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-medium">Sizes &amp; colours</h2>
                  <Button variant="link" size="inline" onClick={closeVariants}>
                    Close
                  </Button>
                </div>

                {/* The product's own details, read off the listing: only what the shop
                    sells is set here, never its name, photos or description. */}
                {variantProduct ? (
                  <div className="mt-4 flex items-start gap-3 rounded-control border border-line bg-canvas p-3">
                    <div className="h-14 w-14 shrink-0 overflow-hidden rounded-control bg-surface">
                      {variantProduct.image_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={variantProduct.image_url}
                          alt={variantProduct.name}
                          className="h-full w-full object-cover"
                        />
                      ) : null}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{variantProduct.name}</p>
                      <p className="text-xs text-faint">
                        {variantProduct.categories?.name ?? 'no category'} ·{' '}
                        {formatPrice(variantProduct.price, variantProduct.currency)} ·{' '}
                        {variantCountLabel(variantRows.length)}
                      </p>
                    </div>
                  </div>
                ) : (
                  <p className="mt-4 text-sm text-faint">Loading…</p>
                )}

                <p className="mt-3 text-xs text-faint">
                  One row per thing you sell: a size, a colour, or a size in a colour. Each row has
                  its own price and its own stock, so Queen can cost more than Double and sell out
                  on its own. The product&apos;s own price and stock follow the cheapest row and
                  their total. With no rows the product is sold as one item at its own price.
                </p>

                {variantError && (
                  <Alert tone="error" className="mt-3">
                    <span className="font-medium">{variantError.title}</span>
                    {variantError.message ? ` ${variantError.message}` : ''}
                    {variantError.hint ? ` ${variantError.hint}` : ''}
                  </Alert>
                )}

                {variantProduct && variantDraft && (
                  <Card as="form" onSubmit={(event) => void saveVariant(event)} className="mt-4 p-3 sm:p-4">
                    <p className="text-sm font-medium text-label">
                      {variantTarget
                        ? `Change ${variantRowLabel(variantTarget) || 'variant'}`
                        : 'New variant'}
                    </p>
                    <datalist id="variant-size-options">
                      {sizeSuggestions.map((option) => (
                        <option key={option} value={option} />
                      ))}
                    </datalist>
                    <datalist id="variant-colour-options">
                      {colourSuggestions.map((option) => (
                        <option key={option} value={option} />
                      ))}
                    </datalist>
                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className={fieldLabelClass}>
                        Size
                        <Input
                          list="variant-size-options"
                          maxLength={40}
                          value={variantDraft.size}
                          onChange={(e) => updateVariantDraft({ size: e.target.value })}
                          placeholder="e.g. Queen"
                        />
                      </label>
                      <label className={fieldLabelClass}>
                        Colour
                        <Input
                          list="variant-colour-options"
                          maxLength={40}
                          value={variantDraft.color}
                          onChange={(e) => updateVariantDraft({ color: e.target.value })}
                          placeholder="e.g. Ivory"
                        />
                      </label>
                    </div>
                    <p className="mt-1 text-xs text-faint">
                      Fill in both to sell Queen in Ivory as its own row, or just one of them for a
                      product sold in sizes only (or colours only).
                    </p>
                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className={fieldLabelClass}>
                        Price ({currencySymbol(variantProduct.currency)}) *
                        <Input
                          required
                          type="number"
                          min={0}
                          step="0.01"
                          inputMode="decimal"
                          value={variantDraft.price}
                          onChange={(e) => updateVariantDraft({ price: e.target.value })}
                          placeholder="0.00"
                        />
                      </label>
                      <label className={fieldLabelClass}>
                        Old price ({currencySymbol(variantProduct.currency)})
                        <Input
                          type="number"
                          min={0}
                          step="0.01"
                          inputMode="decimal"
                          value={variantDraft.compareAt}
                          onChange={(e) => updateVariantDraft({ compareAt: e.target.value })}
                          placeholder="optional"
                        />
                      </label>
                      <label className={fieldLabelClass}>
                        SKU
                        <Input
                          value={variantDraft.sku}
                          onChange={(e) => updateVariantDraft({ sku: e.target.value })}
                          placeholder="optional"
                        />
                      </label>
                      <label className={fieldLabelClass}>
                        Stock *
                        <Input
                          required
                          type="number"
                          min={0}
                          step="1"
                          inputMode="numeric"
                          value={variantDraft.stock}
                          onChange={(e) => updateVariantDraft({ stock: e.target.value })}
                          placeholder="0"
                        />
                        <span className="mt-1 block text-xs font-normal text-faint">
                          0 lists it as sold out. Only this variant counts down when it sells.
                        </span>
                      </label>
                    </div>
                    <div className="mt-4 flex flex-wrap gap-3">
                      <Button type="submit" variant="primary" disabled={variantSaving}>
                        {variantSaving
                          ? 'Saving…'
                          : variantTarget
                            ? 'Save variant'
                            : 'Add variant'}
                      </Button>
                      <Button variant="secondary" onClick={cancelVariantDraft}>
                        Cancel
                      </Button>
                    </div>
                  </Card>
                )}

                {!variantDraft && variantProduct && (
                  <>
                    {variantRows.length === 0 ? (
                      <p className="mt-4 text-sm text-faint">
                        Nothing listed yet — this product is sold as one item at{' '}
                        {formatPrice(variantProduct.price, variantProduct.currency)}.
                      </p>
                    ) : (
                      <ul className="mt-4 space-y-2">
                        {variantRows.map((row) => (
                          <li
                            key={variantRowKey(row)}
                            className="flex flex-wrap items-center gap-3 rounded-control border border-line p-3"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="font-medium">{variantRowLabel(row) || 'Variant'}</p>
                              <p className="mt-0.5 text-sm text-muted">
                                {formatPrice(row.price, variantProduct.currency)} ·{' '}
                                {variantStockLabel(row)}
                                {row.sku ? ` · ${row.sku}` : ''}
                              </p>
                            </div>
                            <Button variant="outline" size="sm" onClick={() => startEditVariant(row)}>
                              Edit
                            </Button>
                            <Button
                              variant="danger-ghost"
                              size="inline-xs"
                              onClick={() => void removeVariant(variantProduct, row)}
                            >
                              Remove
                            </Button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="mt-4">
                      <Button variant="primary" onClick={() => startAddVariant(variantProduct)}>
                        + Add variant
                      </Button>
                    </div>
                  </>
                )}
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
                    {variantsOfProduct(product).length > 0
                      ? ` · ${variantCountLabel(variantsOfProduct(product).length)}`
                      : ''}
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
                      variant="outline"
                      className="flex-1 sm:flex-none"
                      // What the product is sold in lives here: one row per size,
                      // colour or size-and-colour pair, each with its own price
                      // and stock. A listing with none is sold as one item.
                      onClick={() => openVariants(product)}
                    >
                      {variantsOfProduct(product).length === 0
                        ? '+ Add variant'
                        : `Variants (${variantsOfProduct(product).length})`}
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


