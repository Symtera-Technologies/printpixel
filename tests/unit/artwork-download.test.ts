import test from "node:test";
import assert from "node:assert/strict";
import {
  artworkContentType,
  artworkFileName,
  jobSummary,
} from "../../src/lib/print-jobs.ts";

const job = {
  orderNumber: "ORD-260112-K3F9",
  sideLabel: "Front",
  placement: "Left chest",
  originalName: "club logo.png",
  mime: "image/png",
};

test("names a download after the job it belongs to", () => {
  assert.equal(
    artworkFileName(job),
    "ORD-260112-K3F9_Front_Left-chest_club-logo.png",
  );
});

test("the extension comes from the stored type, never from the uploader's name", () => {
  assert.match(
    artworkFileName({ ...job, originalName: "logo.png.exe" }),
    /_logo-png\.png$/,
  );
  assert.match(
    artworkFileName({ ...job, originalName: "photo.html", mime: "image/jpeg" }),
    /_photo\.jpg$/,
  );
  assert.match(artworkFileName({ ...job, mime: "text/html" }), /\.bin$/);
});

test("nothing in a download name can leave the header or the folder", () => {
  const name = artworkFileName({
    ...job,
    originalName: '..\..\evil"\r\nSet-Cookie: x=1;/../a.png',
    placement: "../../etc",
  });
  assert.match(name, /^[A-Za-z0-9_-]+\.png$/);
});

test("a name with no usable characters still yields a file name", () => {
  assert.equal(
    artworkFileName({
      orderNumber: "",
      sideLabel: "",
      placement: "",
      originalName: "ロゴ.png",
      mime: "image/png",
    }),
    "artwork.png",
  );
});

test("serves only the types the uploader accepts as themselves", () => {
  assert.equal(artworkContentType("image/webp"), "image/webp");
  assert.equal(artworkContentType("image/svg+xml"), "application/octet-stream");
});

test("summarises a line's prints and note in one run of text", () => {
  assert.equal(
    jobSummary(
      [
        { sideLabel: "Front", placement: "Left chest" },
        { sideLabel: "Back", placement: "Full back" },
      ],
      "Gold ink only.\nCall before printing",
    ),
    "Front, left chest + Full back. Note: Gold ink only. Call before printing",
  );
  assert.equal(jobSummary([], null), "");
  assert.equal(jobSummary([], "  "), "");
  assert.equal(jobSummary([], "No rush"), "Note: No rush");
});
