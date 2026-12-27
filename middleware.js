// Vercel Edge Middleware — Server-Side Auth Guard
// Memblokir akses ke seluruh halaman aplikasi jika tidak memiliki sesi Supabase JWT yang valid.
// HTML dashboard TIDAK akan pernah dikirim ke browser sebelum login terverifikasi di server.

const PROTECTED_PREFIXES = [
  '/dashboard',
  '/signals',
  '/symbols',
  '/news',
  '/indicators',
  '/mt5',
  '/history',
  '/calculator',
  '/settings'
];

export const config = {
  matcher: [
    '/dashboard/:path*',
    '/dashboard.html',
    '/signals/:path*',
    '/signals.html',
    '/symbols/:path*',
    '/symbols.html',
    '/news/:path*',
    '/news.html',
    '/indicators/:path*',
    '/indicators.html',
    '/mt5/:path*',
    '/mt5.html',
    '/history/:path*',
    '/history.html',
    '/calculator/:path*',
    '/calculator.html',
    '/settings/:path*',
    '/settings.html'
  ]
};

function getCookie(cookieHeader, name) {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

export default async function middleware(request) {
  const url = new URL(request.url);
  const path = url.pathname;
  const isProtected = PROTECTED_PREFIXES.some(p => path === p || path === p + '.html' || path.startsWith(p + '/'));
  if (!isProtected) return undefined;

  const loginUrl = new URL('/', request.url);
  loginUrl.searchParams.set('auth', 'required');

  const token = getCookie(request.headers.get('cookie'), 'sb-access-token');
  if (!token) {
    return Response.redirect(loginUrl, 302);
  }

  const sbUrl = process.env.SUPABASE_URL;
  const sbAnon = process.env.SUPABASE_ANON_KEY;

  // Fail-closed: jika ENV Supabase belum diset di Vercel, tetap blokir akses halaman privat.
  if (!sbUrl || !sbAnon) {
    return Response.redirect(loginUrl, 302);
  }

  try {
    const res = await fetch(`${sbUrl}/auth/v1/user`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: sbAnon
      }
    });
    if (!res.ok) {
      return Response.redirect(loginUrl, 302);
    }
    return undefined; // Token valid di Supabase -> izinkan akses halaman
  } catch (e) {
    return Response.redirect(loginUrl, 302);
  }
}
