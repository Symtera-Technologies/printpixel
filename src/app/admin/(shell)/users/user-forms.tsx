"use client";

import { useActionState } from "react";
import { Field, FormMessage, inputClass } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { EMPTY_ACTION_STATE, type ActionState } from "@/lib/action-state";

type Action = (
  previous: ActionState,
  formData: FormData,
) => Promise<ActionState>;

export function NewAdminForm({ action }: { action: Action }) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <FormMessage ok={state.ok} message={state.message} />

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="new-name" error={state.errors?.name}>
          <input
            id="new-name"
            name="name"
            required
            maxLength={120}
            className={inputClass}
          />
        </Field>

        <Field label="Email" htmlFor="new-email" error={state.errors?.email}>
          <input
            id="new-email"
            name="email"
            type="email"
            required
            maxLength={200}
            className={inputClass}
          />
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Role"
          htmlFor="new-role"
          error={state.errors?.role}
          hint="Staff run the shop; owners change what it is."
        >
          <select
            id="new-role"
            name="role"
            defaultValue="STAFF"
            className={inputClass}
          >
            <option value="STAFF">Staff</option>
            <option value="OWNER">Owner</option>
          </select>
        </Field>

        <Field
          label="First password"
          htmlFor="new-password"
          error={state.errors?.password}
          hint="At least 10 characters. Tell them in person, not by email."
        >
          <input
            id="new-password"
            name="password"
            type="password"
            required
            minLength={10}
            className={inputClass}
          />
        </Field>
      </div>

      <div className="flex gap-2">
        <SubmitButton pendingLabel="Adding...">Add admin</SubmitButton>
      </div>
    </form>
  );
}

export function AdminDetailsForm({
  action,
  initial,
}: {
  action: Action;
  initial: { name: string; email: string };
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <FormMessage ok={state.ok} message={state.message} />

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="name" error={state.errors?.name}>
          <input
            id="name"
            name="name"
            required
            maxLength={120}
            defaultValue={initial.name}
            className={inputClass}
          />
        </Field>

        <Field label="Email" htmlFor="email" error={state.errors?.email}>
          <input
            id="email"
            name="email"
            type="email"
            required
            maxLength={200}
            defaultValue={initial.email}
            className={inputClass}
          />
        </Field>
      </div>

      <div className="flex gap-2">
        <SubmitButton pendingLabel="Saving...">Save details</SubmitButton>
      </div>
    </form>
  );
}

export function RoleForm({
  action,
  role,
  isSelf,
}: {
  action: Action;
  role: "OWNER" | "STAFF";
  isSelf: boolean;
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);
  const next = role === "OWNER" ? "STAFF" : "OWNER";

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <FormMessage ok={state.ok} message={state.message} />
      <input type="hidden" name="role" value={next} />
      {isSelf ? (
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          You cannot change your own role. Ask another owner.
        </p>
      ) : (
        <div>
          <SubmitButton variant="secondary" pendingLabel="Changing...">
            {next === "OWNER" ? "Make owner" : "Make staff"}
          </SubmitButton>
        </div>
      )}
    </form>
  );
}

export function ActiveForm({
  action,
  isActive,
  isSelf,
  name,
}: {
  action: Action;
  isActive: boolean;
  isSelf: boolean;
  name: string;
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <FormMessage ok={state.ok} message={state.message} />
      <input
        type="hidden"
        name="isActive"
        value={isActive ? "false" : "true"}
      />
      {isSelf && isActive ? (
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          You cannot deactivate your own account.
        </p>
      ) : (
        <div>
          <SubmitButton
            variant={isActive ? "danger" : "secondary"}
            pendingLabel={isActive ? "Deactivating..." : "Reactivating..."}
            confirm={
              isActive
                ? `Deactivate ${name}? Any session they have open ends immediately.`
                : undefined
            }
          >
            {isActive ? "Deactivate" : "Reactivate"}
          </SubmitButton>
        </div>
      )}
    </form>
  );
}

export function PasswordForm({ action }: { action: Action }) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <FormMessage ok={state.ok} message={state.message} />

      <Field
        label="New password"
        htmlFor="password"
        error={state.errors?.password}
        hint="At least 10 characters. Signs them out of every browser."
      >
        <input
          id="password"
          name="password"
          type="password"
          required
          minLength={10}
          className={inputClass}
        />
      </Field>

      <div className="flex gap-2">
        <SubmitButton variant="secondary" pendingLabel="Saving...">
          Set password
        </SubmitButton>
      </div>
    </form>
  );
}

/**
 * An owner taking somebody else's two-step sign-in away: the last resort for
 * a lost phone with no recovery codes left. Nothing here can turn it on --
 * only the person holding the phone can do that.
 */
export function TwoFactorOffForm({
  action,
  id,
  name,
}: {
  action: Action;
  id: string;
  name: string;
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <FormMessage ok={state.ok} message={state.message} />
      <input type="hidden" name="id" value={id} />
      <div>
        <SubmitButton
          variant="danger"
          pendingLabel="Turning off..."
          confirm={`Turn two-step sign-in off for ${name}? Their password alone will get in after this.`}
        >
          Turn off
        </SubmitButton>
      </div>
    </form>
  );
}
