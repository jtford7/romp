// Public descriptions only. Credentials and adapters belong under server/.
export const connectorCatalog = [
  {
    id: 'google-calendar', name: 'Google Calendar', status: 'implemented',
    description: 'Events from calendars you select, including schedule changes and cancellations.',
    scope: 'Selected calendars · read only',
    requiredScopes: [
      'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
      'https://www.googleapis.com/auth/calendar.events.readonly',
    ],
  },
  {
    id: 'gmail', name: 'Gmail', status: 'implemented',
    description: 'Incoming email context from one label you select: sender, subject, date, and a short preview.',
    scope: 'Selected label · read only',
    requiredScopes: ['https://www.googleapis.com/auth/gmail.readonly'],
  },
] as const;
export type ConnectorId = typeof connectorCatalog[number]['id'];
