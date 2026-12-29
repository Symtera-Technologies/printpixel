import { z } from "zod";
import { parseMinor } from "./money";
import { getMockup } from "./mockups";

/**
 * Schemas validate plain objects, not FormData. Actions read FormData and build
 * the object (so checkbox "on" and absent fields are normalised in one obvious
 * place), then hand it here.
 */

/** Accepts "1,299.50" and yields integer minor units. */
export const moneyField = z
  .string()
  .trim()
  .refine((value) => parseMinor(value) !== null, {
    message: "Enter an amount like 19.99",
  })
  .transform((value) => parseMinor(value)!);

/** Same, but an empty field means "not set". */
export const optionalMoneyField = z
  .string()
  .trim()
  .refine((value) => value === "" || parseMinor(value) !== null, {
    message: "Enter an amount like 19.99, or leave it blank",
  })
  .transform((value) => (value === "" ? null : parseMinor(value)!));

const countField = z.coerce
  .number()
  .int("Whole numbers only")
  .min(0, "Cannot be negative")
  .max(1_000_000);

/**
 * The most units a product's own minimum or maximum may name, and the highest
 * store-wide "units per line" OrderLimitsSchema accepts: a product rule above
 * that could never be met, because the store-wide ceiling applies to every
 * line as well.
 *
 * Ten times the shipped default in lib/limits.ts (which is "server-only" and
 * cannot be imported here: client forms read this file). The settings form has
 * to accept at least the default, or the seeded value could not be saved back.
 */
export const PRODUCT_QTY_MAX = 100_000;

/** How many quantity breaks one product may have. */
export const PRICE_BREAK_LIMIT = 5;

/**
 * A product's quantity breaks, as the Bulk pricing card posts them.
 *
 * Beyond each number being sane, the table has to make sense as a whole: read
 * in quantity order, every break must take more off than the one before.
 * Otherwise ordering more would cost more per unit, and somebody one short of
 * a threshold would be better off than somebody on it.
 */
export const PriceBreaksSchema = z
  .array(
    z.object({
      minQty: z.coerce
        .number("Enter a quantity")
        .int("Whole numbers only")
        .min(2, "At least 2")
        .max(PRODUCT_QTY_MAX, `At most ${PRODUCT_QTY_MAX.toLocaleString("en")}`),
      percentOff: z.coerce
        .number("Enter a percentage")
        .int("Whole numbers only")
        .min(1, "At least 1")
        .max(90, "At most 90"),
    }),
  )
  .max(PRICE_BREAK_LIMIT)
  .superRefine((rows, context) => {
    const inOrder = rows
      .map((row, index) => ({ ...row, index }))
      .sort((a, b) => a.minQty - b.minQty);
    inOrder.forEach((row, at) => {
      const before = inOrder[at - 1];
      if (!before) return;
      if (row.minQty === before.minQty) {
        context.addIssue({
          code: "custom",
          path: [row.index, "minQty"],
          message: "This quantity is listed twice",
        });
      } else if (row.percentOff <= before.percentOff) {
        context.addIssue({
          code: "custom",
          path: [row.index, "percentOff"],
          message: `More than the ${before.percentOff}% given at ${before.minQty}`,
        });
      }
    });
  });

/** The highest store-wide "units per order", on the same reasoning. */
export const ORDER_UNITS_MAX = 500_000;

export const PRODUCT_STATUSES = ["DRAFT", "PUBLISHED", "ARCHIVED"] as const;

/**
 * Order lifecycle, in the order it happens. CANCELLED is an exit from any of
 * the first four, not a step. lib/orders-admin.ts owns which moves are legal;
 * this list is for filters and labels.
 */
export const ORDER_STATUSES = [
  "PENDING",
  "CONFIRMED",
  "PACKED",
  "SHIPPED",
  "DELIVERED",
  "CANCELLED",
] as const;

export const PAYMENT_STATUSES = ["UNPAID", "PAID", "REFUNDED"] as const;

/** A note an admin adds to an order's history. */
export const OrderNoteSchema = z.object({
  message: z.string().trim().min(2, "Write the note first").max(1_000),
});

export const ProductDetailsSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(200),
  slug: z.string().trim().max(200),
  /** HTML, sanitised on save by lib/rich-text. Long enough for a table. */
  shortDesc: z.string().trim().max(20_000),
  description: z.string().trim().max(20_000),
  status: z.enum(PRODUCT_STATUSES),
  isFeatured: z.boolean(),
  /** Position 0: the one the breadcrumb and the Product JSON-LD name. */
  categoryId: z.string().trim().nullable(),
  /** Everything else it is listed in. Deduped against the main one on save. */
  extraCategoryIds: z.array(z.string().trim()).default([]),
  brandId: z.string().trim().nullable(),
  seoTitle: z.string().trim().max(200),
  seoDesc: z.string().trim().max(500),
  /**
   * Title colour as #rgb or #rrggbb, or empty for the theme's accent. Checked
   * here rather than trusted into a style attribute: this value is
   * interpolated into CSS, so anything but a hex literal is a way in.
   */
  headlineColor: z
    .string()
    .trim()
    .regex(/^(#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6})?$/, "Use a colour like #c2410c, or leave it empty")
    .transform((value) => value.toLowerCase()),
  /** Off for something made to order: it never sells out. */
  trackInventory: z.boolean(),
  /** Units of this product in one order. 0 means "no product rule". */
  maxPerOrder: countField.max(
    PRODUCT_QTY_MAX,
    `${PRODUCT_QTY_MAX} per order is the maximum`,
  ),
});

export type ProductDetailsInput = z.infer<typeof ProductDetailsSchema>;

// ------------------------------------------------------------ customisation

/** Print areas are rectangles on the mockup's square canvas (lib/mockups.ts). */
export const PRINT_CANVAS = 1000;

/**
 * A shopper picks one area per side from a short list of placements. Past a
 * dozen it has stopped being a list anybody chooses from.
 */
export const PRINT_AREA_LIMIT = 12;

/** Anything smaller and the artwork fitted inside it is a speck on the mockup. */
export const PRINT_AREA_MIN_SIZE = 20;

/** 1 means "no minimum". A print run has a floor: 50 mugs, 100 flyers. */
const minOrderQtyField = z.coerce
  .number("Enter a whole number")
  .int("Whole numbers only")
  .min(1, "At least 1, which means no minimum")
  .max(PRODUCT_QTY_MAX, `${PRODUCT_QTY_MAX} is the maximum`);

/** Empty for "takes no artwork", otherwise a key of MOCKUPS. Comes out as null or the key. */
const mockupField = z
  .string()
  .trim()
  .refine((value) => value === "" || getMockup(value) !== null, {
    message: "Pick one of the listed mockups",
  })
  .transform((value) => value || null);

const canvasPosition = z.coerce
  .number("Enter a whole number")
  .int("Whole numbers only")
  .min(0, "Cannot be negative")
  .max(PRINT_CANVAS, `The canvas is ${PRINT_CANVAS} across`);

const canvasSize = z.coerce
  .number("Enter a whole number")
  .int("Whole numbers only")
  .min(PRINT_AREA_MIN_SIZE, `At least ${PRINT_AREA_MIN_SIZE}`)
  .max(PRINT_CANVAS, `The canvas is ${PRINT_CANVAS} across`);

/** One place artwork can go, as a row of the Customisation table sends it. */
export const PrintAreaSchema = z
  .object({
    /** The PrintArea row being edited; empty for a row that is new. */
    id: z.string().trim().max(40),
    side: z.string().trim().min(1, "Pick a side").max(32),
    // One line: the name is read off a job sheet on the print floor and
    // lands in a CSV cell, and neither has a use for a line break.
    name: z
      .string()
      .trim()
      .min(1, "Name the area, like Left chest")
      .max(64, "64 characters at most")
      .refine((value) => !/[\u0000-\u001f\u007f]/.test(value), {
        message: "Please write the name on one line",
      }),
    x: canvasPosition,
    y: canvasPosition,
    w: canvasSize,
    h: canvasSize,
  })
  .refine((area) => area.x + area.w <= PRINT_CANVAS, {
    message: `Left plus width cannot pass ${PRINT_CANVAS}`,
    path: ["w"],
  })
  .refine((area) => area.y + area.h <= PRINT_CANVAS, {
    message: `Top plus height cannot pass ${PRINT_CANVAS}`,
    path: ["h"],
  });

export type PrintAreaInput = z.infer<typeof PrintAreaSchema>;

/**
 * A product's minimum, mockup and print areas, saved together because they
 * only mean anything together: an area's side has to be a side of the mockup.
 *
 * Errors on a row come out keyed `areas.<index>.<field>`.
 */
export const CustomisationSchema = z
  .object({
    minOrderQty: minOrderQtyField,
    mockup: mockupField,
    areas: z
      .array(PrintAreaSchema)
      .max(
        PRINT_AREA_LIMIT,
        `${PRINT_AREA_LIMIT} print areas is the most one product can have`,
      ),
  })
  .superRefine((input, context) => {
    const sides = getMockup(input.mockup)?.sides.map((side) => side.key) ?? [];
    const taken = new Set<string>();

    input.areas.forEach((area, index) => {
      if (!sides.includes(area.side)) {
        context.addIssue({
          code: "custom",
          message:
            sides.length === 0
              ? "Pick a mockup before adding print areas"
              : "That side is not part of this mockup",
          path: ["areas", index, "side"],
        });
      }

      // The shopper chooses a placement by its name, so two of the same name
      // on one side are a choice nobody can make.
      const key = `${area.side}\u0000${area.name.toLowerCase()}`;
      if (taken.has(key)) {
        context.addIssue({
          code: "custom",
          message: "Another area on this side already has that name",
          path: ["areas", index, "name"],
        });
      }
      taken.add(key);
    });
  });

export type CustomisationInput = z.infer<typeof CustomisationSchema>;

/**
 * Whether a minimum is above the product's own ceiling, which would leave
 * nothing a shopper could order. A maximum of 0 is "no product rule", so only
 * a real ceiling can be undercut. Both product forms ask, because either one
 * can be the save that creates the contradiction.
 */
export function minExceedsMax(minOrderQty: number, maxPerOrder: number): boolean {
  return maxPerOrder > 0 && minOrderQty > maxPerOrder;
}

/** The rows a product starts with when a mockup is picked: its default areas, side by side. */
export function defaultPrintAreas(mockup: string | null): PrintAreaInput[] {
  return (getMockup(mockup)?.sides ?? []).flatMap((side) =>
    side.areas.map((area) => ({ id: "", side: side.key, ...area })),
  );
}

/** Creating a product only needs enough to make a draft worth editing. */
export const ProductCreateSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(200),
  categoryId: z.string().trim().nullable(),
  price: moneyField,
  stock: countField,
  minOrderQty: minOrderQtyField,
  mockup: mockupField,
});

export const CategorySchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  slug: z.string().trim().max(200),
  description: z.string().trim().max(2_000),
  isActive: z.boolean(),
  position: countField,
});

/** The icon shown in the home-page category row. */
export const CategoryIconSchema = z.object({
  imageAlt: z.string().trim().max(200),
});

export type CategoryInput = z.infer<typeof CategorySchema>;

/**
 * A brand.
 *
 * `website` is the one field worth being strict about, because it is rendered
 * as a link: anything but http(s) is refused rather than silently dropped, so
 * a pasted `javascript:` URL cannot reach an href.
 */
export const BrandSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  slug: z.string().trim().max(200),
  description: z.string().trim().max(2_000),
  website: z
    .string()
    .trim()
    .max(300)
    .refine((value) => value === "" || /^https?:\/\/\S+$/i.test(value), {
      message: "Enter a full address starting http:// or https://",
    }),
  isActive: z.boolean(),
  position: countField,
});

export type BrandInput = z.infer<typeof BrandSchema>;

export const VariantRowSchema = z.object({
  id: z.string().trim().min(1),
  sku: z.string().trim().min(1, "SKU is required").max(64),
  price: moneyField,
  compareAt: optionalMoneyField,
  /** Blank means "not recorded", which margin reports skip. */
  cost: optionalMoneyField,
  stock: countField,
  lowStockAt: countField,
  isActive: z.boolean(),
});

export type VariantRowInput = z.infer<typeof VariantRowSchema>;

/** One option axis. Values arrive as a comma-separated string from the form. */
export const OptionSchema = z
  .object({
    name: z.string().trim().min(1, "Option name is required").max(50),
    values: z.string().trim().min(1, "Add at least one value"),
  })
  .transform((input) => ({
    name: input.name,
    values: Array.from(
      new Set(
        input.values
          .split(",")
          .map((value) => value.trim())
          .filter((value) => value.length > 0 && value.length <= 50),
      ),
    ),
  }))
  .refine((input) => input.values.length > 0, {
    message: "Add at least one value",
    path: ["values"],
  })
  .refine((input) => input.values.length <= 24, {
    message: "24 values per option is the maximum",
    path: ["values"],
  });

export const ImageAltSchema = z.object({
  imageId: z.string().trim().min(1),
  alt: z.string().trim().max(200),
});

export const ADMIN_ROLES = ["OWNER", "STAFF"] as const;

/**
 * A password an owner types for somebody else. Long rather than clever: a
 * length floor is the one rule that reliably helps, and a composition rule
 * mostly produces "Password1!".
 */
const adminPassword = z
  .string()
  .min(10, "At least 10 characters")
  .max(200, "That is too long");

export const AdminCreateSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  email: z.email("Not an email address").max(200),
  role: z.enum(ADMIN_ROLES),
  password: adminPassword,
});

export const AdminDetailsSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  email: z.email("Not an email address").max(200),
});

export const AdminPasswordSchema = z.object({ password: adminPassword });

/** A CMS page: /p/[slug]. The body is plain text or HTML, sanitised when shown (as long as RichTextField allows). */
export const PageSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(200),
  slug: z.string().trim().max(200),
  body: z.string().trim().min(1, "The page needs some text").max(20_000),
  seoTitle: z.string().trim().max(200),
  seoDesc: z.string().trim().max(500),
  isPublished: z.boolean(),
});

export type PageInput = z.infer<typeof PageSchema>;

/**
 * Store settings, as the /admin/settings form sends them. The money fields
 * arrive as typed amounts and come out as minor units, so the stored value is
 * the same shape the seed writes.
 */
export const StoreSettingsSchema = z.object({
  // One line, for the same reason as mail.fromName: this value reaches a mail
  // Subject and the From display name, and .trim() does not touch an embedded
  // CR or LF.
  name: z
    .string()
    .trim()
    .min(1, "The store needs a name")
    .max(120)
    .refine((value) => !/[\u0000-\u001f\u007f]/.test(value), {
      message: "Please write the store name on one line",
    }),
  tagline: z.string().trim().max(200),
  // Intl.NumberFormat throws on anything that is not a 3-letter code, and it
  // runs inside the layout -- a bad code here would take every page down.
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, "A 3-letter code like USD or PKR"),
  locale: z
    .string()
    .trim()
    .max(20)
    .regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, "A tag like en or en-GB"),
  country: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, "A 2-letter code like US or PK"),
  // Blank is allowed: a shop that takes orders by phone has no support inbox.
  supportEmail: z.union([
    z.literal(""),
    z.email("Not an email address").max(200),
  ]),
  phone: z.string().trim().max(40),
  address: z.string().trim().max(300),
  /**
   * Digits only, as wa.me requires: it takes the full international number
   * with no "+", no spaces and no dashes, and silently fails on anything
   * else. Typing it the way it is printed on a card is the obvious mistake,
   * so the punctuation is stripped here rather than rejected.
   */
  whatsappNumber: z
    .string()
    .trim()
    .transform((value) => value.replace(/[\s()+-]/g, ""))
    .refine((value) => value === "" || /^[0-9]{6,20}$/.test(value), {
      message:
        "Use the full international number, digits only -- 923001234567, not 0300 1234567",
    }),
  whatsappMessage: z.string().trim().max(300),
  shippingFlatMinor: moneyField,
  shippingFreeThresholdMinor: moneyField,
  codNote: z.string().trim().max(500),
  copyrightNote: z.string().trim().max(200),
  // Bounded at both ends on purpose: below about 60px a wordmark is
  // illegible, and past 400 it crowds the nav off a laptop. The brand bucket
  // stores at 512px, so the ceiling also stays inside what was uploaded and
  // cannot be made to upscale into a blur.
  logoWidth: z.coerce
    .number()
    .int("Whole numbers only")
    .min(60, "60px is the smallest a logo can be")
    .max(400, "400px is the maximum"),
  pageSize: z.coerce
    .number()
    .int("Whole numbers only")
    .min(1, "At least one product per page")
    .max(60, "60 per page is the maximum"),
});

/**
 * The three store-wide order ceilings. Separate from the settings above
 * because they are a safety control rather than presentation: lib/limits.ts
 * reads them uncached, and the form that writes them says so.
 */
export const OrderLimitsSchema = z.object({
  maxUnitsPerLine: z.coerce
    .number()
    .int("Whole numbers only")
    .min(1, "At least one unit per line")
    .max(PRODUCT_QTY_MAX, `${PRODUCT_QTY_MAX} is the maximum`),
  maxUnitsPerOrder: z.coerce
    .number()
    .int("Whole numbers only")
    .min(1, "At least one unit per order")
    .max(ORDER_UNITS_MAX, `${ORDER_UNITS_MAX} is the maximum`),
  /** 0 disables the cash ceiling. */
  maxOrderTotalMinor: moneyField,
});

/** Blank is allowed, because an address is optional on this form. */
const optionalEmail = z.union([
  z.literal(""),
  z.email("Not an email address").max(200),
]);

/**
 * Outgoing mail, as the Email card on /admin/settings sends it.
 *
 * The host and the from address are only required once the shop actually
 * switches to "smtp": somebody filling the form in over two sittings, or
 * turning sending off while they change mail providers, should not be made to
 * invent a hostname to be allowed to save.
 *
 * The password is not here. It is written separately and encrypted (see
 * lib/secrets.ts), and an empty field means "keep the stored one" rather than
 * "clear it", which no schema can express.
 */
export const MailSettingsSchema = z
  .object({
    mode: z.enum(["off", "log", "smtp"]),
    host: z.string().trim().max(200),
    port: z.coerce
      .number()
      .int("Whole numbers only")
      .min(1, "A port between 1 and 65535")
      .max(65_535, "A port between 1 and 65535"),
    secure: z.boolean(),
    user: z.string().trim().max(200),
    // One line: this becomes the display name in a From header. zod's .trim()
    // only strips surrounding whitespace, so an embedded CR or LF would reach
    // the header builder. Nodemailer replaces them with a space in its default
    // branch, which is a dependency's internals rather than our guarantee.
    fromName: z
      .string()
      .trim()
      .max(120)
      .refine((value) => !/[\u0000-\u001f\u007f]/.test(value), {
        message: "Please write the sender name on one line",
      }),
    fromAddress: optionalEmail,
    notifyAddress: optionalEmail,
  })
  .refine((input) => input.mode !== "smtp" || input.host !== "", {
    message: "A mail server is needed before you can send through one",
    path: ["host"],
  })
  .refine((input) => input.mode === "off" || input.fromAddress !== "", {
    message: "Mail needs an address to come from",
    path: ["fromAddress"],
  });

export type MailSettingsInput = z.infer<typeof MailSettingsSchema>;

/**
 * The storefront's theme, as the /admin/appearance form sends it.
 *
 * `<input type="color">` can only ever produce `#rrggbb`, so the regex is
 * belt and braces for a hand-made POST rather than a real validation burden.
 * The three enums repeat the lists in lib/theme-css.ts: that module is imported
 * by client components, and this one has to stay free of anything it drags
 * in. If they ever drift, assigning the parsed value to a ThemeSettings in
 * the action stops typechecking, which is the point.
 */
const hexColor = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^#[0-9a-f]{6}$/, "A colour like #1c1917");

const PaletteSchema = z.object({
  background: hexColor,
  surface: hexColor,
  ink: hexColor,
  accent: hexColor,
  button: hexColor,
  border: hexColor,
});

export const ThemeSchema = z.object({
  light: PaletteSchema,
  dark: PaletteSchema,
  radius: z.enum(["sharp", "soft", "round"]),
  /** The heading face; see HEADING_FONTS in lib/theme-css.ts. */
  headingFont: z.enum([
    "fraunces",
    "playfair",
    "dmserif",
    "serif",
    "grotesk",
    "outfit",
    "sans",
  ]),
  /** Which palette a visitor sees; see THEME_SCHEMES in lib/theme-css.ts. */
  scheme: z.enum(["system", "light", "dark"]),
});

const dayCount = z.coerce
  .number()
  .int("Whole days only")
  .min(0, "Cannot be negative")
  .max(365, "A year is the longest this field takes");

/**
 * What the shop tells search engines and assistants about itself.
 *
 * The two delivery fields and the returns window default to 0, meaning "not
 * stated". That is not the same as zero days, and the difference matters: a
 * blank leaves the matching schema.org property and FAQ entry out entirely
 * rather than publishing a promise the shop never made.
 */
export const SeoSettingsSchema = z
  .object({
    twitterHandle: z.union([
      z.literal(""),
      z
        .string()
        .trim()
        .regex(
          /^@?[A-Za-z0-9_]{1,15}$/,
          "A handle like @myshop, letters, numbers and underscores",
        )
        // Stored with the @ so it can go straight into the card metadata.
        .transform((value) => (value.startsWith("@") ? value : `@${value}`)),
    ]),
    // One profile URL per line. Absolute http(s) only: a relative path says
    // nothing about an off-site profile, which is the entire point of sameAs.
    sameAs: z
      .string()
      .transform((value) =>
        value
          .split(/[\r\n]+/)
          .map((line) => line.trim())
          .filter((line) => line !== ""),
      )
      .refine((urls) => urls.length <= 12, "Twelve profiles is plenty")
      .refine(
        (urls) => urls.every((url) => /^https?:\/\/\S+$/.test(url)),
        "One full URL per line, starting with http:// or https://",
      ),
    googleVerification: z.string().trim().max(200),
    bingVerification: z.string().trim().max(200),
    allowAiCrawlers: z.boolean(),
    returnDays: dayCount,
    deliveryMinDays: dayCount,
    deliveryMaxDays: dayCount,
  })
  .refine(
    (value) =>
      value.deliveryMaxDays === 0 ||
      value.deliveryMinDays <= value.deliveryMaxDays,
    {
      message: "The earliest day cannot be after the latest",
      path: ["deliveryMinDays"],
    },
  )
  .refine(
    (value) => value.deliveryMinDays === 0 || value.deliveryMaxDays > 0,
    {
      message: "Give the latest day too, or leave both blank",
      path: ["deliveryMaxDays"],
    },
  );

/** The write-only SMTP password field, when one was typed. */
export const MailPasswordSchema = z.object({
  password: z.string().min(1, "Type the password first").max(500),
});

/**
 * Clearing out abandoned guest carts. The floor is deliberately not 0: a
 * sweep with no threshold would empty the baskets of everybody shopping right
 * now, which is not housekeeping.
 */
export const CartSweepSchema = z.object({
  days: z.coerce
    .number()
    .int("Whole numbers only")
    .min(1, "At least a day, or you would clear live baskets")
    .max(365, "A year is the longest this screen will wait"),
  includeFilled: z.boolean(),
});

/**
 * The threshold for clearing sign-ups that never ordered.
 *
 * A higher floor than the cart sweep: a cart left empty for a day is nothing,
 * but an account is somebody's intention to come back, and the query cannot
 * tell a quiet shopper from a script. A week is the least this screen will
 * accept.
 */
export const AccountSweepSchema = z.object({
  days: z.coerce
    .number()
    .int("Whole numbers only")
    .min(7, "At least a week -- an account is not an abandoned basket")
    .max(3_650, "Ten years is the longest this screen will wait"),
});

/** Turns a ZodError into { fieldName: message } for rendering next to inputs. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const result: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "form";
    result[key] ??= issue.message;
  }
  return result;
}

/**
 * Internal links only for the CTA targets an admin can type. Letting an
 * arbitrary URL through would make the home page a redirector someone else
 * controls -- an open invitation for a phishing link under the shop's domain.
 *
 * Decided by parsing, not by a character class, because the browser decides it
 * by parsing too. The WHATWG URL parser deletes every ASCII tab and newline
 * before it looks at the string, so "/<TAB>/evil.example" IS the
 * protocol-relative "//evil.example" by the time it is a destination -- which
 * is why the old `/^\/(?![/\\])/` prefix test was not enough: it only ever saw
 * the first two characters. Asking the same parser the browser will use
 * removes the question of which characters are ignorable.
 *
 * The control-character reject is kept on top so a stored value is
 * byte-for-byte what the admin typed, not merely parser-equivalent to it.
 *
 * Exported because write-time validation is not the last word on a value that
 * becomes an href on every render: lib/home.ts re-applies it on read.
 */
const INTERNAL_HREF_BASE = "https://internal.invalid";

export function isInternalHref(value: string): boolean {
  if (value === "") return true;
  if (value.length > 300) return false;
  // ASCII C0 controls and DEL. The URL parser discards tab, LF and CR, and
  // none of the rest belongs in a path an admin typed.
  if (/[\u0000-\u001f\u007f]/.test(value)) return false;
  if (!value.startsWith("/")) return false;
  try {
    return new URL(value, INTERNAL_HREF_BASE).origin === INTERNAL_HREF_BASE;
  } catch {
    return false;
  }
}

const internalHref = z
  .string()
  .trim()
  .max(300)
  .refine((value) => isInternalHref(value), {
    message: "Use a path on this site, like /products or /category/footwear",
  });

export const HeroSlideSchema = z.object({
  headline: z.string().trim().min(1, "Headline is required").max(120),
  subheadline: z.string().trim().max(500),
  ctaLabel: z.string().trim().max(60),
  ctaHref: internalHref,
  imageAlt: z.string().trim().max(200),
  position: countField,
  isActive: z.boolean(),
  // Whether to draw our headline over the artwork. Off for a banner that
  // arrived with its own text already set into it.
  showText: z.boolean(),
});

export type HeroSlideInput = z.infer<typeof HeroSlideSchema>;

export const HomeContentSchema = z.object({
  promoTitle: z.string().trim().min(1, "Title is required").max(160),
  promoBody: z.string().trim().min(1, "Body is required").max(1_200),
  promoCtaLabel: z.string().trim().max(60),
  promoCtaHref: internalHref,
  promoImageAlt: z.string().trim().max(200),
  promoImageSide: z.enum(["left", "right"]),
  featuredTitle: z.string().trim().min(1, "Title is required").max(120),
  offersTitle: z.string().trim().min(1, "Title is required").max(120),
  testimonialsTitle: z.string().trim().min(1, "Title is required").max(120),
});

export type HomeContentInput = z.infer<typeof HomeContentSchema>;

/**
 * The delivery details on a cash-on-delivery order.
 *
 * Deliberately loose where strictness would just lock people out: a postal
 * code format differs per country, a phone number may be written half a dozen
 * ways, and a courier reads the address anyway. What is actually enforced is
 * that the fields a courier needs are present and that an email is an email,
 * because the email is the only way to reach the customer about the order.
 *
 * Nothing about price or items lives here. Those come from the cart cookie and
 * the database, never from the form.
 */
export const CheckoutSchema = z.object({
  // The name is read back to the customer in a plain-text email the shop
  // signs, so it must be one line of ordinary text: a line break here would
  // let a stranger put their own sentences into a message that arrives from
  // us, addressed to anybody they name. A delivery name has no legitimate use
  // for a line break. lib/order-mail.ts neutralises it again on the way out,
  // for rows written before this check existed.
  customerName: z
    .string()
    .trim()
    .min(2, "Enter the recipient's name")
    .max(120)
    .refine((value) => !/[\u0000-\u001f\u007f\u2028\u2029]/.test(value), {
      message: "Please write the name on one line",
    }),
  email: z.email("Enter an email we can reach you at").max(200),
  phone: z
    .string()
    .trim()
    .min(6, "Enter a phone number the courier can call")
    .max(40),
  address1: z.string().trim().min(4, "Enter the street address").max(200),
  address2: z.string().trim().max(200),
  city: z.string().trim().min(2, "Enter the city").max(120),
  state: z.string().trim().min(1, "Enter the state or region").max(120),
  postalCode: z.string().trim().min(3, "Enter the postal code").max(32),
  country: z.string().trim().min(2, "Enter the country").max(120),
  notes: z.string().trim().max(1_000),
});

export type CheckoutInput = z.infer<typeof CheckoutSchema>;

// ------------------------------------------------------------ quote requests

/** More than this is a typing slip, and it still fits the column. */
export const QUOTE_QTY_MAX = 10_000_000;

/** A sentence somebody typed that has to stay on one line: it is read back in
 *  a list in the admin and in the subject of the shop's notification email. */
const quoteLine = (max: number, empty: string) =>
  z
    .string()
    .trim()
    .min(2, empty)
    .max(max, `Keep this under ${max} characters`)
    .refine((value) => !/[\u0000-\u001f\u007f\u2028\u2029]/.test(value), {
      message: "Please write this on one line",
    });

/**
 * What the public quote form on /p/custom-quote sends.
 *
 * Free text where the catalogue has options, because a quote is for the job
 * that does not fit them. A phone number is the one contact detail required:
 * it is how the shop answers, and an email is welcome but not everybody
 * ordering print has one to hand. The artwork is a file and is checked where
 * files are, in lib/artwork.ts.
 */
export const QuoteSchema = z.object({
  product: quoteLine(190, "Say what you need printed"),
  quantity: z.coerce
    .number("Enter a quantity")
    .int("Whole numbers only")
    .min(1, "At least 1")
    .max(QUOTE_QTY_MAX, "For more than that, put the quantity in the details"),
  city: quoteLine(120, "Enter the city it is to be delivered to"),
  // Blank, or a date that has not passed. Compared as text, in UTC: at worst
  // that lets through a date that became yesterday a few hours ago.
  neededBy: z.union([
    z.literal(""),
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date")
      .refine((value) => !Number.isNaN(Date.parse(value)), "Pick a date")
      .refine((value) => value >= new Date().toISOString().slice(0, 10), {
        message: "That date has already passed",
      }),
  ]),
  details: z.string().trim().max(2_000, "Keep this under 2,000 characters"),
  name: quoteLine(120, "Enter your name"),
  phone: z.string().trim().min(6, "Enter a phone number we can call").max(40),
  email: z.union([
    z.literal(""),
    z.email("Not an email address. Correct it, or leave it empty").max(190),
  ]),
});

export type QuoteInput = z.infer<typeof QuoteSchema>;

// ------------------------------------------------------------ member accounts

/**
 * A password a customer chooses for themselves.
 *
 * Eight characters rather than the admin's ten. The threat is different: an
 * admin password opens the whole shop, a member password opens one person's
 * own order history. Making it longer than people will tolerate pushes them
 * towards reuse, which is the actual risk here.
 */
const memberPassword = z
  .string()
  .min(8, "At least 8 characters")
  .max(200, "That is too long");

export const MemberRegisterSchema = z.object({
  name: z.string().trim().min(2, "Enter your name").max(120),
  email: z.email("Enter a valid email address").max(200),
  password: memberPassword,
});

export const MemberLoginSchema = z.object({
  email: z.email("Enter a valid email address").max(200),
  password: z.string().min(1, "Enter your password").max(200),
});

/**
 * The member's own details.
 *
 * Every address field is optional: an account is useful before anybody has
 * bought anything, and a half-filled address is still worth saving. The
 * checkout re-validates with CheckoutSchema anyway, which is where the fields
 * a courier genuinely needs are enforced.
 */
export const MemberProfileSchema = z.object({
  name: z.string().trim().min(2, "Enter your name").max(120),
  phone: z.string().trim().max(40),
  address1: z.string().trim().max(200),
  address2: z.string().trim().max(200),
  city: z.string().trim().max(120),
  state: z.string().trim().max(120),
  postalCode: z.string().trim().max(32),
  country: z.string().trim().max(120),
});

export type MemberProfileInput = z.infer<typeof MemberProfileSchema>;

/**
 * Changing your own password, which needs the current one.
 *
 * Not because the session is in doubt, but because a borrowed laptop should
 * not be enough to lock the owner out of their own account.
 */
export const MemberPasswordSchema = z
  .object({
    current: z.string().min(1, "Enter your current password").max(200),
    password: memberPassword,
    confirm: z.string().max(200),
  })
  .refine((input) => input.password === input.confirm, {
    message: "The two passwords do not match",
    path: ["confirm"],
  });

/** Attaching an older guest order to an account. */
export const ClaimOrderSchema = z.object({
  number: z.string().trim().min(1, "Enter the order number").max(32),
  contact: z.string().trim().min(3, "Enter the email or phone on the order").max(200),
});

/**
 * What the courier gave the shop.
 *
 * All three are optional and saved together, so clearing the fields is how an
 * admin un-says a tracking number typed into the wrong order. The URL is held
 * to http(s) for the same reason as a brand's website: it is rendered as a
 * link, and the customer is the one who would click it.
 */
export const OrderTrackingSchema = z.object({
  trackingCarrier: z.string().trim().max(80),
  trackingNumber: z.string().trim().max(120),
  trackingUrl: z
    .string()
    .trim()
    .max(500)
    .refine((value) => value === "" || /^https?:\/\/\S+$/i.test(value), {
      message: "Enter a full address starting http:// or https://",
    }),
});

export type OrderTrackingInput = z.infer<typeof OrderTrackingSchema>;

// ------------------------------------------------------------------ imports

export const IMPORT_KINDS = ["products", "orders"] as const;
export const IMPORT_PRODUCT_STATUSES = ["DRAFT", "PUBLISHED"] as const;

export const ImportKindSchema = z.enum(IMPORT_KINDS);

/**
 * What an import run is allowed to do.
 *
 * The defaults are the cautious ones and live in lib/import/batches.ts:
 * existing products are left alone, images are fetched, and products arrive as
 * drafts so a bad import is invisible to shoppers until somebody has looked.
 */
/**
 * The shop to connect to, and the key pair that opens it.
 *
 * Length caps rather than a shape: a Woo key is `ck_` plus 40 hex characters
 * today, and a store that pastes a key from a plugin which mints them
 * differently should get "that shop refused the key" from the shop itself,
 * not "that is not a key" from a regex here.
 */
export const WooConnectionSchema = z.object({
  storeUrl: z.string().trim().min(4, "Enter the address of your WordPress shop.").max(300),
  consumerKey: z.string().trim().min(8, "Enter the consumer key.").max(200),
  consumerSecret: z.string().trim().min(8, "Enter the consumer secret.").max(200),
});

export const ImportOptionsSchema = z.object({
  updateExisting: z.boolean(),
  importImages: z.boolean(),
  defaultStatus: z.enum(IMPORT_PRODUCT_STATUSES),
});

/**
 * Our order field key -> their CSV column header.
 *
 * Both halves are checked against reality by the action: the key against
 * ORDER_FIELDS, and the header against the columns the uploaded file actually
 * has. A mapping naming a column that is not in the file would silently read
 * as blank, which for a money column is the failure this importer exists to
 * prevent.
 */
export const ImportMappingSchema = z.record(z.string(), z.string());
