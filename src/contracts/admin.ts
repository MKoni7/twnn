// Admin DTOs. May contain private fields: import only from server code and admin
// routes/components, never from storefront code. Grows per milestone.

/** Returned by requireAdmin(); identifies the acting admin for audit logs. */
export type AdminSession = {
  adminId: string;
  authUserId: string;
  email: string;
  displayName: string | null;
};
