export type TicketStatus =
  | 'NEW' | 'NOTIFIED' | 'ACCEPTED' | 'EN_ROUTE' | 'ON_SITE'
  | 'RESOLVED' | 'CLOSED' | 'ESCALATED' | 'CANCELLED';

export type AssignmentStatus =
  | 'SENT' | 'ACCEPTED' | 'DECLINED' | 'TIMED_OUT' | 'ARRIVED' | 'DONE' | 'REPLACED';

// Ruling (pre-flight, Task 2): ticket-level transitions include the states the
// plan's flow needs but its Task 2 text does not list explicitly: NEW/NOTIFIED
// may go to ESCALATED or CANCELLED, and ACCEPTED/EN_ROUTE may be CANCELLED.
// Reason: an unassignable or withdrawn report must still reach a terminal state.
const ticketTransitions: Record<TicketStatus, TicketStatus[]> = {
  NEW: ['NOTIFIED', 'ESCALATED', 'CANCELLED'],
  NOTIFIED: ['ACCEPTED', 'ESCALATED', 'CANCELLED'],
  // ACCEPTED -> NOTIFIED: a supervisor takes the ticket back from a staff member who
  // accepted but has not arrived (review fix 8). On-site tickets are not taken back.
  ACCEPTED: ['EN_ROUTE', 'ON_SITE', 'CANCELLED', 'NOTIFIED'],
  EN_ROUTE: ['ON_SITE', 'CANCELLED'],
  ON_SITE: ['RESOLVED'],
  RESOLVED: ['CLOSED'],
  // ESCALATED -> NOTIFIED: a supervisor override sends the ticket to a named staff
  // member, who must still accept it (ruling, Task 4: see progress ledger).
  ESCALATED: ['NOTIFIED', 'ACCEPTED', 'CANCELLED'],
  CLOSED: [],
  CANCELLED: [],
};

const assignmentTransitions: Record<AssignmentStatus, AssignmentStatus[]> = {
  SENT: ['ACCEPTED', 'DECLINED', 'TIMED_OUT', 'REPLACED'],
  ACCEPTED: ['ARRIVED', 'DONE', 'REPLACED'],
  ARRIVED: ['DONE'],
  DECLINED: [],
  TIMED_OUT: [],
  DONE: [],
  REPLACED: [],
};

export function canTransitionTicket(from: TicketStatus, to: TicketStatus): boolean {
  return ticketTransitions[from].includes(to);
}

export function canTransitionAssignment(from: AssignmentStatus, to: AssignmentStatus): boolean {
  return assignmentTransitions[from].includes(to);
}
