/** The shape every admin Server Action returns, read by useActionState. */
export type ActionState = {
  ok?: boolean;
  /** Form-level message: either the failure reason or a success confirmation. */
  message?: string;
  /** Field-level messages keyed by input name. */
  errors?: Record<string, string>;
};

export const EMPTY_ACTION_STATE: ActionState = {};

export function failed(
  message: string,
  errors?: Record<string, string>,
): ActionState {
  return { ok: false, message, errors };
}

export function succeeded(message: string): ActionState {
  return { ok: true, message };
}
