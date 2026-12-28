// Vercel Edge Middleware — Single-HTML SPA Mode
// Seluruh tampilan halaman (login, dashboard, fitur, dan legal) kini digabung dalam 1 file: /index.html
// Autentikasi halaman privat diverifikasi oleh Supabase client-side di js/auth.js (window.FHRYDL_AUTH.requireAuth())
// serta endpoint API di folder /api/.

export const config = {
  matcher: []
};

export default async function middleware() {
  return undefined;
}
