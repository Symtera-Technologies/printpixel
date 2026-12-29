import type { Metadata } from "next";
import Image from "next/image";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { HOME_SECTIONS, getHomeConfig } from "@/lib/home";
import { Badge, Card, EmptyState } from "@/components/ui/form";
import { AdminTabs } from "@/components/admin/tabs";
import { SubmitButton } from "@/components/ui/submit-button";
import { SectionsForm } from "./sections-form";
import { HomeContentForm } from "./content-form";
import { SlideForm } from "./slide-form";
import { PromoImageForm } from "./promo-image-form";
import {
  createHeroSlideAction,
  deleteHeroSlideAction,
  moveHeroSlideAction,
  saveHomeContentAction,
  saveSectionsAction,
  updateHeroSlideAction,
  uploadPromoImageAction,
} from "./actions";

export const metadata: Metadata = { title: "Home page" };

export default function AdminHomePage() {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <header>
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
          Home page
        </h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Choose which sections appear, manage the hero slider, and edit the
          copy shoppers see first.
        </p>
      </header>

      <Suspense fallback={<PanelSkeleton />}>
        <Panels />
      </Suspense>
    </div>
  );
}

function PanelSkeleton() {
  return (
    <div className="h-96 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
  );
}

async function Panels() {
  await requireAdmin();

  const [config, slides] = await Promise.all([
    getHomeConfig(),
    prisma.heroSlide.findMany({
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        headline: true,
        subheadline: true,
        ctaLabel: true,
        ctaHref: true,
        imagePath: true,
        imageAlt: true,
        position: true,
        isActive: true,
        showText: true,
      },
    }),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <AdminTabs
        tabs={[
          {
            id: "sections",
            label: "Sections",
            content: (
              <>
                <Card
                  title="Sections"
                  description="What the home page shows, top to bottom."
                >
                  <SectionsForm
                    action={saveSectionsAction}
                    sections={config.sections}
                    heroSize={config.heroSize}
                    options={HOME_SECTIONS}
                  />
                </Card>
              </>
            ),
          },
          {
            id: "hero",
            label: "Hero slider",
            content: (
              <>
                <Card
                  title="Hero slider"
                  description="Full-width banner slides. The first one loads with priority, so put your strongest image there."
                >
                  {slides.length === 0 ? (
                    <EmptyState>
                      No slides yet. The home page falls back to a plain banner
                      with the store name until you add one.
                    </EmptyState>
                  ) : (
                    <ul className="flex flex-col gap-4">
                      {slides.map((slide, index) => (
                        <li
                          key={slide.id}
                          className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800"
                        >
                          <div className="flex flex-wrap items-start gap-4">
                            <div className="relative h-20 w-36 shrink-0 overflow-hidden rounded-md bg-zinc-100 dark:bg-zinc-800">
                              {slide.imagePath ? (
                                <Image
                                  src={slide.imagePath}
                                  alt=""
                                  fill
                                  sizes="144px"
                                  className="object-cover"
                                />
                              ) : (
                                <span className="flex h-full items-center justify-center text-xs text-zinc-400">
                                  No image
                                </span>
                              )}
                            </div>

                            <div className="min-w-48 flex-1 space-y-1">
                              <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-zinc-900 dark:text-zinc-50">
                                {slide.headline}
                                {slide.isActive ? (
                                  <Badge tone="green">Live</Badge>
                                ) : (
                                  <Badge>Hidden</Badge>
                                )}
                              </p>
                              {slide.subheadline ? (
                                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                                  {slide.subheadline}
                                </p>
                              ) : null}
                              {slide.ctaLabel && slide.ctaHref ? (
                                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                                  Button: {slide.ctaLabel} &rarr;{" "}
                                  {slide.ctaHref}
                                </p>
                              ) : null}
                            </div>

                            <div className="flex gap-2">
                              {/* Reordering is two one-button forms rather than a drag
                        handle, so it works without JavaScript. */}
                              <form
                                action={moveHeroSlideAction.bind(
                                  null,
                                  slide.id,
                                  "up",
                                )}
                              >
                                <SubmitButton
                                  variant="secondary"
                                  label={`Move ${slide.headline} up`}
                                >
                                  {index === 0 ? "—" : "Up"}
                                </SubmitButton>
                              </form>
                              <form
                                action={moveHeroSlideAction.bind(
                                  null,
                                  slide.id,
                                  "down",
                                )}
                              >
                                <SubmitButton
                                  variant="secondary"
                                  label={`Move ${slide.headline} down`}
                                >
                                  {index === slides.length - 1 ? "—" : "Down"}
                                </SubmitButton>
                              </form>
                              <form
                                action={deleteHeroSlideAction.bind(
                                  null,
                                  slide.id,
                                )}
                              >
                                <SubmitButton
                                  variant="danger"
                                  label={`Delete slide ${slide.headline}`}
                                  confirm={`Delete the slide "${slide.headline}"? Its image is deleted too.`}
                                >
                                  Delete
                                </SubmitButton>
                              </form>
                            </div>
                          </div>

                          <details className="mt-3">
                            <summary className="cursor-pointer text-xs font-medium text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100">
                              Edit slide
                            </summary>
                            <div className="mt-3 border-t border-zinc-200 pt-3 dark:border-zinc-800">
                              <SlideForm
                                action={updateHeroSlideAction.bind(
                                  null,
                                  slide.id,
                                )}
                                submitLabel="Save slide"
                                hasImage={Boolean(slide.imagePath)}
                                initial={{
                                  headline: slide.headline,
                                  subheadline: slide.subheadline ?? "",
                                  ctaLabel: slide.ctaLabel ?? "",
                                  ctaHref: slide.ctaHref ?? "",
                                  imageAlt: slide.imageAlt ?? "",
                                  position: slide.position,
                                  isActive: slide.isActive,
                                  showText: slide.showText,
                                }}
                              />
                            </div>
                          </details>
                        </li>
                      ))}
                    </ul>
                  )}

                  <details className="mt-5 border-t border-zinc-200 pt-4 dark:border-zinc-800">
                    <summary className="cursor-pointer text-sm font-medium text-zinc-900 dark:text-zinc-50">
                      Add a slide
                    </summary>
                    <div className="mt-4">
                      <SlideForm
                        action={createHeroSlideAction}
                        submitLabel="Add slide"
                        initial={{ position: slides.length }}
                      />
                    </div>
                  </details>
                </Card>
              </>
            ),
          },
          {
            id: "promo",
            label: "Promo block",
            content: (
              <>
                <Card
                  title="Split image / text block"
                  description="The band part-way down the home page, and the headings for the other sections."
                >
                  <div className="mb-5 flex flex-wrap items-start gap-4 border-b border-zinc-200 pb-5 dark:border-zinc-800">
                    <div className="relative h-24 w-36 shrink-0 overflow-hidden rounded-md bg-zinc-100 dark:bg-zinc-800">
                      {config.promo.imagePath ? (
                        <Image
                          src={config.promo.imagePath}
                          alt=""
                          fill
                          sizes="144px"
                          className="object-cover"
                        />
                      ) : (
                        <span className="flex h-full items-center justify-center text-xs text-zinc-400">
                          No image
                        </span>
                      )}
                    </div>
                    <PromoImageForm
                      action={uploadPromoImageAction}
                      hasImage={Boolean(config.promo.imagePath)}
                    />
                  </div>

                  <HomeContentForm
                    action={saveHomeContentAction}
                    config={config}
                  />
                </Card>
              </>
            ),
          },
        ]}
      />
    </div>
  );
}
