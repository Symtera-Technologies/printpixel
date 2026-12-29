import Image from "next/image";

/** The mark: three ink pixels and the outline of a fourth, K. */
export function LogoMark() {
  return (
    <svg className="logo-mark" viewBox="0 0 20 20" aria-hidden="true">
      <rect width="9" height="9" fill="#00aeef" />
      <rect x="11" width="9" height="9" fill="#ec008c" />
      <rect y="11" width="9" height="9" fill="#ffed00" />
      <rect
        x="11.9"
        y="11.9"
        width="7.2"
        height="7.2"
        fill="none"
        stroke="#f4f4f0"
        strokeWidth="1.8"
      />
    </svg>
  );
}

/**
 * What goes inside a `.logo`: the shop's uploaded logo when it has one, and
 * otherwise the mark beside the shop's name. An uploaded logo carries the name
 * as its alt text, so the link still says where it goes to a screen reader.
 */
export function Lockup({
  name,
  logoPath,
  logoWidth,
  priority,
}: {
  name: string;
  logoPath: string;
  logoWidth: number;
  priority?: boolean;
}) {
  if (!logoPath) {
    return (
      <>
        <LogoMark />
        {name}
      </>
    );
  }

  return (
    <Image
      src={logoPath}
      alt={name}
      width={200}
      height={80}
      priority={priority}
      // Width is the setting and height follows the artwork, which is the
      // way round a wordmark wants; brand.css caps the height to the header.
      style={{ width: `${logoWidth}px` }}
      unoptimized
    />
  );
}
