// Shared storefront contact details. The phone and WhatsApp defaults use the
// same live line so the footer, contact page and floating WhatsApp button stay
// in sync. Override them with NEXT_PUBLIC_* values if they change.
export const STORE_LOCATION = 'Osun State, Nigeria';
export const STORE_DELIVERY = 'Nationwide delivery';

const DEFAULT_PHONE_DISPLAY = '+234 902 137 6882';
const DEFAULT_PHONE_DIGITS = '2349021376882';

export const STORE_PHONE_DISPLAY =
  process.env.NEXT_PUBLIC_CONTACT_PHONE?.trim() || DEFAULT_PHONE_DISPLAY;
const phoneDigits = STORE_PHONE_DISPLAY.replace(/\D/g, '') || DEFAULT_PHONE_DIGITS;
export const STORE_PHONE_HREF = `tel:+${phoneDigits}`;

export const STORE_WHATSAPP_NUMBER =
  process.env.NEXT_PUBLIC_WHATSAPP_NUMBER?.replace(/\D/g, '') || phoneDigits;

export const STORE_EMAIL = process.env.NEXT_PUBLIC_CONTACT_EMAIL?.trim() || '';

export function whatsappUrl(message?: string): string {
  const base = `https://wa.me/${STORE_WHATSAPP_NUMBER}`;
  return message ? `${base}?text=${encodeURIComponent(message)}` : base;
}

export const STORE_ORDER_URL = whatsappUrl('Hi! I would like to place an order.');
