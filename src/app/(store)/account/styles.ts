/**
 * The few class strings the account pages and their forms share that
 * app/brand.css does not already name. (Buttons are `.btn`, crop marks are
 * `.crop`, headings style themselves.)
 *
 * Constants only and no imports, so a server page and a client form can both
 * read them without either dragging the other's code into its bundle.
 */

/** A link inside a sentence. */
export const link =
  "text-ink underline decoration-accent decoration-2 underline-offset-4 transition-colors hover:text-accent";

/** A link standing on its own, which makes it a touch target. */
export const standaloneLink = `inline-flex min-h-11 items-center ${link}`;

/** A loading placeholder that holds a panel's space until its data arrives. */
export const skeleton =
  "animate-pulse border border-border-subtle bg-surface motion-reduce:animate-none";
