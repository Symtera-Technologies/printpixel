import { Suspense } from "react";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getMemberProfile, requireMember } from "@/lib/members";
import { PasswordForm, ProfileForm } from "@/components/store/member-forms";
import { Sheet } from "../../job-ticket";
import { skeleton } from "../../styles";

export const metadata: Metadata = { title: "Your details" };

/**
 * The member's own details, and their password.
 *
 * Two separate forms, because they fail for different reasons and succeed at
 * different moments: a mistyped current password should not throw away a
 * freshly typed address.
 *
 * There is no "delete my account" button, and that is a decision rather than
 * an omission. An order's delivery details are a snapshot on the order
 * itself, so deleting the account would not erase them -- the shop has to
 * keep what it sold and to where -- and a button that says "delete" while
 * leaving that behind would be a false promise. Support closes an account,
 * which ends access without rewriting history. The same reasoning applies to
 * admins; see the note on AdminUser in the schema.
 */
export default function MemberProfilePage() {
  return (
    <Suspense fallback={<ProfileSkeleton />}>
      <Details />
    </Suspense>
  );
}

function ProfileSkeleton() {
  return (
    <div className="space-y-8">
      <div className={`${skeleton} h-96`} />
      <div className={`${skeleton} h-48`} />
    </div>
  );
}

async function Details() {
  const member = await requireMember();
  const profile = await getMemberProfile(member.id);

  // The session said this account exists a moment ago, so this is the row
  // being deleted mid-request rather than anything a visitor can provoke.
  if (!profile) notFound();

  return (
    <div className="max-w-3xl space-y-8">
      <Sheet className="space-y-6 p-5 sm:p-8">
        <div className="space-y-3">
          <h2 className="text-3xl">Your details</h2>
          <p className="text-sm text-ink-soft">
            You sign in with <span className="text-ink">{profile.email}</span>.
            Ask us if that needs to change.
          </p>
        </div>

        <ProfileForm
          initial={{
            name: profile.name,
            phone: profile.phone,
            address1: profile.address1,
            address2: profile.address2,
            city: profile.city,
            state: profile.state,
            postalCode: profile.postalCode,
            country: profile.country,
          }}
        />
      </Sheet>

      <Sheet className="space-y-6 p-5 sm:p-8">
        <div className="space-y-3">
          <h2 className="text-3xl">Password</h2>
          <p className="text-sm text-ink-soft">
            Changing it signs out every other browser you are signed in on.
          </p>
        </div>

        <PasswordForm />
      </Sheet>
    </div>
  );
}
