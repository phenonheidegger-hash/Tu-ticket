// Roles used by the admin web and API. Access checks live in src/auth/currentUser.ts.
export type AdminRole = 'admin' | 'shift_supervisor' | 'coordinator' | 'staff' | 'booker';

export interface AdminUser {
  id: string;
  name: string;
  role: AdminRole;
}
