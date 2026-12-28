/** Database permission errors name internal functions, which mean nothing to the person saving. */
export function companySaveError(error: unknown): string {
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  if (code === "42501" || code === "PGRST116" || !message) {
    return "Nothing was changed. Your account wasn't allowed to save this. Contact support if you are the company administrator.";
  }
  return message;
}
