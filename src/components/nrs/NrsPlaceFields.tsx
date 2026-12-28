import { useMemo } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useNrsMasterData } from "@/hooks/useNrsMasterData";
import { findLga, findState, isNigeria, lgasOf } from "../../../supabase/functions/_shared/nrsLocation";
import { NrsCodePicker } from "./NrsCodePicker";

/**
 * State and local government, chosen from the NRS lists. The name is saved; the NRS code
 * is looked up when an invoice is sent. Typing stays possible outside Nigeria and until
 * the lists have been loaded from NRS.
 */
export function NrsPlaceFields({ state, lga, country, onChange, labelClassName = "text-xs font-medium text-foreground", fieldClassName }: {
  state: string;
  lga: string;
  country: string;
  onChange: (place: { state: string; lga: string }) => void;
  labelClassName?: string;
  fieldClassName?: string;
}) {
  const { data: states } = useNrsMasterData("states");
  const { data: lgas } = useNrsMasterData("lgas");
  const places = useMemo(() => ({ states: states ?? [], lgas: lgas ?? [] }), [states, lgas]);
  const useLists = isNigeria(country) && places.states.length > 0;
  const currentState = findState(places, state);
  const currentLga = findLga(places, state, lga);
  const lgaOptions = lgasOf(places, state);
  const notListed = (value: string, name: string) => value.trim() && (
    <p className="text-[11px] text-warning">"{value.trim()}" is not on the NRS list. Choose the {name} again.</p>
  );

  return (
    <>
      <div className="space-y-1.5">
        <Label className={labelClassName}>State</Label>
        {useLists ? (
          <>
            <NrsCodePicker className={fieldClassName} label="State" value={currentState?.code ?? state} text={currentState?.label} options={places.states}
              showCode={false} placeholder="Choose a state"
              onSelect={(option) => onChange({ state: option.label, lga: option.code === currentState?.code ? lga : "" })} />
            {!currentState && notListed(state, "state")}
          </>
        ) : (
          <Input className={fieldClassName} aria-label="State" value={state} onChange={(event) => onChange({ state: event.target.value, lga })} placeholder="e.g. Lagos" />
        )}
      </div>
      <div className="space-y-1.5">
        <Label className={labelClassName}>Local government (LGA)</Label>
        {useLists && places.lgas.length > 0 ? (
          <>
            <NrsCodePicker className={fieldClassName} label="Local government" value={currentLga?.code ?? lga} text={currentLga?.label} options={lgaOptions}
              showCode={false} disabled={!currentState} placeholder={currentState ? "Choose a local government" : "Choose a state first"}
              onSelect={(option) => onChange({ state, lga: option.label })} />
            {currentState && !currentLga && notListed(lga, "local government")}
          </>
        ) : (
          <Input className={fieldClassName} aria-label="Local government" value={lga} onChange={(event) => onChange({ state, lga: event.target.value })} placeholder="Local government area" />
        )}
      </div>
    </>
  );
}
