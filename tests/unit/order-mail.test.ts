import test from "node:test";
import assert from "node:assert/strict";
import { compose } from "../../src/lib/order-mail.ts";

const STORE = {
  name: "Print Pixel",
  currency: "PKR",
  locale: "en-PK",
  supportEmail: "",
  codNote: "",
};

const ORDER = {
  id: "o1",
  number: "ORD-1",
  customerName: "Ayesha Khan",
  email: "ayesha@example.com",
  subtotalMinor: 2880000,
  shippingMinor: 0,
  totalMinor: 2880000,
  paymentMethod: "COD",
  paymentStatus: "UNPAID",
  trackingCarrier: "",
  trackingNumber: "",
  trackingUrl: "",
  items: [
    {
      productName: "T-shirts",
      variantLabel: "L / Navy",
      qty: 24,
      lineTotalMinor: 2880000,
      notes: "Match the navy.\r\nSubject: not a header",
      prints: [
        { sideLabel: "Front", placement: "Centre chest" },
        { sideLabel: "Back", placement: "Full back" },
      ],
    },
    {
      productName: "Paper bags",
      variantLabel: "",
      qty: 100,
      lineTotalMinor: 0,
      notes: "",
      prints: [],
    },
  ],
};

test("the order email says what is printed where, and the note, in plain words", () => {
  const { text } = compose("PLACED", ORDER as never, STORE);
  assert.match(text, /24 x T-shirts \(L \/ Navy\)/);
  assert.match(text, /^ {6}Printed: Front, centre chest$/m);
  assert.match(text, /^ {6}Printed: Full back$/m);
});

test("a note with line breaks stays on its own one line of the email", () => {
  const { text } = compose("PLACED", ORDER as never, STORE);
  assert.match(text, /^ {6}Your note: Match the navy\. Subject: not a header$/m);
});

test("a line with no prints and no note adds nothing under it", () => {
  const { text } = compose("PLACED", ORDER as never, STORE);
  const lines = text.split("\n");
  const bags = lines.findIndex((line) => line.includes("100 x Paper bags"));
  assert.ok(bags > 0);
  assert.doesNotMatch(lines[bags + 1] ?? "", /Printed|Your note/);
});
