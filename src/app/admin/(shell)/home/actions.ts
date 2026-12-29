"use server";

import { updateTag } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { recordActivity } from "@/lib/activity";
import { prisma } from "@/lib/prisma";
import { TAGS } from "@/lib/cache-tags";
import { HOME_KEYS, HOME_SECTIONS } from "@/lib/home";
import { HERO_SIZES } from "@/lib/hero-size";
import { writeSettings } from "@/lib/settings";
import {
  HeroSlideSchema,
  HomeContentSchema,
  fieldErrors,
} from "@/lib/validation";
import { failed, succeeded, type ActionState } from "@/lib/action-state";
import {
  UploadError,
  deleteUploadedImage,
  measureStoredImage,
  saveUpload,
  saveUploadSized,
} from "@/lib/uploads";

/**
 * Everything the home page composes. Each action authorises itself, because a
 * Server Action is reachable by direct POST whatever the UI renders.
 *
 * Settings are written as JSON so the readers in lib/home.ts can tell a stored
 * `false` from an absent key.
 */

function invalidateHome(): void {
  updateTag(TAGS.home);
}

// --------------------------------------------------------------- section toggles

export async function saveSectionsAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();

  // An unchecked checkbox sends nothing, so the absent keys are the `false`s.
  // Reading from HOME_SECTIONS rather than from the form is what makes that
  // safe: a missing field means off, not "leave as it was".
  const values: Record<string, boolean | string> = {};
  for (const section of HOME_SECTIONS) {
    values[HOME_KEYS[section.key]] = formData.get(section.key) === "on";
  }

  /*
   * The banner size rides along on the same form, and absent is not the same
   * thing as off here. A checkbox sends nothing when it is unchecked, which
   * is why the loop above reads the list rather than the form; a `<select>`
   * always sends something, so a POST with no `heroSize` at all did not come
   * from this screen -- leave the stored size alone rather than inventing one.
   * A size that is present but not one of the options is a different matter,
   * and is refused.
   */
  const raw = formData.get("heroSize");
  if (raw !== null) {
    const size = String(raw);
    if (!(HERO_SIZES as readonly string[]).includes(size)) {
      return failed("That is not one of the banner sizes.");
    }
    values[HOME_KEYS.heroSize] = size;
  }

  await writeSettings(values);
  invalidateHome();

  // Which sections are on, not that something was saved: turning the featured
  // row off is the kind of change somebody notices a week later.
  const on = HOME_SECTIONS.filter(
    (section) => values[HOME_KEYS[section.key]] === true,
  ).map((section) => section.label);
  await recordActivity({
    actor: admin,
    entity: "storefront",
    entityId: "sections",
    message: `Home page sections showing: ${on.length > 0 ? on.join(", ") : "none"}.`,
  });

  return succeeded("Sections saved.");
}

// ------------------------------------------------------------------ promo block

export async function saveHomeContentAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();

  const parsed = HomeContentSchema.safeParse({
    promoTitle: String(formData.get("promoTitle") ?? ""),
    promoBody: String(formData.get("promoBody") ?? ""),
    promoCtaLabel: String(formData.get("promoCtaLabel") ?? ""),
    promoCtaHref: String(formData.get("promoCtaHref") ?? ""),
    promoImageAlt: String(formData.get("promoImageAlt") ?? ""),
    promoImageSide: String(formData.get("promoImageSide") ?? "left"),
    featuredTitle: String(formData.get("featuredTitle") ?? ""),
    offersTitle: String(formData.get("offersTitle") ?? ""),
    testimonialsTitle: String(formData.get("testimonialsTitle") ?? ""),
  });

  if (!parsed.success) {
    return failed("Check the highlighted fields.", fieldErrors(parsed.error));
  }

  const data = parsed.data;
  await writeSettings({
    [HOME_KEYS.promoTitle]: data.promoTitle,
    [HOME_KEYS.promoBody]: data.promoBody,
    [HOME_KEYS.promoCtaLabel]: data.promoCtaLabel,
    [HOME_KEYS.promoCtaHref]: data.promoCtaHref,
    [HOME_KEYS.promoImageAlt]: data.promoImageAlt,
    [HOME_KEYS.promoImageSide]: data.promoImageSide,
    [HOME_KEYS.featuredTitle]: data.featuredTitle,
    [HOME_KEYS.offersTitle]: data.offersTitle,
    [HOME_KEYS.testimonialsTitle]: data.testimonialsTitle,
  });
  invalidateHome();

  await recordActivity({
    actor: admin,
    entity: "storefront",
    entityId: "content",
    message: `Edited the home page wording. The promo block reads "${data.promoTitle}".`,
  });

  return succeeded("Home page content saved.");
}

export async function uploadPromoImageAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();

  const file = formData.get("image");
  if (!(file instanceof File) || file.size === 0) {
    return failed("Choose an image to upload.");
  }

  let path: string;
  try {
    path = await saveUpload(file, "promo");
  } catch (error) {
    if (error instanceof UploadError) return failed(error.message);
    throw error;
  }

  const previous = await prisma.setting.findUnique({
    where: { key: HOME_KEYS.promoImagePath },
    select: { value: true },
  });

  await writeSettings({ [HOME_KEYS.promoImagePath]: path });
  invalidateHome();

  // Replace, not accumulate: the old file is unreachable the moment the setting
  // changes, so leaving it on disk is a slow leak.
  if (previous) {
    try {
      const old = JSON.parse(previous.value);
      if (typeof old === "string" && old && old !== path) {
        await deleteUploadedImage(old);
      }
    } catch {
      // A hand-edited, non-JSON value: nothing safe to delete.
    }
  }

  return succeeded("Image replaced.");
}

// ------------------------------------------------------------------ hero slides

function readSlide(formData: FormData) {
  return {
    headline: String(formData.get("headline") ?? ""),
    subheadline: String(formData.get("subheadline") ?? ""),
    ctaLabel: String(formData.get("ctaLabel") ?? ""),
    ctaHref: String(formData.get("ctaHref") ?? ""),
    imageAlt: String(formData.get("imageAlt") ?? ""),
    position: String(formData.get("position") ?? "0"),
    isActive: formData.get("isActive") === "on",
    showText: formData.get("showText") === "on",
  };
}

export async function createHeroSlideAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();

  const parsed = HeroSlideSchema.safeParse(readSlide(formData));
  if (!parsed.success) {
    return failed("Check the highlighted fields.", fieldErrors(parsed.error));
  }

  const file = formData.get("image");
  let imagePath: string | null = null;
  // Recorded alongside the path because "Match the image" lays the frame out
  // from it; measuring the file again at render time would mean reading every
  // banner off disk on every request.
  let imageWidth: number | null = null;
  let imageHeight: number | null = null;

  if (file instanceof File && file.size > 0) {
    try {
      const saved = await saveUploadSized(file, "hero");
      imagePath = saved.path;
      imageWidth = saved.width;
      imageHeight = saved.height;
    } catch (error) {
      if (error instanceof UploadError) return failed(error.message);
      throw error;
    }
  }

  const data = parsed.data;
  await prisma.heroSlide.create({
    data: {
      headline: data.headline,
      subheadline: data.subheadline || null,
      ctaLabel: data.ctaLabel || null,
      ctaHref: data.ctaHref || null,
      imageAlt: data.imageAlt || null,
      imagePath,
      imageWidth,
      imageHeight,
      showText: data.showText,
      position: data.position,
      isActive: data.isActive,
    },
  });

  invalidateHome();
  await recordActivity({
    actor: admin,
    entity: "storefront",
    entityId: "hero",
    message: `Added the banner slide "${data.headline}"${data.isActive ? "" : ", hidden"}.`,
  });

  return succeeded("Slide added.");
}

export async function updateHeroSlideAction(
  id: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();

  const existing = await prisma.heroSlide.findUnique({
    where: { id },
    select: { imagePath: true, imageWidth: true, imageHeight: true },
  });
  if (!existing) return failed("That slide no longer exists.");

  const parsed = HeroSlideSchema.safeParse(readSlide(formData));
  if (!parsed.success) {
    return failed("Check the highlighted fields.", fieldErrors(parsed.error));
  }

  const file = formData.get("image");
  let imagePath = existing.imagePath;
  // Kept in step with the path: a replacement image of a different shape must
  // not be laid out to the old one's measurements.
  let imageWidth = existing.imageWidth;
  let imageHeight = existing.imageHeight;
  let replaced: string | null = null;

  if (file instanceof File && file.size > 0) {
    try {
      const saved = await saveUploadSized(file, "hero");
      imagePath = saved.path;
      imageWidth = saved.width;
      imageHeight = saved.height;
      replaced = existing.imagePath;
    } catch (error) {
      if (error instanceof UploadError) return failed(error.message);
      throw error;
    }
  } else if (imagePath && (imageWidth === null || imageHeight === null)) {
    // A slide stored before the size was recorded. Measuring it here means
    // saving the slide is enough to make "Match the image" work on it --
    // the alternative was uploading the identical file again to no purpose.
    const measured = await measureStoredImage(imagePath);
    if (measured) {
      imageWidth = measured.width;
      imageHeight = measured.height;
    }
  }

  const data = parsed.data;
  await prisma.heroSlide.update({
    where: { id },
    data: {
      headline: data.headline,
      subheadline: data.subheadline || null,
      ctaLabel: data.ctaLabel || null,
      ctaHref: data.ctaHref || null,
      imageAlt: data.imageAlt || null,
      imagePath,
      imageWidth,
      imageHeight,
      showText: data.showText,
      position: data.position,
      isActive: data.isActive,
    },
  });

  invalidateHome();
  if (replaced) await deleteUploadedImage(replaced);

  await recordActivity({
    actor: admin,
    entity: "storefront",
    entityId: "hero",
    message: `Edited the banner slide "${data.headline}"${data.isActive ? "" : ", now hidden"}${replaced ? ", with a new image" : ""}.`,
  });

  return succeeded("Slide saved.");
}

export async function deleteHeroSlideAction(id: string): Promise<void> {
  const admin = await requireAdmin();

  const existing = await prisma.heroSlide.findUnique({
    where: { id },
    select: { imagePath: true, headline: true },
  });
  if (!existing) return;

  await prisma.heroSlide.delete({ where: { id } });

  invalidateHome();
  if (existing.imagePath) await deleteUploadedImage(existing.imagePath);

  await recordActivity({
    actor: admin,
    entity: "storefront",
    entityId: "hero",
    message: `Deleted the banner slide "${existing.headline}".`,
  });
}

export async function moveHeroSlideAction(
  id: string,
  direction: "up" | "down",
): Promise<void> {
  await requireAdmin();

  const slides = await prisma.heroSlide.findMany({
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    select: { id: true },
  });

  const index = slides.findIndex((slide) => slide.id === id);
  const target = direction === "up" ? index - 1 : index + 1;
  if (index === -1 || target < 0 || target >= slides.length) return;

  const reordered = [...slides];
  const [moved] = reordered.splice(index, 1);
  if (!moved) return;
  reordered.splice(target, 0, moved);

  // Rewrite every position rather than swapping two: seeded or hand-edited rows
  // can share a position, and a swap would leave them tied forever.
  await prisma.$transaction(
    reordered.map((slide, position) =>
      prisma.heroSlide.update({ where: { id: slide.id }, data: { position } }),
    ),
  );

  invalidateHome();
}
