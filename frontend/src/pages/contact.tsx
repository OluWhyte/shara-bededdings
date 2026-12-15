import Head from 'next/head';
import Card from '@/components/ui/Card';
import LinkButton from '@/components/ui/LinkButton';
import PageHeader from '@/components/ui/PageHeader';

// Placeholders until the store's real contact details are supplied. Override
// them with NEXT_PUBLIC_CONTACT_EMAIL / NEXT_PUBLIC_CONTACT_PHONE /
// NEXT_PUBLIC_WHATSAPP_NUMBER in frontend/.env.local (see env.example).
const CONTACT_EMAIL = process.env.NEXT_PUBLIC_CONTACT_EMAIL || 'hello@sharabeddings.com';
const CONTACT_PHONE = process.env.NEXT_PUBLIC_CONTACT_PHONE || '+234 800 000 0000';
const WHATSAPP_NUMBER = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER || '2348000000000';

const phoneHref = `tel:${CONTACT_PHONE.replace(/[^\d+]/g, '')}`;
const whatsappHref = `https://wa.me/${WHATSAPP_NUMBER.replace(/\D/g, '')}`;

export default function ContactPage() {
  return (
    <div className="mx-auto max-w-4xl">
      <Head>
        <title>Contact us | Shara Beddings</title>
      </Head>
      <PageHeader
        title="Contact us"
        description="Questions about an order, sizing or delivery? Reach out and we will help."
      />

      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Card className="min-w-0 p-5">
          <p className="text-xs font-medium uppercase tracking-wide text-faint">Email</p>
          <a
            href={`mailto:${CONTACT_EMAIL}`}
            className="mt-2 block break-words font-medium text-ink underline underline-offset-2 hover:text-sand-700"
          >
            {CONTACT_EMAIL}
          </a>
          <p className="mt-2 text-sm text-subtle">
            For orders, sizing, returns and general questions.
          </p>
        </Card>

        <Card className="min-w-0 p-5">
          <p className="text-xs font-medium uppercase tracking-wide text-faint">Phone</p>
          <a
            href={phoneHref}
            className="mt-2 block break-words font-medium text-ink underline underline-offset-2 hover:text-sand-700"
          >
            {CONTACT_PHONE}
          </a>
          <p className="mt-2 text-sm text-subtle">Call us and we will help you place or track an order.</p>
        </Card>

        <Card className="min-w-0 p-5">
          <p className="text-xs font-medium uppercase tracking-wide text-faint">WhatsApp</p>
          <a
            href={whatsappHref}
            target="_blank"
            rel="noreferrer"
            className="mt-2 block break-words font-medium text-ink underline underline-offset-2 hover:text-sand-700"
          >
            {WHATSAPP_NUMBER}
          </a>
          <p className="mt-2 text-sm text-subtle">Send a quick message on WhatsApp.</p>
        </Card>
      </div>

      <Card className="mt-4 p-5 sm:p-6">
        <h2 className="font-semibold">Helpful links</h2>
        <p className="mt-1 text-sm text-subtle">
          You can follow an order or check sizing and care guidance while you wait for a reply.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <LinkButton href="/orders" variant="primary">
            Track your orders
          </LinkButton>
          <LinkButton href="/size-guide" variant="outline">
            Size guide
          </LinkButton>
          <LinkButton href="/care" variant="outline">
            Care guide
          </LinkButton>
        </div>
      </Card>
    </div>
  );
}