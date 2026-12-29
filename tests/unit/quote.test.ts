import assert from "node:assert/strict";
import { test } from "node:test";
import { fieldErrors, QuoteSchema, QUOTE_QTY_MAX } from "@/lib/validation";

const good = {
  product: "A5 flyers, 130 gsm, both sides",
  quantity: "5000",
  city: "Lahore",
  neededBy: "",
  details: "",
  name: "Ayesha Khan",
  phone: "0300 0000000",
  email: "",
};

const errorsFor = (change: Partial<typeof good>) => {
  const parsed = QuoteSchema.safeParse({ ...good, ...change });
  return parsed.success ? {} : fieldErrors(parsed.error);
};

test("a quote needs the job and a phone number, and nothing else", () => {
  const parsed = QuoteSchema.safeParse(good);
  assert.ok(parsed.success);
  assert.equal(parsed.data.quantity, 5000);
  assert.equal(parsed.data.email, "");
  assert.equal(parsed.data.neededBy, "");
});

test("a quote says which field is wrong, in words", () => {
  assert.deepEqual(errorsFor({ product: "" }), { product: "Say what you need printed" });
  assert.deepEqual(errorsFor({ quantity: "0" }), { quantity: "At least 1" });
  assert.deepEqual(errorsFor({ quantity: "2.5" }), { quantity: "Whole numbers only" });
  assert.deepEqual(errorsFor({ quantity: "lots" }), { quantity: "Enter a quantity" });
  assert.ok(errorsFor({ quantity: String(QUOTE_QTY_MAX + 1) }).quantity);
  assert.deepEqual(errorsFor({ phone: "123" }), { phone: "Enter a phone number we can call" });
  assert.deepEqual(errorsFor({ email: "ayesha@" }), {
    email: "Not an email address. Correct it, or leave it empty",
  });
});

test("a quote's needed-by date is optional, real and not in the past", () => {
  assert.deepEqual(errorsFor({ neededBy: "2999-01-31" }), {});
  assert.deepEqual(errorsFor({ neededBy: "2001-01-31" }), { neededBy: "That date has already passed" });
  assert.deepEqual(errorsFor({ neededBy: "2999-13-45" }), { neededBy: "Pick a date" });
  assert.deepEqual(errorsFor({ neededBy: "next week" }), { neededBy: "Pick a date" });
});

test("a quote's name and product stay on one line", () => {
  // Both are read back in the subject of the shop's notification email.
  assert.deepEqual(errorsFor({ name: "Ayesha\nBcc: someone@example.com" }), {
    name: "Please write this on one line",
  });
  assert.deepEqual(errorsFor({ product: "Flyers\r\nSubject: hello" }), {
    product: "Please write this on one line",
  });
});
