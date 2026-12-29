"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { destroyMemberSession } from "@/lib/member-session";
import {
  changeMemberPassword,
  claimOrderForMember,
  registerMember,
  requireMember,
  signInMember,
  updateMemberProfile,
  type MemberResult,
} from "@/lib/members";
import {
  ClaimOrderSchema,
  MemberLoginSchema,
  MemberPasswordSchema,
  MemberProfileSchema,
  MemberRegisterSchema,
  fieldErrors,
} from "@/lib/validation";
import { failed, succeeded, type ActionState } from "@/lib/action-state";

/**
 * The member portal's actions.
 *
 * Each one authorises itself with requireMember(), for the same reason every
 * admin action calls requireAdmin(): a Server Action is reachable by direct
 * POST whatever the UI renders. Signing up and signing in are the two that do
 * not, because they are how you become somebody.
 *
 * The member's id always comes from the session, never from the form. There
 * is no action here that takes a customerId -- which is what makes it
 * impossible to write one that reads somebody else's orders.
 */

function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

/**
 * A success re-reads the page as well as answering the form. React puts a
 * form back to the values the page rendered once its action settles, so
 * without this a saved address snaps back to the old one on screen, and an
 * order just added is missing from the list above the form that added it.
 */
function toState(result: MemberResult): ActionState {
  if (result.ok) refresh();
  return result.ok
    ? succeeded(result.message)
    : failed(result.message, result.errors);
}

/**
 * Where signing in lands, and what it says when it gets there.
 *
 * Orders the browser could already prove it placed are attached on the way
 * in, and the count is carried in the URL so the portal can say so. Anything
 * the shop silently knows about a visitor should be announced -- see
 * attachReceiptOrders() in lib/members.ts.
 */
function portal(attached: number): string {
  return attached > 0 ? `/account?attached=${attached}` : "/account";
}

/**
 * Where signing in or signing up lands, now that checkout can send people
 * here and want them back.
 *
 * `next` is a flag, not a path. Checkout is the only screen that borrows this
 * form, so the only value this honours is the literal "checkout" and anything
 * else falls through to the portal. That is the whole defence against an open
 * redirect: there is never a URL in the query string to validate, only a word
 * to compare, so no amount of `//evil.example` or `%2F%2F` in it can become a
 * destination.
 *
 * The attached count rides along either way -- see portal() above for why it
 * has to be said out loud.
 */
function landing(next: string, attached: number): string {
  if (next !== "checkout") return portal(attached);
  return attached > 0 ? `/checkout?attached=${attached}` : "/checkout";
}

export async function registerMemberAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = MemberRegisterSchema.safeParse({
    name: field(formData, "name"),
    email: field(formData, "email"),
    password: field(formData, "password"),
  });
  if (!parsed.success) {
    return failed("Check the highlighted fields.", fieldErrors(parsed.error));
  }

  const result = await registerMember(parsed.data);
  if (!result.ok) return failed(result.message, result.errors);

  // Outside any try/catch: redirect() works by throwing.
  redirect(landing(field(formData, "next"), result.attached));
}

export async function signInMemberAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = MemberLoginSchema.safeParse({
    email: field(formData, "email"),
    password: field(formData, "password"),
  });
  if (!parsed.success) {
    return failed("Enter your email address and password.");
  }

  const result = await signInMember(parsed.data);
  if (!result.ok) return failed(result.message, result.errors);

  redirect(landing(field(formData, "next"), result.attached));
}

export async function signOutMemberAction(): Promise<void> {
  await destroyMemberSession();
  redirect("/");
}

export async function saveMemberProfileAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const member = await requireMember();

  const parsed = MemberProfileSchema.safeParse({
    name: field(formData, "name"),
    phone: field(formData, "phone"),
    address1: field(formData, "address1"),
    address2: field(formData, "address2"),
    city: field(formData, "city"),
    state: field(formData, "state"),
    postalCode: field(formData, "postalCode"),
    country: field(formData, "country"),
  });
  if (!parsed.success) {
    return failed("Check the highlighted fields.", fieldErrors(parsed.error));
  }

  return toState(await updateMemberProfile(member.id, parsed.data));
}

export async function changeMemberPasswordAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const member = await requireMember();

  const parsed = MemberPasswordSchema.safeParse({
    current: field(formData, "current"),
    password: field(formData, "password"),
    confirm: field(formData, "confirm"),
  });
  if (!parsed.success) {
    return failed("Check the highlighted fields.", fieldErrors(parsed.error));
  }

  return toState(
    await changeMemberPassword(
      member.id,
      parsed.data.current,
      parsed.data.password,
    ),
  );
}

export async function claimOrderAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const member = await requireMember();

  const parsed = ClaimOrderSchema.safeParse({
    number: field(formData, "number"),
    contact: field(formData, "contact"),
  });
  if (!parsed.success) {
    return failed("Fill in both fields.", fieldErrors(parsed.error));
  }

  return toState(
    await claimOrderForMember(member.id, parsed.data.number, parsed.data.contact),
  );
}
