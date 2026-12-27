//+------------------------------------------------------------------+
//|                                                 FhrydlBridge.mq5 |
//|                        FHRYDL MARKET — Real-Time MT5 Bridge EA   |
//|   Kirim saldo asli, equity, margin, posisi & harga real-time     |
//+------------------------------------------------------------------+
#property copyright "Fahriyadhil Uhya - FHRYDL MARKET"
#property link      "https://fhrydl-market.vercel.app"
#property version   "1.00"
#property strict

input string InpWebhookUrl    = "https://fhrydl-market.vercel.app/api/mt5-webhook"; // URL Webhook Vercel
input string InpWebhookSecret = "";                                                  // MT5_WEBHOOK_SECRET (opsional)
input int    InpIntervalSec   = 2;                                                   // Interval kirim (detik)
input bool   InpSendQuotes    = true;                                                // Kirim harga Market Watch

ulong g_lastSendMs = 0;

string EscapeJson(string s)
{
   StringReplace(s, "\\", "\\\\");
   StringReplace(s, "\"", "\\\"");
   return s;
}

int OnInit()
{
   EventSetTimer(MathMax(1, InpIntervalSec));
   SendSnapshot();
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason)
{
   EventKillTimer();
}

void OnTimer()
{
   SendSnapshot();
}

void OnTick()
{
   ulong now = GetTickCount64();
   if(now - g_lastSendMs >= (ulong)MathMax(1, InpIntervalSec) * 1000)
   {
      SendSnapshot();
   }
}

void SendSnapshot()
{
   g_lastSendMs = GetTickCount64();

   long   login     = AccountInfoInteger(ACCOUNT_LOGIN);
   long   leverage  = AccountInfoInteger(ACCOUNT_LEVERAGE);
   long   tradeMode = AccountInfoInteger(ACCOUNT_TRADE_MODE);
   string server    = AccountInfoString(ACCOUNT_SERVER);
   string name      = AccountInfoString(ACCOUNT_NAME);
   string currency  = AccountInfoString(ACCOUNT_CURRENCY);
   string accType   = (tradeMode == ACCOUNT_TRADE_MODE_REAL) ? "REAL" : "DEMO";

   double balance    = AccountInfoDouble(ACCOUNT_BALANCE);
   double equity     = AccountInfoDouble(ACCOUNT_EQUITY);
   double margin     = AccountInfoDouble(ACCOUNT_MARGIN);
   double freeMargin = AccountInfoDouble(ACCOUNT_MARGIN_FREE);
   double profit     = AccountInfoDouble(ACCOUNT_PROFIT);

   // Build positions JSON array
   string posJson = "[";
   int totalPos = PositionsTotal();
   int posCount = 0;
   for(int i = 0; i < totalPos; i++)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) continue;
      if(posCount > 0) posJson += ",";
      string sym = PositionGetString(POSITION_SYMBOL);
      long   ptype = PositionGetInteger(POSITION_TYPE);
      string dir = (ptype == POSITION_TYPE_BUY) ? "BUY" : "SELL";
      double vol = PositionGetDouble(POSITION_VOLUME);
      double op  = PositionGetDouble(POSITION_PRICE_OPEN);
      double cp  = PositionGetDouble(POSITION_PRICE_CURRENT);
      double pf  = PositionGetDouble(POSITION_PROFIT);
      int digits = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);

      posJson += StringFormat(
         "{\"ticket\":%I64u,\"symbol\":\"%s\",\"type\":\"%s\",\"volume\":%.2f,\"open_price\":%s,\"current_price\":%s,\"profit\":%.2f}",
         ticket, EscapeJson(sym), dir, vol,
         DoubleToString(op, digits), DoubleToString(cp, digits), pf
      );
      posCount++;
   }
   posJson += "]";

   // Build quotes JSON array from Market Watch (max 40 symbols)
   string quotesJson = "[";
   if(InpSendQuotes)
   {
      int totalSym = SymbolsTotal(true);
      int limit = MathMin(totalSym, 40);
      int qCount = 0;
      for(int i = 0; i < limit; i++)
      {
         string sym = SymbolName(i, true);
         MqlTick tick;
         if(!SymbolInfoTick(sym, tick) || tick.bid <= 0) continue;
         if(qCount > 0) quotesJson += ",";
         int digits = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
         int spread = (int)SymbolInfoInteger(sym, SYMBOL_SPREAD);
         quotesJson += StringFormat(
            "{\"symbol\":\"%s\",\"bid\":%s,\"ask\":%s,\"spread\":%d,\"digits\":%d}",
            EscapeJson(sym),
            DoubleToString(tick.bid, digits),
            DoubleToString(tick.ask, digits),
            spread,
            digits
         );
         qCount++;
      }
   }
   quotesJson += "]";

   string payload = StringFormat(
      "{\"login\":\"%I64d\",\"server\":\"%s\",\"name\":\"%s\",\"currency\":\"%s\",\"leverage\":%I64d,\"account_type\":\"%s\",\"balance\":%.2f,\"equity\":%.2f,\"margin\":%.2f,\"free_margin\":%.2f,\"profit\":%.2f,\"positions\":%s,\"quotes\":%s}",
      login, EscapeJson(server), EscapeJson(name), EscapeJson(currency),
      leverage, accType, balance, equity, margin, freeMargin, profit,
      posJson, quotesJson
   );

   char data[];
   char result[];
   string resultHeaders;
   int len = StringToCharArray(payload, data, 0, WHOLE_ARRAY, CP_UTF8);
   if(len > 0) ArrayResize(data, len - 1); // hapus null terminator

   string headers = "Content-Type: application/json\r\n";
   if(StringLen(InpWebhookSecret) > 0)
      headers += "x-webhook-secret: " + InpWebhookSecret + "\r\n";

   ResetLastError();
   int res = WebRequest("POST", InpWebhookUrl, headers, 4000, data, result, resultHeaders);
   if(res == -1)
   {
      int err = GetLastError();
      if(err == 4014)
         Print("FHRYDL Bridge: Tambahkan URL ", InpWebhookUrl, " di Tools -> Options -> Expert Advisors -> Allow WebRequest");
      else
         Print("FHRYDL Bridge WebRequest error: ", err);
   }
}
//+------------------------------------------------------------------+
