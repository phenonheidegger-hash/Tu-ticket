export type Urgency = 'normal' | 'urgent';

// Ruling (Task 5): the spec wants these editable in the admin, but the schema
// has no settings table yet. Defaults live here until the admin task adds one.
// Cost: changing a timeout needs a deploy in the meantime.
const defaults: Record<Urgency, number> = {
  normal: 5,
  urgent: 5,
};

export function timeoutMinutes(urgency: Urgency): number {
  return defaults[urgency];
}
