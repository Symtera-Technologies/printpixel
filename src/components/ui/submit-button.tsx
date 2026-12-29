"use client";

import { useFormStatus } from "react-dom";
import { buttonClass, dangerButtonClass, secondaryButtonClass } from "./form";

/**
 * Reads the pending state of the <form> it sits in, so plain Server Action
 * forms get a disabled state without each one wiring up useActionState.
 */
export function SubmitButton({
  children,
  pendingLabel,
  variant = "primary",
  confirm,
  label,
  name,
  value,
}: {
  children: string;
  pendingLabel?: string;
  variant?: "primary" | "secondary" | "danger";
  /** Native confirm() prompt before submitting; used for destructive actions. */
  confirm?: string;
  /**
   * Accessible name, for a button whose visible text repeats down a list --
   * three buttons all reading "Delete" tell a screen-reader user nothing about
   * which row they are on.
   */
  label?: string;
  name?: string;
  value?: string;
}) {
  const { pending } = useFormStatus();

  const className =
    variant === "danger"
      ? dangerButtonClass
      : variant === "secondary"
        ? secondaryButtonClass
        : buttonClass;

  return (
    <button
      type="submit"
      aria-label={label}
      name={name}
      value={value}
      disabled={pending}
      className={className}
      onClick={
        confirm
          ? (event) => {
              if (!window.confirm(confirm)) event.preventDefault();
            }
          : undefined
      }
    >
      {pending && pendingLabel ? pendingLabel : children}
    </button>
  );
}
