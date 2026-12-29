import { WhatsappIcon } from "./contact-icons";

/**
 * The floating "message us" button.
 *
 * A plain anchor, so it works with no JavaScript and costs no hydration --
 * wa.me handles the rest, opening the app on a phone and web.whatsapp.com on
 * a desktop with no branching here.
 *
 * Renders nothing at all when no number is configured, rather than a button
 * that opens an empty chat.
 *
 * Drawn like every other key on the press sheet (`.wa-btn` in brand.css):
 * paper, square, on two ink plates. The glyph is what says WhatsApp.
 */
export function WhatsappButton({
  number,
  message,
  storeName,
}: {
  number: string;
  message: string;
  storeName: string;
}) {
  if (number === "") return null;

  // encodeURIComponent, not a template literal: a message with an ampersand
  // or a "#" would otherwise be cut short or silently dropped by wa.me.
  const href = message.trim()
    ? `https://wa.me/${number}?text=${encodeURIComponent(message.trim())}`
    : `https://wa.me/${number}`;

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Message ${storeName} on WhatsApp`}
      title={`Message ${storeName} on WhatsApp`}
      className="wa-btn"
    >
      <WhatsappIcon />
      <span className="sr-only">WhatsApp</span>
    </a>
  );
}
