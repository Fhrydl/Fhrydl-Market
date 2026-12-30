// Konfigurasi FHRYDL MARKET (Login: Firebase Auth | Database MT5: Supabase lewat /api/mt5-connect)
// Isi GOOGLE_CLIENT_ID dari Firebase Console > Authentication > Sign-in method > Google > Web SDK configuration > Web client ID
// agar Login Google langsung memakai Google Identity Services tanpa redirect/garis ungu firebaseapp.com.
window.FHRYDL_CONFIG = {
  DOMAIN: 'https://fhrydl-market.vercel.app/',
  GOOGLE_CLIENT_ID: '',
  FIREBASE: {
    apiKey: 'AIzaSyCFlTWTMS1KjcSUI9px72kGexqvgNRspFg',
    authDomain: 'fhrydl-markets.firebaseapp.com',
    projectId: 'fhrydl-markets',
    storageBucket: 'fhrydl-markets.firebasestorage.app',
    messagingSenderId: '11648306987',
    appId: '1:11648306987:web:17ed08f75ce7adf4e6ff6e',
    measurementId: 'G-W540F804X8'
  }
};
