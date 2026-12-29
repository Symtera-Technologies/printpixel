import "dotenv/config";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../src/generated/prisma/client";

/**
 * Demo orders, so the reports screen has something to draw.
 *
 * Invented people buying real catalogue lines at their minimum quantities.
 * The lines carry the product's mockup but no artwork: nobody uploaded any.
 *
 * Deliberately NOT part of `db:seed`. Both end-to-end harnesses run against a
 * freshly seeded database and assert on what is in it, so a seed that invented
 * three months of trading would mean revisiting their expectations for the
 * sake of a convenience that only matters on a dev machine. Run it by hand:
 *
 *     npm run db:seed:orders
 *
 * It only ever adds. Nothing here deletes an order, because the one database
 * where that would matter is the one nobody wants to find out about.
 */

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

const DAYS = 90;

/** City, region, and how often an order there is refused on delivery. */
const CITIES: [string, string, number][] = [
  ["Karachi", "Sindh", 0.08],
  ["Lahore", "Punjab", 0.1],
  ["Islamabad", "Islamabad", 0.05],
  ["Rawalpindi", "Punjab", 0.12],
  ["Faisalabad", "Punjab", 0.3],
  ["Peshawar", "Khyber Pakhtunkhwa", 0.35],
  ["Multan", "Punjab", 0.15],
  ["Hyderabad", "Sindh", 0.22],
];

const PEOPLE: [string, string][] = [
  ["Ayesha Khan", "ayesha.khan"],
  ["Bilal Ahmed", "bilal.ahmed"],
  ["Fatima Noor", "fatima.noor"],
  ["Hassan Raza", "hassan.raza"],
  ["Iqra Siddiqui", "iqra.siddiqui"],
  ["Junaid Malik", "junaid.malik"],
  ["Kiran Shah", "kiran.shah"],
  ["Omar Farooq", "omar.farooq"],
  ["Sana Tariq", "sana.tariq"],
  ["Usman Javed", "usman.javed"],
  ["Zara Hussain", "zara.hussain"],
  ["Nadia Aslam", "nadia.aslam"],
];

/**
 * A seeded generator, so two runs of this script describe the same shop.
 * Math.random() would mean the numbers on the reports moved every time anyone
 * looked at them, which makes the screen impossible to check against itself.
 */
let seed = 20261124;
function rnd(): number {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}

function pick<T>(list: readonly T[]): T {
  return list[Math.floor(rnd() * list.length)];
}

const DAY_MS = 86_400_000;

async function main() {
  const variants = await prisma.productVariant.findMany({
    where: { isActive: true, product: { status: "PUBLISHED" } },
    select: {
      id: true,
      sku: true,
      label: true,
      priceMinor: true,
      costMinor: true,
      product: { select: { name: true, minOrderQty: true, mockup: true } },
    },
  });

  if (variants.length === 0) {
    console.error("No published variants. Run `npm run db:seed` first.");
    process.exitCode = 1;
    return;
  }

  const existing = await prisma.order.count();
  console.log(
    `${variants.length} variants to sell, ${existing} orders already here.`,
  );

  // Numbering continues past whatever is already stored rather than starting
  // at 1, because `number` is unique and a second run would otherwise collide.
  let counter = existing + 1;
  const midnightToday = new Date();
  midnightToday.setUTCHours(0, 0, 0, 0);

  let made = 0;
  let skipped = 0;

  for (let daysAgo = DAYS - 1; daysAgo >= 0; daysAgo--) {
    const day = new Date(midnightToday.getTime() - daysAgo * DAY_MS);

    // Busier lately and quieter on Fridays, so the trend line has a shape
    // worth looking at instead of a flat band of noise.
    const growth = 1 + Math.floor((DAYS - daysAgo) / 30);
    const friday = day.getUTCDay() === 5 ? 1.5 : 0;
    const count = Math.max(0, Math.round(growth + rnd() * 3 - friday));

    for (let n = 0; n < count; n++) {
      const [city, state, refusalRate] = pick(CITIES);
      const [customerName, handle] = pick(PEOPLE);
      const placedAt = new Date(day.getTime() + rnd() * DAY_MS * 0.9);

      // Lines first: an order with no distinct variants is not worth storing.
      const lines: typeof variants = [];
      const wanted = 1 + Math.floor(rnd() * 3);
      for (let l = 0; l < wanted; l++) {
        const variant = pick(variants);
        if (!lines.some((line) => line.id === variant.id)) lines.push(variant);
      }

      const items = lines.map((variant) => {
        // One or two runs of the minimum: nothing here sells singly.
        const qty = variant.product.minOrderQty * (1 + Math.floor(rnd() * 2));
        return {
          variantId: variant.id,
          productName: variant.product.name,
          variantLabel: variant.label,
          sku: variant.sku,
          unitPriceMinor: variant.priceMinor,
          // Snapshotted exactly as checkout does it, or the margin reports
          // would have nothing to work from.
          unitCostMinor: variant.costMinor,
          qty,
          lineTotalMinor: variant.priceMinor * qty,
          mockup: variant.product.mockup,
        };
      });

      const subtotalMinor = items.reduce(
        (total, item) => total + item.lineTotalMinor,
        0,
      );
      // The seed's flat delivery charge; it sets no free-delivery threshold.
      const shippingMinor = 25_000;
      const totalMinor = subtotalMinor + shippingMinor;

      // How far along an order is depends on its age: today's are still
      // pending, and anything from last month has long since settled.
      const age = (Date.now() - placedAt.getTime()) / DAY_MS;
      const refused = rnd() < refusalRate;

      let status: "PENDING" | "CONFIRMED" | "SHIPPED" | "DELIVERED" | "CANCELLED";
      let paidAt: Date | null = null;
      let shippedAt: Date | null = null;
      let deliveredAt: Date | null = null;
      let cancelledAt: Date | null = null;

      if (refused && age > 2) {
        status = "CANCELLED";
        cancelledAt = new Date(placedAt.getTime() + DAY_MS * (1 + rnd() * 3));
      } else if (age > 6) {
        status = "DELIVERED";
        shippedAt = new Date(placedAt.getTime() + DAY_MS * (1 + rnd()));
        deliveredAt = new Date(placedAt.getTime() + DAY_MS * (2 + rnd() * 4));
        paidAt = deliveredAt; // cash changes hands at the door
      } else if (age > 3) {
        status = "SHIPPED";
        shippedAt = new Date(placedAt.getTime() + DAY_MS);
      } else if (age > 1) {
        status = "CONFIRMED";
      } else {
        status = "PENDING";
      }

      try {
        await prisma.order.create({
          data: {
            number: `DEMO-${String(counter).padStart(5, "0")}`,
            customerName,
            email: `${handle}@example.com`,
            phone: "+92 300 0000000",
            address1: `${1 + Math.floor(rnd() * 400)} Demo Road`,
            city,
            state,
            postalCode: "00000",
            country: "PK",
            subtotalMinor,
            shippingMinor,
            totalMinor,
            status,
            paymentMethod: "COD",
            paymentStatus: status === "DELIVERED" ? "PAID" : "UNPAID",
            placedAt,
            paidAt,
            shippedAt,
            deliveredAt,
            cancelledAt,
            items: { create: items },
          },
        });
        made++;
      } catch {
        // A number that is somehow already taken is not worth stopping for.
        skipped++;
      }
      counter++;
    }
  }

  console.log(
    `Added ${made} orders across the last ${DAYS} days.` +
      (skipped > 0 ? ` ${skipped} skipped.` : ""),
  );
  console.log("They are prefixed DEMO- so you can find and delete them later.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
