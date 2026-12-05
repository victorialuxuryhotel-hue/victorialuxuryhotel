"use client";

import { useFormStatus } from "react-dom";
import { Spinner } from "./feedback";

/**
 * Inside a submit button: a spinner while its form is being sent, so a click always shows something happened.
 * globals.css makes the button unclickable meanwhile, so a second click can't send it twice.
 */
export function FormPending() {
  const { pending } = useFormStatus();
  return pending ? <Spinner data-form-pending="" className="size-4" label="Working" /> : null;
}
