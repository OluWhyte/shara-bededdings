import { useCallback, useEffect, useState, type FormEvent } from 'react';
import AdminLayout from '@/components/admin/AdminLayout';
import Alert from '@/components/ui/Alert';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import LinkButton from '@/components/ui/LinkButton';
import {
  FileInput,
  Input,
  Select,
  Textarea,
  fieldLabelClass
} from '@/components/ui/Field';
import { useAuth } from '@/lib/auth';
import {
  DEFAULT_LANDING_CONTENT,
  LANDING_FIELDS,
  mergeLandingContent,
  type LandingContent
} from '@/lib/landing';

type LandingFileKey = 'hero_image' | 'hero_poster' | 'banner_image' | 'video_poster';
type FileState = Record<LandingFileKey, File | null>;

const EMPTY_FILES: FileState = {
  hero_image: null,
  hero_poster: null,
  banner_image: null,
  video_poster: null
};

function ImageField({
  label,
  url,
  previewAlt,
  hint,
  file,
  inputKey,
  onUrlChange,
  onFileChange
}: {
  label: string;
  url: string;
  previewAlt: string;
  hint?: string;
  file: File | null;
  inputKey: number;
  onUrlChange: (value: string) => void;
  onFileChange: (file: File | null) => void;
}) {
  return (
    <div className="rounded-control border border-line bg-canvas/40 p-3">
      <p className="text-sm font-medium text-label">{label}</p>
      <div className="mt-2 overflow-hidden rounded-control border border-line bg-canvas">
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt={previewAlt} className="h-44 w-full object-cover" />
        ) : (
          <div className="flex aspect-video w-full items-center justify-center text-xs text-faint">
            No image
          </div>
        )}
      </div>
      <label className={`${fieldLabelClass} mt-3`}>
        Upload replacement
        <FileInput
          key={`${label}-${inputKey}`}
          accept="image/*"
          onChange={(event) => onFileChange(event.target.files?.[0] ?? null)}
        />
      </label>
      {file && (
        <p className="mt-1 break-all text-xs text-subtle">Selected: {file.name}</p>
      )}
      <label className={`${fieldLabelClass} mt-3`}>
        Image URL
        <Input
          value={url}
          onChange={(event) => onUrlChange(event.target.value)}
          placeholder="https://…"
        />
      </label>
      <p className="mt-1 text-xs text-faint">
        {hint ?? 'Up to 4 MB. A selected upload replaces the URL when you save.'}
      </p>
    </div>
  );
}

export default function AdminLandingPage() {
  const { user, isAdmin, authedFetch } = useAuth();

  const [form, setForm] = useState<LandingContent>(DEFAULT_LANDING_CONTENT);
  const [files, setFiles] = useState<FileState>(EMPTY_FILES);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadContent = useCallback(async () => {
    if (!user || !isAdmin) return;
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const next = await authedFetch<Partial<Record<keyof LandingContent, unknown>>>(
        '/api/admin/landing-content'
      );
      setForm(mergeLandingContent(next));
      setFiles(EMPTY_FILES);
      setFileInputKey((key) => key + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load landing page content.');
    } finally {
      setLoading(false);
    }
  }, [user, isAdmin, authedFetch]);

  useEffect(() => {
    void loadContent();
  }, [loadContent]);

  function updateForm<K extends keyof LandingContent>(key: K, value: LandingContent[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function updateFile(key: LandingFileKey, file: File | null) {
    setFiles((current) => ({ ...current, [key]: file }));
  }

  async function saveContent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const data = new FormData();
      for (const field of LANDING_FIELDS) data.append(field, form[field]);
      if (files.hero_image) data.append('hero_image', files.hero_image);
      if (files.hero_poster) data.append('hero_poster', files.hero_poster);
      if (files.banner_image) data.append('banner_image', files.banner_image);
      if (files.video_poster) data.append('video_poster', files.video_poster);

      const saved = await authedFetch<Partial<Record<keyof LandingContent, unknown>>>(
        '/api/admin/landing-content',
        { method: 'PUT', body: data }
      );
      setForm(mergeLandingContent(saved));
      setFiles(EMPTY_FILES);
      setFileInputKey((key) => key + 1);
      setNotice('Landing page updated. Changes are live on the storefront.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not save landing page content.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <AdminLayout
      title="Landing page"
      subtitle="Edit the hero, image banner, section headings and video call-to-action on the storefront home page."
      actions={
        <LinkButton href="/" target="_blank" rel="noreferrer" variant="secondary">
          View landing page
        </LinkButton>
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

      <form onSubmit={(event) => void saveContent(event)} className="mt-6 space-y-6">
        <Card as="section" className="p-4 sm:p-5">
          <h2 className="font-medium">Hero section</h2>
          <p className="mt-1 text-sm text-subtle">
            The full-width area at the very top of the home page.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className={fieldLabelClass}>
              Background type
              <Select
                value={form.hero_media_type}
                onChange={(event) =>
                  updateForm('hero_media_type', event.target.value === 'image' ? 'image' : 'video')
                }
              >
                <option value="video">Video</option>
                <option value="image">Image</option>
              </Select>
            </label>

            {form.hero_media_type === 'image' ? (
              <>
                <div className="sm:col-span-2">
                  <ImageField
                    label="Hero background image"
                    url={form.hero_image_url}
                    previewAlt={form.hero_image_alt}
                    file={files.hero_image}
                    inputKey={fileInputKey}
                    onUrlChange={(value) => updateForm('hero_image_url', value)}
                    onFileChange={(file) => updateFile('hero_image', file)}
                  />
                </div>
                <label className={`${fieldLabelClass} sm:col-span-2`}>
                  Image alt text
                  <Input
                    maxLength={200}
                    value={form.hero_image_alt}
                    onChange={(event) => updateForm('hero_image_alt', event.target.value)}
                  />
                </label>
              </>
            ) : (
              <>
                <div className="sm:col-span-2">
                  <ImageField
                    label="Video poster / cover image"
                    url={form.hero_video_poster_url}
                    previewAlt="Hero video cover"
                    file={files.hero_poster}
                    inputKey={fileInputKey}
                    onUrlChange={(value) => updateForm('hero_video_poster_url', value)}
                    onFileChange={(file) => updateFile('hero_poster', file)}
                  />
                </div>
                <label className={`${fieldLabelClass} sm:col-span-2`}>
                  Video URL
                  <Input
                    maxLength={2000}
                    value={form.hero_video_url}
                    onChange={(event) => updateForm('hero_video_url', event.target.value)}
                    placeholder="https://…/hero.mp4"
                  />
                </label>
              </>
            )}

            <label className={`${fieldLabelClass} sm:col-span-2`}>
              Eyebrow text
              <Input
                maxLength={80}
                value={form.hero_eyebrow}
                onChange={(event) => updateForm('hero_eyebrow', event.target.value)}
              />
            </label>
            <label className={`${fieldLabelClass} sm:col-span-2`}>
              Heading
              <Textarea
                rows={2}
                maxLength={160}
                value={form.hero_title}
                onChange={(event) => updateForm('hero_title', event.target.value)}
              />
              <span className="mt-1 block text-xs text-faint">Line breaks are preserved.</span>
            </label>
            <label className={`${fieldLabelClass} sm:col-span-2`}>
              Description
              <Textarea
                rows={3}
                maxLength={600}
                value={form.hero_description}
                onChange={(event) => updateForm('hero_description', event.target.value)}
              />
            </label>
            <label className={fieldLabelClass}>
              Primary button label
              <Input
                maxLength={60}
                value={form.hero_primary_cta_label}
                onChange={(event) => updateForm('hero_primary_cta_label', event.target.value)}
              />
            </label>
            <label className={fieldLabelClass}>
              Primary button link
              <Input
                maxLength={500}
                value={form.hero_primary_cta_href}
                onChange={(event) => updateForm('hero_primary_cta_href', event.target.value)}
                placeholder="/#products"
              />
            </label>
            <label className={fieldLabelClass}>
              Secondary button label
              <Input
                maxLength={60}
                value={form.hero_secondary_cta_label}
                onChange={(event) => updateForm('hero_secondary_cta_label', event.target.value)}
              />
            </label>
            <label className={fieldLabelClass}>
              Secondary button link
              <Input
                maxLength={500}
                value={form.hero_secondary_cta_href}
                onChange={(event) => updateForm('hero_secondary_cta_href', event.target.value)}
                placeholder="/size-guide"
              />
            </label>
            <p className="text-xs text-faint sm:col-span-2">
              Leave a button label empty to hide that button. Links can be a path like /size-guide,
              an anchor like #products, or a full https:// URL.
            </p>
          </div>
        </Card>

        <Card as="section" className="p-4 sm:p-5">
          <h2 className="font-medium">Image banner</h2>
          <p className="mt-1 text-sm text-subtle">
            The wide image with text overlay below the Best of Sale carousel.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <ImageField
                label="Banner image"
                url={form.banner_image_url}
                previewAlt={form.banner_image_alt}
                hint="Up to 4 MB. A wide landscape image works best (16:5)."
                file={files.banner_image}
                inputKey={fileInputKey}
                onUrlChange={(value) => updateForm('banner_image_url', value)}
                onFileChange={(file) => updateFile('banner_image', file)}
              />
            </div>
            <label className={`${fieldLabelClass} sm:col-span-2`}>
              Image alt text
              <Input
                maxLength={200}
                value={form.banner_image_alt}
                onChange={(event) => updateForm('banner_image_alt', event.target.value)}
              />
            </label>
            <label className={`${fieldLabelClass} sm:col-span-2`}>
              Eyebrow text
              <Input
                maxLength={80}
                value={form.banner_eyebrow}
                onChange={(event) => updateForm('banner_eyebrow', event.target.value)}
              />
            </label>
            <label className={`${fieldLabelClass} sm:col-span-2`}>
              Heading
              <Textarea
                rows={2}
                maxLength={160}
                value={form.banner_title}
                onChange={(event) => updateForm('banner_title', event.target.value)}
              />
            </label>
            <label className={`${fieldLabelClass} sm:col-span-2`}>
              Description
              <Textarea
                rows={2}
                maxLength={600}
                value={form.banner_description}
                onChange={(event) => updateForm('banner_description', event.target.value)}
              />
            </label>
          </div>
        </Card>

        <Card as="section" className="p-4 sm:p-5">
          <h2 className="font-medium">Section headings</h2>
          <p className="mt-1 text-sm text-subtle">
            Titles above the product carousel and the category tiles.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className={fieldLabelClass}>
              Best of Sale carousel heading
              <Input
                maxLength={120}
                value={form.featured_heading}
                onChange={(event) => updateForm('featured_heading', event.target.value)}
              />
            </label>
            <label className={fieldLabelClass}>
              Shop by Category heading
              <Input
                maxLength={120}
                value={form.category_heading}
                onChange={(event) => updateForm('category_heading', event.target.value)}
              />
            </label>
          </div>
        </Card>

        <Card as="section" className="p-4 sm:p-5">
          <h2 className="font-medium">Video call-to-action</h2>
          <p className="mt-1 text-sm text-subtle">
            The video block with centred text below the category tiles.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className={`${fieldLabelClass} sm:col-span-2`}>
              Heading
              <Textarea
                rows={2}
                maxLength={160}
                value={form.video_heading}
                onChange={(event) => updateForm('video_heading', event.target.value)}
              />
              <span className="mt-1 block text-xs text-faint">Line breaks are preserved.</span>
            </label>
            <label className={`${fieldLabelClass} sm:col-span-2`}>
              Description
              <Textarea
                rows={2}
                maxLength={600}
                value={form.video_description}
                onChange={(event) => updateForm('video_description', event.target.value)}
              />
            </label>
            <label className={`${fieldLabelClass} sm:col-span-2`}>
              Video URL
              <Input
                maxLength={2000}
                value={form.video_url}
                onChange={(event) => updateForm('video_url', event.target.value)}
                placeholder="https://…/video.mp4"
              />
            </label>
            <div className="sm:col-span-2">
              <ImageField
                label="Video cover image"
                url={form.video_poster_url}
                previewAlt="Video section cover"
                file={files.video_poster}
                inputKey={fileInputKey}
                onUrlChange={(value) => updateForm('video_poster_url', value)}
                onFileChange={(file) => updateFile('video_poster', file)}
              />
            </div>
            <label className={fieldLabelClass}>
              Button label
              <Input
                maxLength={60}
                value={form.video_cta_label}
                onChange={(event) => updateForm('video_cta_label', event.target.value)}
              />
            </label>
            <label className={fieldLabelClass}>
              Button link
              <Input
                maxLength={500}
                value={form.video_cta_href}
                onChange={(event) => updateForm('video_cta_href', event.target.value)}
                placeholder="/#products"
              />
            </label>
            <p className="text-xs text-faint sm:col-span-2">
              Leave the button label empty to hide the button.
            </p>
          </div>
        </Card>

        <div className="flex flex-wrap items-center gap-3 rounded-card border border-line bg-surface p-4">
          <Button type="submit" variant="primary" size="lg" disabled={saving || loading}>
            {saving ? 'Saving…' : 'Save changes'}
          </Button>
          <Button
            variant="secondary"
            size="lg"
            onClick={() => void loadContent()}
            disabled={saving || loading}
          >
            {loading ? 'Loading…' : 'Discard changes'}
          </Button>
          <p className="text-xs text-faint">
            Changes appear on the storefront as soon as you save.
          </p>
        </div>
      </form>
    </AdminLayout>
  );
}
