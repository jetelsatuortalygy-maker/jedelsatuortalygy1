export const COOKIES = {
  USER: { sid: 'jso_sid', csrf: 'jso_csrf' },
  ADMIN: { sid: 'jso_admin_sid', csrf: 'jso_admin_csrf' },
} as const;

export type SessionKind = keyof typeof COOKIES;
