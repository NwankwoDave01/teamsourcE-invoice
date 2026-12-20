import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  countFilterConditions,
  getDefaultOperatorForField,
  MAX_FILTER_CONDITIONS,
  MAX_FILTER_GROUP_DEPTH,
  MAX_FILTER_GROUPS,
  type CrmFieldDefinition,
  type CrmFilterCondition,
  type CrmFilterGroup,
  type CrmSelectOption,
} from "@/lib/crm/filterEngine";
import { CrmFilterConditionRow } from "./CrmFilterConditionRow";

function makeFilterId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function CrmFilterGroupEditor({
  group,
  fields,
  dynamicOptions,
  depth,
  groupCount,
  onChange,
  onRemove,
  compact = false,
}: {
  group: CrmFilterGroup;
  fields: CrmFieldDefinition[];
  dynamicOptions?: Record<string, CrmSelectOption[]>;
  depth: number;
  groupCount: number;
  onChange: (next: CrmFilterGroup) => void;
  onRemove?: () => void;
  compact?: boolean;
}) {
  const conditionCount = countFilterConditions(group);
  const canAddCondition = fields.length > 0 && conditionCount < MAX_FILTER_CONDITIONS;
  const canAddGroup = depth < MAX_FILTER_GROUP_DEPTH && groupCount < MAX_FILTER_GROUPS;

  const addCondition = () => {
    const firstField = fields[0];
    if (!firstField || !canAddCondition) return;
    const condition: CrmFilterCondition = {
      id: makeFilterId("condition"),
      field: firstField.key,
      operator: getDefaultOperatorForField(firstField),
      value: undefined,
    };
    onChange({ ...group, conditions: [...group.conditions, condition] });
  };

  const addGroup = () => {
    if (!canAddGroup) return;
    const child: CrmFilterGroup = {
      id: makeFilterId("group"),
      match: "all",
      conditions: [],
      groups: [],
    };
    onChange({ ...group, groups: [...(group.groups ?? []), child] });
  };

  const updateCondition = (index: number, next: CrmFilterCondition) => {
    onChange({ ...group, conditions: group.conditions.map((item, itemIndex) => itemIndex === index ? next : item) });
  };

  const removeCondition = (index: number) => {
    onChange({ ...group, conditions: group.conditions.filter((_item, itemIndex) => itemIndex !== index) });
  };

  const updateChildGroup = (index: number, next: CrmFilterGroup) => {
    onChange({ ...group, groups: (group.groups ?? []).map((item, itemIndex) => itemIndex === index ? next : item) });
  };

  const removeChildGroup = (index: number) => {
    onChange({ ...group, groups: (group.groups ?? []).filter((_item, itemIndex) => itemIndex !== index) });
  };

  return (
    <section className={depth === 0 ? "space-y-3" : "space-y-3 rounded-lg border bg-muted/20 p-3"} aria-label={depth === 0 ? "Top-level filter group" : `Nested filter group ${depth}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{depth === 0 ? "Match records using" : "Group logic"}</span>
          <Select value={group.match} onValueChange={(value) => onChange({ ...group, match: value as "all" | "any" })}>
            <SelectTrigger className={compact ? "h-8 w-32" : "h-8 w-48"} aria-label="Filter group logic"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">ALL conditions (AND)</SelectItem>
              <SelectItem value="any">ANY conditions (OR)</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" onClick={addCondition} disabled={!canAddCondition}>Add condition</Button>
          <Button type="button" size="sm" variant="outline" onClick={addGroup} disabled={!canAddGroup}>Add group</Button>
          {onRemove && <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={onRemove}>Remove group</Button>}
        </div>
      </div>

      {group.conditions.length === 0 && (group.groups?.length ?? 0) === 0 && (
        <p className="rounded-md border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">This group is empty. Add a condition or a nested group.</p>
      )}

      {group.conditions.map((condition, index) => (
        <CrmFilterConditionRow
          key={condition.id ?? `${depth}-condition-${index}`}
          condition={condition}
          fields={fields}
          dynamicOptions={dynamicOptions}
          compact={compact}
          onChange={(next) => updateCondition(index, next)}
          onRemove={() => removeCondition(index)}
        />
      ))}

      {(group.groups ?? []).map((child, index) => (
        <CrmFilterGroupEditor
          key={child.id ?? `${depth}-group-${index}`}
          group={child}
          fields={fields}
          dynamicOptions={dynamicOptions}
          depth={depth + 1}
          groupCount={groupCount}
          compact={compact}
          onChange={(next) => updateChildGroup(index, next)}
          onRemove={() => removeChildGroup(index)}
        />
      ))}
      {conditionCount >= MAX_FILTER_CONDITIONS && <p className="text-xs text-muted-foreground">The maximum of {MAX_FILTER_CONDITIONS} conditions has been reached.</p>}
      {depth >= MAX_FILTER_GROUP_DEPTH && <p className="text-xs text-muted-foreground">Maximum nested group depth reached.</p>}
      {depth === 0 && groupCount >= MAX_FILTER_GROUPS && <p className="text-xs text-muted-foreground">The maximum of {MAX_FILTER_GROUPS} nested groups has been reached.</p>}
    </section>
  );
}