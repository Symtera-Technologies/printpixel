import "dotenv/config";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import bcrypt from "bcryptjs";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../src/generated/prisma/client";
import { syncProductRollup } from "../src/lib/rollup";
import { MOCKUPS, type MockupDef, type MockupKey } from "../src/lib/mockups";

/**
 * The Print Pixel catalogue: five categories, the 29 products of the site
 * plan (docs/Print_Services_Website_Plan.md, section 2), the standing pages
 * and the handful of settings a print shop needs to differ from the defaults.
 *
 * Everything is made to order, takes artwork, and has no photo: the storefront
 * draws each product from its mockup. Prices are demo figures. Nothing here
 * states a contact detail, a delivery promise or an opinion a customer never
 * gave, because none of those are known yet; the pages say what to do instead.
 */

// The seed uses its own client rather than src/lib/prisma.ts, which is marked
// "server-only" and would throw outside a React Server Component.
const adapter = new PrismaMariaDb({
  host: process.env.DATABASE_HOST,
  port: Number(process.env.DATABASE_PORT ?? 3306),
  user: process.env.DATABASE_USER,
  password: process.env.DATABASE_PASSWORD,
  database: process.env.DATABASE_NAME,
  connectionLimit: 5,
  allowPublicKeyRetrieval: true,
});

const prisma = new PrismaClient({ adapter });

const UPLOAD_DIR = path.join(process.cwd(), "storage", "uploads");

// ----------------------------------------------------------------- seed data

const CATEGORIES = [
  {
    name: "Packaging & Food Printing",
    slug: "packaging-food",
    description:
      "Boxes and bags printed with your brand, for restaurants, bakeries and sweet shops.",
  },
  {
    name: "Marketing & Business Printing",
    slug: "marketing-business",
    description:
      "Business cards, flyers, brochures and the other printed pieces a business hands out.",
  },
  {
    name: "Labels, Stickers & Signs",
    slug: "labels-stickers-signs",
    description:
      "Stickers, tabletop signs, display frames, Vinyl Banners and Panaflex Standees.",
  },
  {
    name: "Apparel & Wearables",
    slug: "apparel",
    description: "T-shirts, polo shirts, hoodies and caps printed with your artwork.",
  },
  {
    name: "Promotional Products & Gifts",
    slug: "promotional-gifts",
    description:
      "Mugs, bottles, pens, bags and other everyday items carrying your logo or design.",
  },
] as const;

type SeedProduct = {
  name: string;
  slug: string;
  category: (typeof CATEGORIES)[number]["slug"];
  mockup: MockupKey;
  /** Side keys of the mockup that take a print. Left out, every side does. */
  sides?: string[];
  minOrderQty: number;
  featured?: boolean;
  shortDesc: string;
  /** What can be customised. Blank lines become paragraphs on the page. */
  description: string;
  /** Unit price in rupees for the first value of every option. */
  price: number;
  options: { name: string; values: string[] }[];
  /** Rupees added to the unit price by an option value ("XXL": 100). */
  extras?: Record<string, number>;
};

const SIDES = { name: "Sides", values: ["Single sided", "Double sided"] };
const LAMINATION = {
  name: "Finish",
  values: ["Matte lamination", "Gloss lamination"],
};
const APPAREL_SIZES = { name: "Size", values: ["S", "M", "L", "XL", "XXL"] };

const UPLOAD_NOTE =
  "Upload your artwork on this page to see it on the product before you order.";

const PRODUCTS: SeedProduct[] = [
  // --- Packaging & Food Printing
  {
    name: "Pizza boxes",
    slug: "pizza-boxes",
    category: "packaging-food",
    mockup: "box",
    minOrderQty: 100,
    shortDesc: "Corrugated pizza boxes with your logo or design on the lid.",
    description: `Choose the box size to match your pizza and the board it is made from: brown kraft or white.\n\nYour artwork is printed on the lid, either in the centre or across the whole lid. ${UPLOAD_NOTE}`,
    price: 45,
    options: [
      { name: "Size", values: ["8 inch", "10 inch", "12 inch", "14 inch"] },
      { name: "Board", values: ["Kraft", "White"] },
    ],
    extras: { "10 inch": 10, "12 inch": 23, "14 inch": 37, White: 6 },
  },
  {
    name: "Sweet boxes",
    slug: "sweet-boxes",
    category: "packaging-food",
    mockup: "box",
    minOrderQty: 100,
    shortDesc: "Printed card boxes for mithai and bakery items.",
    description: `Choose the box by the weight it holds, from 250 g to 2 kg, and a matte or gloss laminated finish.\n\nYour artwork is printed on the lid, either in the centre or across the whole lid. ${UPLOAD_NOTE}`,
    price: 38,
    options: [
      { name: "Size", values: ["250 g", "500 g", "1 kg", "2 kg"] },
      LAMINATION,
    ],
    extras: { "500 g": 14, "1 kg": 37, "2 kg": 72 },
  },
  {
    name: "Food boxes",
    slug: "food-boxes",
    category: "packaging-food",
    mockup: "box",
    minOrderQty: 100,
    featured: true,
    shortDesc: "Takeaway boxes for burgers, fries and meals, printed with your brand.",
    description: `Choose a small, medium or large box in brown kraft or white board.\n\nYour artwork is printed on the lid, either in the centre or across the whole lid. ${UPLOAD_NOTE}`,
    price: 32,
    options: [
      { name: "Size", values: ["Small", "Medium", "Large"] },
      { name: "Board", values: ["Kraft", "White"] },
    ],
    extras: { Medium: 10, Large: 23, White: 5 },
  },
  {
    name: "Food bags",
    slug: "food-bags",
    category: "packaging-food",
    mockup: "tote",
    minOrderQty: 100,
    shortDesc: "Paper carry bags for takeaway and delivery orders.",
    description: `Choose a small, medium or large bag in brown kraft or white paper.\n\nYour artwork can be printed on the front, the back, or both. ${UPLOAD_NOTE}`,
    price: 18,
    options: [
      { name: "Size", values: ["Small", "Medium", "Large"] },
      { name: "Paper", values: ["Kraft", "White"] },
    ],
    extras: { Medium: 6, Large: 14, White: 3 },
  },
  {
    name: "Tissue boxes",
    slug: "tissue-boxes",
    category: "packaging-food",
    mockup: "box",
    minOrderQty: 100,
    shortDesc: "Tissue boxes printed with your branding for tables, counters and cars.",
    description: `Choose a standard rectangular box or a cube, with a matte or gloss laminated finish.\n\nYour artwork is printed on the top of the box. ${UPLOAD_NOTE}`,
    price: 48,
    options: [{ name: "Shape", values: ["Standard", "Cube"] }, LAMINATION],
    extras: { Cube: -6 },
  },

  // --- Marketing & Business Printing
  {
    name: "Business cards",
    slug: "business-cards",
    category: "marketing-business",
    mockup: "card",
    minOrderQty: 100,
    featured: true,
    shortDesc: "Standard-size business cards on thick card, printed on one or both sides.",
    description: `Choose the card stock, a matte or gloss laminated finish, and single or double sided printing.\n\nUpload the front, and the back as well if you choose double sided. ${UPLOAD_NOTE}`,
    price: 6,
    options: [
      {
        name: "Paper",
        values: ["300 gsm art card", "350 gsm art card", "Textured card"],
      },
      LAMINATION,
      SIDES,
    ],
    extras: { "350 gsm art card": 1.5, "Textured card": 4, "Double sided": 2 },
  },
  {
    name: "Brochures",
    slug: "brochures",
    category: "marketing-business",
    mockup: "sheet",
    minOrderQty: 100,
    shortDesc: "Folded brochures for menus, price lists and company profiles.",
    description: `Choose a bi-fold or tri-fold, the flat sheet size and the paper weight. Brochures are printed on both sides.\n\nUpload the outside as the front and the inside as the back. ${UPLOAD_NOTE}`,
    price: 18,
    options: [
      { name: "Fold", values: ["Bi-fold", "Tri-fold"] },
      { name: "Size", values: ["A5", "A4"] },
      { name: "Paper", values: ["128 gsm art paper", "170 gsm art paper"] },
    ],
    extras: { "Tri-fold": 2, A4: 10, "170 gsm art paper": 4 },
  },
  {
    name: "Flyers",
    slug: "flyers",
    category: "marketing-business",
    mockup: "sheet",
    minOrderQty: 100,
    featured: true,
    shortDesc: "Flyers and leaflets for handing out, in A6, A5 or A4.",
    description: `Choose the size, the paper weight and single or double sided printing.\n\nUpload the front, and the back as well if you choose double sided. ${UPLOAD_NOTE}`,
    price: 5,
    options: [
      { name: "Size", values: ["A6", "A5", "A4"] },
      { name: "Paper", values: ["128 gsm art paper", "170 gsm art paper"] },
      SIDES,
    ],
    extras: { A5: 3, A4: 9, "170 gsm art paper": 2, "Double sided": 2 },
  },
  {
    name: "Posters",
    slug: "posters",
    category: "marketing-business",
    mockup: "sheet",
    sides: ["front"],
    minOrderQty: 10,
    shortDesc: "Posters in A3, A2 or A1 for walls, windows and notice boards.",
    description: `Choose the size and the paper: 170 gsm art paper or heavier 250 gsm art card.\n\nPosters are printed on one side. ${UPLOAD_NOTE}`,
    price: 120,
    options: [
      { name: "Size", values: ["A3", "A2", "A1"] },
      { name: "Paper", values: ["170 gsm art paper", "250 gsm art card"] },
    ],
    extras: { A2: 140, A1: 360, "250 gsm art card": 40 },
  },
  {
    name: "Rack cards",
    slug: "rack-cards",
    category: "marketing-business",
    mockup: "sheet",
    minOrderQty: 100,
    shortDesc: "Tall, narrow cards made for counter stands and display racks.",
    description: `Choose the card stock and single or double sided printing.\n\nUpload the front, and the back as well if you choose double sided. ${UPLOAD_NOTE}`,
    price: 14,
    options: [
      { name: "Paper", values: ["300 gsm art card", "350 gsm art card"] },
      SIDES,
    ],
    extras: { "350 gsm art card": 2, "Double sided": 3 },
  },
  {
    name: "Door hangers",
    slug: "door-hangers",
    category: "marketing-business",
    mockup: "sheet",
    minOrderQty: 100,
    shortDesc: "Die-cut card hangers that hook over a door handle.",
    description: `Choose a matte or gloss laminated finish and single or double sided printing.\n\nUpload the front, and the back as well if you choose double sided. Keep important text clear of the cut-out at the top. ${UPLOAD_NOTE}`,
    price: 16,
    options: [LAMINATION, SIDES],
    extras: { "Double sided": 3 },
  },
  {
    name: "Thank-you cards",
    slug: "thank-you-cards",
    category: "marketing-business",
    mockup: "card",
    minOrderQty: 100,
    shortDesc: "Small cards to slip into parcels and orders.",
    description: `Choose A7 or A6 and single or double sided printing.\n\nUpload the front, and the back as well if you choose double sided. ${UPLOAD_NOTE}`,
    price: 7,
    options: [{ name: "Size", values: ["A7", "A6"] }, SIDES],
    extras: { A6: 4, "Double sided": 2 },
  },
  {
    name: "Stamps",
    slug: "stamps",
    category: "marketing-business",
    mockup: "round",
    minOrderQty: 1,
    shortDesc: "Rubber stamps made from your logo, signature block or address.",
    description: `Choose a self-inking stamp or a wooden-handle stamp that is used with a separate ink pad.\n\nUpload the design to be made into the stamp. A single solid colour with clear lines works best, because a stamp prints one colour. ${UPLOAD_NOTE}`,
    price: 1200,
    options: [{ name: "Type", values: ["Self-inking", "Wooden handle"] }],
    extras: { "Wooden handle": -550 },
  },

  // --- Labels, Stickers & Signs
  {
    name: "Stickers",
    slug: "stickers",
    category: "labels-stickers-signs",
    mockup: "round",
    minOrderQty: 50,
    featured: true,
    shortDesc: "Round stickers for packaging, products and giveaways.",
    description: `Choose the diameter, paper or vinyl, and a matte or gloss finish. Vinyl is the one to pick for anything that may get wet.\n\nYour artwork is printed in the centre of the sticker. ${UPLOAD_NOTE}`,
    price: 8,
    options: [
      { name: "Size", values: ["5 cm", "7.5 cm", "10 cm"] },
      { name: "Material", values: ["Paper", "Vinyl"] },
      { name: "Finish", values: ["Matte", "Gloss"] },
    ],
    extras: { "7.5 cm": 4, "10 cm": 10, Vinyl: 4 },
  },
  {
    name: "Plastic tabletop signs",
    slug: "plastic-tabletop-signs",
    category: "labels-stickers-signs",
    mockup: "sheet",
    minOrderQty: 5,
    shortDesc: "Freestanding plastic signs for tables, counters and reception desks.",
    description: `Choose A6, A5 or A4 and single or double sided printing.\n\nUpload the front, and the back as well if you choose double sided. ${UPLOAD_NOTE}`,
    price: 450,
    options: [{ name: "Size", values: ["A6", "A5", "A4"] }, SIDES],
    extras: { A5: 200, A4: 500, "Double sided": 120 },
  },
  {
    name: "Display frames",
    slug: "display-frames",
    category: "labels-stickers-signs",
    mockup: "sheet",
    sides: ["front"],
    minOrderQty: 1,
    shortDesc: "Frames supplied with your printed insert, for menus, offers and notices.",
    description: `Choose the size and the frame: clear acrylic or an aluminium snap frame.\n\nThe insert is printed on one side. ${UPLOAD_NOTE}`,
    price: 900,
    options: [
      { name: "Size", values: ["A5", "A4", "A3"] },
      { name: "Frame", values: ["Acrylic", "Aluminium snap frame"] },
    ],
    extras: { A4: 400, A3: 1100, "Aluminium snap frame": 600 },
  },
  {
    name: "Vinyl Banner",
    slug: "vinyl-banner",
    category: "labels-stickers-signs",
    mockup: "banner",
    minOrderQty: 1,
    featured: true,
    shortDesc: "A printed Vinyl Banner for shopfronts, events and promotions.",
    description: `Choose the size in feet and how it is finished for hanging: metal eyelets along the edges, or pole pockets at the top and bottom.\n\nYour artwork fills the banner. Large prints need large files, so upload the biggest version you have. ${UPLOAD_NOTE}\n\nFor a size that is not listed, ask for a quote.`,
    price: 900,
    options: [
      { name: "Size", values: ["3 x 2 ft", "6 x 3 ft", "8 x 4 ft", "10 x 5 ft"] },
      { name: "Finishing", values: ["Eyelets", "Pole pockets"] },
    ],
    extras: {
      "6 x 3 ft": 1800,
      "8 x 4 ft": 3900,
      "10 x 5 ft": 6600,
      "Pole pockets": 300,
    },
  },
  {
    name: "Panaflex Standee",
    slug: "panaflex-standee",
    category: "labels-stickers-signs",
    mockup: "standee",
    minOrderQty: 1,
    shortDesc: "A Panaflex Standee with its stand, for shop entrances and events.",
    description: `Choose the size in feet and the stand: a roll-up stand that the print retracts into, or a lighter X-stand.\n\nYour artwork fills the standee from top to bottom. Large prints need large files, so upload the biggest version you have. ${UPLOAD_NOTE}`,
    price: 3500,
    options: [
      { name: "Size", values: ["2 x 5 ft", "2.5 x 6 ft", "3 x 6 ft"] },
      { name: "Stand", values: ["X-stand", "Roll-up stand"] },
    ],
    extras: { "2.5 x 6 ft": 700, "3 x 6 ft": 1300, "Roll-up stand": 2500 },
  },

  // --- Apparel & Wearables
  {
    name: "T-shirts",
    slug: "custom-t-shirt",
    category: "apparel",
    mockup: "tshirt",
    minOrderQty: 10,
    featured: true,
    shortDesc: "Cotton T-shirts printed with your artwork on the front, the back or both.",
    description: `Choose a size and a shirt colour.\n\nOn the front your artwork can go on the left chest, the centre of the chest or across the full front. On the back it can go on the upper back, the centre or the full back. ${UPLOAD_NOTE}\n\nEach size and colour is added to the cart on its own, so a mixed order is several lines.`,
    price: 1200,
    options: [
      APPAREL_SIZES,
      { name: "Colour", values: ["White", "Black", "Navy"] },
    ],
    extras: { XXL: 100 },
  },
  {
    name: "Polo shirts",
    slug: "polo-shirts",
    category: "apparel",
    mockup: "polo",
    minOrderQty: 10,
    shortDesc: "Polo shirts with your logo on the chest, the back or both.",
    description: `Choose a size and a shirt colour.\n\nOn the front your artwork can go on the left chest, the right chest or the centre of the front, below the buttons. On the back it can go on the upper back, the centre or the full back. ${UPLOAD_NOTE}\n\nEach size and colour is added to the cart on its own, so a mixed order is several lines.`,
    price: 1800,
    options: [
      APPAREL_SIZES,
      { name: "Colour", values: ["White", "Black", "Navy"] },
    ],
    extras: { XXL: 100 },
  },
  {
    name: "Hoodies",
    slug: "hoodies",
    category: "apparel",
    mockup: "hoodie",
    minOrderQty: 10,
    shortDesc: "Pullover hoodies printed with your artwork on the front, the back or both.",
    description: `Choose a size and a hoodie colour.\n\nOn the front your artwork can go on the left chest or the centre of the chest. On the back it can go in the centre or across the full back. ${UPLOAD_NOTE}\n\nEach size and colour is added to the cart on its own, so a mixed order is several lines.`,
    price: 2800,
    options: [
      APPAREL_SIZES,
      { name: "Colour", values: ["Black", "Grey", "Navy", "White"] },
    ],
    extras: { XXL: 200 },
  },
  {
    name: "Caps",
    slug: "caps",
    category: "apparel",
    mockup: "cap",
    minOrderQty: 10,
    shortDesc: "Adjustable caps with your logo on the front, the side or the back.",
    description: `Choose a cap colour.\n\nYour artwork can go on the front panel, on the left side or on the back above the strap. A simple logo reads better at this size than fine detail. ${UPLOAD_NOTE}`,
    price: 650,
    options: [{ name: "Colour", values: ["White", "Black", "Navy", "Red"] }],
  },

  // --- Promotional Products & Gifts
  {
    name: "Mugs",
    slug: "custom-mug",
    category: "promotional-gifts",
    mockup: "mug",
    minOrderQty: 12,
    featured: true,
    shortDesc: "Ceramic mugs printed with your logo, photo or design.",
    description: `Choose a white or black mug.\n\nYour artwork is printed on the front of the mug. ${UPLOAD_NOTE}`,
    price: 650,
    options: [{ name: "Colour", values: ["White", "Black"] }],
    extras: { Black: 100 },
  },
  {
    name: "Bottles",
    slug: "bottles",
    category: "promotional-gifts",
    mockup: "bottle",
    minOrderQty: 12,
    shortDesc: "Reusable water bottles with your logo on the front.",
    description: `Choose the capacity and a bottle colour.\n\nYour artwork is printed on the front of the bottle. A logo with a transparent background sits best on a coloured bottle. ${UPLOAD_NOTE}`,
    price: 1400,
    options: [
      { name: "Capacity", values: ["500 ml", "750 ml"] },
      { name: "Colour", values: ["White", "Black", "Silver", "Blue"] },
    ],
    extras: { "750 ml": 300 },
  },
  {
    name: "Pens",
    slug: "pens",
    category: "promotional-gifts",
    mockup: "pen",
    minOrderQty: 50,
    shortDesc: "Ballpoint pens with your name or logo along the barrel.",
    description: `Choose a plastic or metal pen and its colour.\n\nYour artwork is printed along the barrel, which is a long, narrow space: a single line of text or a wide logo fits best. ${UPLOAD_NOTE}`,
    price: 60,
    options: [
      { name: "Type", values: ["Plastic", "Metal"] },
      { name: "Colour", values: ["White", "Black", "Blue"] },
    ],
    extras: { Metal: 160 },
  },
  {
    name: "Mouse pads",
    slug: "mouse-pads",
    category: "promotional-gifts",
    mockup: "square",
    minOrderQty: 10,
    shortDesc: "Fabric-topped mouse pads printed edge to edge.",
    description: `Choose the size and the thickness of the rubber base.\n\nYour artwork covers the whole top of the pad. ${UPLOAD_NOTE}`,
    price: 350,
    options: [
      { name: "Size", values: ["22 x 18 cm", "30 x 25 cm"] },
      { name: "Thickness", values: ["3 mm", "5 mm"] },
    ],
    extras: { "30 x 25 cm": 170, "5 mm": 60 },
  },
  {
    name: "Key chains",
    slug: "key-chains",
    category: "promotional-gifts",
    mockup: "round",
    minOrderQty: 25,
    shortDesc: "Round key chains carrying your logo.",
    description: `Choose acrylic or metal.\n\nYour artwork is printed in the centre of the key chain. Keep it simple: the print area is small. ${UPLOAD_NOTE}`,
    price: 120,
    options: [{ name: "Material", values: ["Acrylic", "Metal"] }],
    extras: { Metal: 140 },
  },
  {
    name: "Pin badges",
    slug: "pin-badges",
    category: "promotional-gifts",
    mockup: "round",
    minOrderQty: 25,
    shortDesc: "Round button badges for events, teams and campaigns.",
    description: `Choose the diameter and the fastening: a safety pin or a magnet.\n\nYour artwork is printed in the centre of the badge. ${UPLOAD_NOTE}`,
    price: 60,
    options: [
      { name: "Size", values: ["32 mm", "44 mm", "58 mm"] },
      { name: "Back", values: ["Pin", "Magnet"] },
    ],
    extras: { "44 mm": 15, "58 mm": 35, Magnet: 30 },
  },
  {
    name: "Bags",
    slug: "bags",
    category: "promotional-gifts",
    mockup: "tote",
    minOrderQty: 25,
    shortDesc: "Tote bags printed with your artwork on the front, the back or both.",
    description: `Choose the fabric (non-woven, cotton or heavier canvas) and the bag colour.\n\nOn the front your artwork can sit in the centre or fill the panel; the back takes a centred print. ${UPLOAD_NOTE}`,
    price: 120,
    options: [
      { name: "Material", values: ["Non-woven", "Cotton", "Canvas"] },
      { name: "Colour", values: ["Natural", "White", "Black"] },
    ],
    extras: { Cotton: 230, Canvas: 400 },
  },
  {
    name: "Calendars",
    slug: "calendars",
    category: "promotional-gifts",
    mockup: "sheet",
    sides: ["front"],
    minOrderQty: 25,
    featured: true,
    shortDesc: "Wall and desk calendars carrying your branding.",
    description: `Choose a wall calendar or a desk calendar, and the paper it is printed on.\n\nUpload the artwork for the cover here. ${UPLOAD_NOTE}\n\nIf each month needs its own artwork, say so in the note to the print room or ask for a quote.`,
    price: 650,
    options: [
      { name: "Type", values: ["Wall calendar", "Desk calendar"] },
      { name: "Paper", values: ["170 gsm art paper", "250 gsm art card"] },
    ],
    extras: { "Desk calendar": -170, "250 gsm art card": 90 },
  },
];

/**
 * The standing pages. Bodies are the same sanitised HTML product descriptions
 * use (lib/rich-text.ts), so a page can carry headings, lists and links.
 *
 * Where the shop has not decided something -- delivery charges by city,
 * turnaround days, a phone number, the legal entity -- the page says what the
 * customer should do instead. An invented number here is a promise.
 */
const PAGES: { slug: string; title: string; seoDesc: string; body: string }[] = [
  {
    slug: "how-it-works",
    title: "How ordering works",
    seoDesc:
      "Choose a product, upload your artwork, see it on the product, and pay in cash when the order is delivered.",
    body: `<p>Ordering takes a few minutes and does not need an account. You pay in cash when the order is delivered.</p>
<h2>1. Choose a product</h2>
<p>Browse <a href="/products">all products</a> or pick a category. Each product page lists the sizes, colours, materials and finishes you can choose from, and the price for the combination you select.</p>
<h2>2. Set the quantity</h2>
<p>Most products have a minimum order, shown on the product page and on its card in the catalogue. The quantity box starts at that minimum.</p>
<h2>3. Upload your artwork</h2>
<p>Upload a PNG, JPEG or WebP file of up to 15 MB. Where a product can be printed in more than one place, such as the front and back of a T-shirt, you choose where each file goes. The page then shows your artwork on the product, so you can see the result before you order.</p>
<p>If there is anything the print room should know, write it in the note box on the same page. <a href="/p/artwork-help">Artwork and design help</a> explains what makes a file print well.</p>
<h2>4. Check out</h2>
<p>Add the product to your cart and fill in your delivery details. There is nothing to pay online: payment is cash on delivery. The delivery charge is shown at checkout before you place the order.</p>
<h2>5. We check and print</h2>
<p>We look at your artwork before it is printed. If something would not print well, we contact you using the details you gave at checkout, so please make sure your phone number is correct.</p>
<h2>6. Delivery</h2>
<p>You receive an order number when you place the order. Enter it on the <a href="/order/lookup">order lookup page</a> with your phone number to see where the order is, from confirmed through to delivered.</p>
<h2>Something not in the catalogue?</h2>
<p>For custom sizes, large quantities or a product that is not listed, see <a href="/p/custom-quote">Request a quote</a>.</p>`,
  },
  {
    slug: "artwork-help",
    title: "Artwork and design help",
    seoDesc:
      "Accepted files are PNG, JPEG and WebP up to 15 MB. What makes artwork print-ready, and what to do if yours is not.",
    body: `<p>Good artwork is the difference between a sharp print and a soft one. This page explains what to upload.</p>
<h2>Files we accept</h2>
<ul>
<li>PNG, JPEG or WebP</li>
<li>Up to 15 MB per file</li>
<li>One file for each place you want printed, for example one for the front and one for the back</li>
</ul>
<p>If your artwork is a PDF, AI, PSD or another format, export it as a PNG at full size before uploading.</p>
<h2>What makes artwork print-ready</h2>
<ul>
<li><strong>Use the largest version you have.</strong> As a guide, artwork should be about 300 pixels for every inch it will be printed: a design printed 10 inches wide should be around 3,000 pixels wide. A logo saved from a website or a chat app is usually too small.</li>
<li><strong>Use a transparent background for logos.</strong> A PNG with a transparent background prints only the logo. A JPEG always has a solid background, which shows as a box on a coloured T-shirt, mug or bag.</li>
<li><strong>Keep text away from the edges.</strong> Leave a margin so nothing important is trimmed or lost in a fold.</li>
<li><strong>Check the spelling.</strong> We print what you upload. Read names, phone numbers and addresses once more before you order.</li>
<li><strong>Expect small colour differences.</strong> A screen makes colour with light and a press makes it with ink, so a print can look slightly different from the same file on your phone.</li>
</ul>
<h2>The preview</h2>
<p>When you upload a file, the product page shows it on the product in the position you chose. Your artwork is fitted inside the print area without being cropped or stretched. The preview shows placement and proportion; it is not an exact colour match.</p>
<h2>If your file is not right</h2>
<p>We look at every file before printing. If yours would not print well, we contact you before going ahead rather than printing something you would not be happy with.</p>
<h2>Design help</h2>
<p>If you do not have artwork, or only have a small or blurry version of your logo, get in touch before ordering and tell us which product you want and what you have. See the <a href="/p/contact">contact page</a> for how to reach us.</p>`,
  },
  {
    slug: "custom-quote",
    title: "Request a quote",
    seoDesc:
      "For custom sizes, large quantities and products that are not in the catalogue, ask for a quote.",
    body: `<p>Products with standard options have a price on their page and can be ordered straight away. A quote is for everything else:</p>
<ul>
<li>a size, material or finish that is not listed on the product page</li>
<li>a quantity much larger than usual</li>
<li>a product that is not in the <a href="/products">catalogue</a></li>
<li>a job with several different designs, such as a calendar with artwork for every month</li>
</ul>
<h2>What to tell us</h2>
<p>A quote is quicker when the first message has everything in it:</p>
<ul>
<li>the product, or a description of what you need</li>
<li>the size and material</li>
<li>the quantity</li>
<li>where it is to be delivered</li>
<li>when you need it</li>
<li>your artwork, or a note that you need design help</li>
</ul>
<h2>How to ask</h2>
<p>Fill in the form below and we will get back to you with a price. Asking for a quote does not place an order.</p>`,
  },
  {
    slug: "faqs",
    title: "Frequently asked questions",
    seoDesc:
      "Answers about minimum orders, artwork files, payment, changing an order and checking where it is.",
    body: `<h2>Do I need an account to order?</h2>
<p>No. You can check out as a guest. An account is optional and keeps your orders and address in one place.</p>
<h2>How do I pay?</h2>
<p>In cash, when the order is delivered. No card or bank details are entered on this site.</p>
<h2>Why is there a minimum order?</h2>
<p>Setting up a print job costs the same for one piece as for a hundred, so most products are sold from a minimum quantity. The minimum is shown on each product page and on the product's card in the catalogue.</p>
<h2>What files can I upload?</h2>
<p>PNG, JPEG or WebP, up to 15 MB each. <a href="/p/artwork-help">Artwork and design help</a> explains how to prepare them.</p>
<h2>Can I see my design before I order?</h2>
<p>Yes. When you upload artwork, the product page shows it on the product in the position you chose.</p>
<h2>Can I print on both the front and the back?</h2>
<p>Where the product has two sides, yes. Upload one file for each side. A product with a single print position, such as a mug, simply takes one file.</p>
<h2>Can I order different sizes or colours together?</h2>
<p>Yes. Each size and colour is added to the cart as its own line, and each line has to meet the product's minimum.</p>
<h2>How much does delivery cost, and how long does it take?</h2>
<p>The delivery charge is shown at checkout before you place the order. Production time depends on the product and the quantity; if you have a deadline, write it in the note to the print room. See <a href="/p/shipping">Shipping and delivery</a>.</p>
<h2>Can I change or cancel an order?</h2>
<p>Contact us as soon as you can. An order can be changed or cancelled until printing has started. See <a href="/p/returns">Returns, reprints and order changes</a>.</p>
<h2>How do I check on my order?</h2>
<p>Enter your order number and phone number on the <a href="/order/lookup">order lookup page</a>.</p>
<h2>What if I need something that is not listed?</h2>
<p>See <a href="/p/custom-quote">Request a quote</a>.</p>`,
  },
  {
    slug: "shipping",
    title: "Shipping and delivery",
    seoDesc:
      "How delivery works: the charge is shown at checkout, payment is cash on delivery, and every order can be tracked by its number.",
    body: `<h2>Delivery charge</h2>
<p>The delivery charge for your order is shown at checkout, before you place the order. It is added to the total you pay the courier.</p>
<h2>Payment</h2>
<p>Payment is cash on delivery. You pay the courier when the order arrives.</p>
<h2>How long it takes</h2>
<p>Everything here is printed to order, so an order is produced first and then sent. How long that takes depends on the product and the quantity, and we do not publish a fixed number of days. If you need an order by a certain date, write the date in the note to the print room when you add the product to your cart, or contact us before ordering.</p>
<h2>Following your order</h2>
<p>Every order has a number. Enter it with your phone number on the <a href="/order/lookup">order lookup page</a> to see its current status.</p>
<h2>When the order arrives</h2>
<p>Please check the parcel when you receive it. If something is damaged or not what you ordered, see <a href="/p/returns">Returns, reprints and order changes</a>.</p>`,
  },
  {
    slug: "returns",
    title: "Returns, reprints and order changes",
    seoDesc:
      "Custom-printed products are made for one customer. What we do when a print is faulty, and how to change an order before it is printed.",
    body: `<p>Everything we sell is printed for one customer with that customer's artwork, so it cannot be resold. That shapes what follows.</p>
<h2>Changing or cancelling an order</h2>
<p>Contact us as soon as possible, with your order number. Until printing has started, an order can be changed or cancelled. Once it has been printed, it cannot.</p>
<h2>If we got it wrong</h2>
<p>Tell us if your order arrives damaged, is the wrong product, size or quantity, or is printed differently from the artwork you uploaded. Send your order number and photographs that show the problem, and we will put it right with a reprint or a refund.</p>
<h2>What is not a fault</h2>
<ul>
<li>Spelling mistakes or wrong details in the artwork you uploaded</li>
<li>A soft or pixelated print from a small or low-quality file</li>
<li>Small colour differences between your screen and the printed result</li>
</ul>
<p><a href="/p/artwork-help">Artwork and design help</a> explains how to avoid all three.</p>
<h2>How to reach us</h2>
<p>Use the contact details in the footer of this site or on the <a href="/p/contact">contact page</a>.</p>`,
  },
  {
    slug: "about",
    title: "About us",
    seoDesc:
      "Print Pixel is an online print shop for packaging, business stationery, signs, apparel and promotional products.",
    body: `<p>Print Pixel is an online print shop. We print packaging, business stationery, stickers and signs, apparel and promotional products with your artwork.</p>
<h2>What you can do here</h2>
<ul>
<li>Browse the <a href="/products">full catalogue</a> with prices for standard options</li>
<li>Upload your artwork and see it on the product before you order</li>
<li>Order without an account and pay in cash on delivery</li>
<li><a href="/p/custom-quote">Ask for a quote</a> when a job does not fit the standard options</li>
</ul>
<h2>Who it is for</h2>
<p>Restaurants and bakeries that need printed boxes and bags, businesses that need cards, flyers and banners, and teams, events and brands that want their name on shirts, mugs and gifts.</p>`,
  },
  {
    slug: "contact",
    title: "Contact us",
    seoDesc:
      "How to reach Print Pixel about an order, a quote or your artwork.",
    body: `<p>Our phone, WhatsApp and email details are listed in the footer of every page. If you do not see them there yet, they are still being added. Until then, write anything we need to know in the note to the print room when you order, and make sure the phone number you give at checkout is correct so that we can reach you.</p>
<h2>Before you get in touch</h2>
<ul>
<li><strong>About an order you have placed:</strong> have your order number ready. You can also check its status yourself on the <a href="/order/lookup">order lookup page</a>.</li>
<li><strong>For a quote:</strong> <a href="/p/custom-quote">Request a quote</a> lists what we need to know.</li>
<li><strong>About your artwork:</strong> <a href="/p/artwork-help">Artwork and design help</a> covers the accepted files and how to prepare them.</li>
</ul>
<p>The <a href="/p/faqs">frequently asked questions</a> answer the things we are asked most often.</p>`,
  },
  {
    slug: "privacy",
    title: "Privacy policy",
    seoDesc: "What Print Pixel collects when you order, and what it is used for.",
    body: `<p>This is a short, general statement of how this site handles your information.</p>
<h2>What we collect</h2>
<ul>
<li>The details you enter at checkout: your name, phone number, email address and delivery address</li>
<li>The artwork files you upload and any note you write for the print room</li>
<li>If you create an account: your sign-in details and your order history</li>
</ul>
<h2>What we use it for</h2>
<p>To print and deliver your order, to contact you about it, and to show you your orders when you look them up. Your delivery details are shared with the courier that delivers the order.</p>
<h2>What we do not do</h2>
<p>We do not sell your information, and we do not use your artwork for anything other than your order.</p>
<h2>Cookies</h2>
<p>The site uses cookies to remember your cart, to keep you signed in and to show you the receipt for an order you have just placed.</p>
<h2>Questions</h2>
<p>To ask what we hold about you, or to have it corrected or removed, use the contact details in the footer of this site.</p>`,
  },
  {
    slug: "terms",
    title: "Terms and conditions",
    seoDesc: "The general terms that apply to orders placed with Print Pixel.",
    body: `<p>These are general terms for ordering from this site.</p>
<h2>Orders and prices</h2>
<p>Prices are shown in Pakistani rupees. The price of an order is the one shown at checkout when you place it. A price may change later, but not for an order that has already been placed.</p>
<h2>Minimum quantities</h2>
<p>Most products are sold from a minimum quantity, shown on the product page.</p>
<h2>Your artwork</h2>
<p>By uploading artwork you confirm that you have the right to use it, including any logos, photographs and text it contains. We may decline to print artwork that we believe is unlawful or infringes someone else's rights.</p>
<p>We print the file you upload. Checking its spelling, details and quality is your responsibility; <a href="/p/artwork-help">Artwork and design help</a> explains what to look for.</p>
<h2>Payment</h2>
<p>Payment is cash on delivery, paid to the courier when the order arrives.</p>
<h2>Changes, cancellations and faults</h2>
<p>See <a href="/p/returns">Returns, reprints and order changes</a>.</p>
<h2>Colour and finish</h2>
<p>Printed colours can differ slightly from how artwork looks on a screen, and between print runs.</p>`,
  },
];

const SETTINGS: Record<string, string | number | boolean | string[]> = {
  "store.name": "Print Pixel",
  "store.tagline": "Custom printing for businesses, events and everyday brands.",
  "store.currency": "PKR",
  "store.locale": "en-PK",
  "store.country": "PK",
  // A demo charge, like the prices. The real one is set at /admin/settings;
  // the pages only ever say "shown at checkout", which stays true whatever
  // it becomes. No free-delivery threshold: that would be a promise.
  "shipping.flatMinor": 25000,
  "shipping.freeThresholdMinor": 0,
  "checkout.codNote":
    "Pay the courier in cash when your order arrives. No card needed.",
  "catalog.pageSize": 12,

  // How much one visitor may order, sized for print runs: a line of 5,000
  // flyers is an ordinary job. Read live (see lib/limits.ts), so changing a
  // row bites immediately. maxOrderTotalMinor is the cash-on-delivery
  // ceiling; 0 leaves it off.
  "limits.maxUnitsPerLine": 10000,
  "limits.maxUnitsPerOrder": 50000,
  "limits.maxOrderTotalMinor": 0,

  // Outgoing mail stays off until somebody enters their own SMTP details at
  // /admin/settings; every other mail.* key falls back to its code default.
  "mail.mode": "off",
  "mail.fromName": "Print Pixel",

  // What the shop tells search engines and assistants. The day counts are 0,
  // which means "not stated": no delivery estimate and no returns window is
  // published until a real one is typed in.
  "seo.twitterHandle": "",
  "seo.sameAs": [],
  "seo.googleVerification": "",
  "seo.bingVerification": "",
  "seo.allowAiCrawlers": true,
  "seo.returnDays": 0,
  "seo.deliveryMinDays": 0,
  "seo.deliveryMaxDays": 0,

  // Deliberately absent: theme.* (the Print Pixel look is the code default),
  // home.* (the home page is composed in code), and every contact detail --
  // email, phone, WhatsApp, address, social links -- because none is known.
};

// ------------------------------------------------------------------- helpers

function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Cartesian product of the option value lists, preserving option order. */
function combinations(
  options: { name: string; values: string[] }[],
): string[][] {
  return options.reduce<string[][]>(
    (acc, option) =>
      acc.flatMap((combo) => option.values.map((value) => [...combo, value])),
    [[]],
  );
}

async function wipe(): Promise<void> {
  // Child-first, so foreign keys never block a delete. Print areas and the
  // prints on cart and order lines go with their parents (onDelete: Cascade).
  await prisma.orderEvent.deleteMany();
  await prisma.orderItem.deleteMany();
  await prisma.order.deleteMany();
  await prisma.cartItem.deleteMany();
  await prisma.cart.deleteMany();
  await prisma.variantOptionValue.deleteMany();
  await prisma.productVariant.deleteMany();
  await prisma.productOptionValue.deleteMany();
  await prisma.productOption.deleteMany();
  await prisma.productImage.deleteMany();
  await prisma.review.deleteMany();
  await prisma.product.deleteMany();
  // After products, which point at brands: deleting a brand still referenced
  // by a product is a foreign-key error.
  await prisma.brand.deleteMany();
  await prisma.heroSlide.deleteMany();
  await prisma.category.deleteMany();
  await prisma.page.deleteMany();
  await prisma.setting.deleteMany();
  await prisma.adminUser.deleteMany();
}

// ---------------------------------------------------------------------- main

async function main(): Promise<void> {
  // Fail closed, the way src/lib/signing.ts does for SESSION_SECRET.
  //
  // A default here would be a committed OWNER password, and anything committed
  // to this repository is a credential an anonymous visitor can try at
  // /admin/login -- which has no network gate in front of it. A seed that
  // refuses to run is the loud failure a silent fallback cannot give, and the
  // floor is the same one /admin/users enforces (src/lib/validation.ts).
  //
  // Checked here rather than down at the admin block, because that block sits
  // after wipe(): a refusal taken there would clear the database first and
  // only then refuse to create an owner for it.
  const adminEmail = process.env.SEED_ADMIN_EMAIL;
  const adminPassword = process.env.SEED_ADMIN_PASSWORD;
  if (!adminEmail) {
    throw new Error(
      "SEED_ADMIN_EMAIL is not set. Put the first owner's address in .env before seeding.",
    );
  }
  if (!adminPassword || adminPassword.length < 10) {
    throw new Error(
      'SEED_ADMIN_PASSWORD is missing or under 10 characters -- the same floor /admin/users enforces. Generate one with: node -e "console.log(require(\'crypto\').randomBytes(18).toString(\'base64url\'))"',
    );
  }

  // /media serves from here, and nothing else creates it on a new machine.
  await mkdir(UPLOAD_DIR, { recursive: true });

  console.log("clearing existing data...");
  await wipe();

  // --- settings
  await prisma.setting.createMany({
    data: Object.entries(SETTINGS).map(([key, value]) => ({
      key,
      value: JSON.stringify(value),
    })),
  });
  console.log(`settings:   ${Object.keys(SETTINGS).length}`);

  // --- admin user (both values required and validated at the top of main())
  await prisma.adminUser.create({
    data: {
      email: adminEmail.toLowerCase(),
      name: "Store Owner",
      role: "OWNER",
      passwordHash: await bcrypt.hash(adminPassword, 12),
      // Stamped so the admin screen can show when this password was set. It is
      // display only -- lib/admins.ts explains why.
      passwordChangedAt: new Date(),
    },
  });
  console.log(`admin:      ${adminEmail} (password from SEED_ADMIN_PASSWORD)`);

  // --- categories
  const categoryIds = new Map<string, string>();
  for (const [index, category] of CATEGORIES.entries()) {
    const created = await prisma.category.create({
      data: { ...category, position: index, isActive: true },
    });
    categoryIds.set(category.slug, created.id);
  }
  console.log(`categories: ${CATEGORIES.length}`);

  // --- products, options, variants, print areas
  let variantCount = 0;
  let areaCount = 0;
  // "Newest" is the catalogue's default order and every row would otherwise
  // share one timestamp. Stepping it back a minute per product makes the
  // default order the plan's order, the same on every run.
  const seededAt = Date.now();

  for (const [productIndex, seed] of PRODUCTS.entries()) {
    const mockup: MockupDef = MOCKUPS[seed.mockup];
    const areas = mockup.sides
      .filter((side) => !seed.sides || seed.sides.includes(side.key))
      .flatMap((side) =>
        side.areas.map((area) => ({
          side: side.key,
          name: area.name,
          x: area.x,
          y: area.y,
          w: area.w,
          h: area.h,
        })),
      )
      .map((area, position) => ({ ...area, position }));
    if (areas.length === 0) {
      throw new Error(`"${seed.slug}" has no print area: check its sides.`);
    }
    areaCount += areas.length;

    const product = await prisma.product.create({
      data: {
        name: seed.name,
        slug: seed.slug,
        shortDesc: seed.shortDesc,
        description: seed.description,
        status: "PUBLISHED",
        publishedAt: new Date(seededAt - productIndex * 60_000),
        isFeatured: seed.featured ?? false,
        // Printed to order: nothing is reserved or decremented, and the
        // product never shows as sold out.
        trackInventory: false,
        minOrderQty: seed.minOrderQty,
        mockup: seed.mockup,
        printAreas: { create: areas },
        categories: {
          create: [{ categoryId: categoryIds.get(seed.category)!, position: 0 }],
        },
        seoDesc: seed.shortDesc,
      },
    });

    // Option axes and their values, remembering each value's generated id.
    const valueIds = new Map<string, string>(); // "Size:M" -> id
    for (const [optionIndex, option] of seed.options.entries()) {
      const createdOption = await prisma.productOption.create({
        data: {
          productId: product.id,
          name: option.name,
          position: optionIndex,
          values: {
            create: option.values.map((value, valueIndex) => ({
              value,
              position: valueIndex,
            })),
          },
        },
        include: { values: true },
      });
      for (const value of createdOption.values) {
        valueIds.set(`${option.name}:${value.value}`, value.id);
      }
    }

    for (const [comboIndex, combo] of combinations(seed.options).entries()) {
      const rupees = combo.reduce(
        (total, value) => total + (seed.extras?.[value] ?? 0),
        seed.price,
      );
      const priceMinor = Math.round(rupees * 100);

      const variant = await prisma.productVariant.create({
        data: {
          productId: product.id,
          sku: [seed.slug, ...combo.map(slugify)].join("-").toUpperCase(),
          label: combo.join(" / "),
          priceMinor,
          // A flat demo cost, so the margin reports have something to show.
          costMinor: Math.round(priceMinor * 0.6),
          stock: 0,
          position: comboIndex,
          isActive: true,
        },
      });
      variantCount += 1;

      await prisma.variantOptionValue.createMany({
        data: seed.options.map((option, axisIndex) => ({
          variantId: variant.id,
          optionValueId: valueIds.get(`${option.name}:${combo[axisIndex]}`)!,
        })),
      });
    }

    await syncProductRollup(prisma, product.id);
  }

  console.log(`products:   ${PRODUCTS.length}`);
  console.log(`variants:   ${variantCount}`);
  console.log(`print areas: ${areaCount}`);

  // --- CMS pages
  await prisma.page.createMany({
    data: PAGES.map((page) => ({
      ...page,
      isPublished: true,
    })),
  });
  console.log(`pages:      ${PAGES.length}`);
}

main()
  .then(async () => {
    await prisma.$disconnect();
    console.log("\nseed complete.");
  })
  .catch(async (error) => {
    console.error("\nseed failed:", error);
    await prisma.$disconnect();
    process.exit(1);
  });
