import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";

/** Six boxes for the code from an authenticator app. */
export function PhoneCode({ id, value, onChange, disabled, autoFocus }: { id: string; value: string; onChange: (value: string) => void; disabled?: boolean; autoFocus?: boolean }) {
  return (
    <InputOTP id={id} maxLength={6} pattern="^[0-9]*$" inputMode="numeric" autoComplete="one-time-code" value={value} onChange={onChange} disabled={disabled} autoFocus={autoFocus} containerClassName="w-full">
      <InputOTPGroup className="w-full justify-between gap-2">
        {[0, 1, 2, 3, 4, 5].map((index) => <InputOTPSlot key={index} index={index} className="h-12 w-11 rounded-lg border bg-card text-lg font-semibold first:rounded-l-lg last:rounded-r-lg" />)}
      </InputOTPGroup>
    </InputOTP>
  );
}
