/**
 * The columns of a calendar that connector answers carry. The feed's address
 * and its sync state stay on the server.
 */
export const calendarSelect = {
  id: true,
  name: true,
  type: true,
  color: true,
  enabled: true,
  lastSync: true,
  // The last sync failure, empty when the calendar is healthy.
  error: true,
  createdAt: true,
  updatedAt: true,
} as const;
