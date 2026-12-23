# Telegram Ludo
## O‘rnatish
1. @BotFather: /newbot, keyin /setinline, keyin /newgame (short name: ludo).
2. Node.js 24+. `cp .env.example .env` va qiymatlarni to‘ldiring. npm paketlari kerak emas.
3. `npm start`
4. HTTPS domen ulang (masalan, Caddy: `caddy reverse-proxy --from your-domain.uz --to :3000`).

## Tekshirish
Botga /play yuboring, Play bosing. To‘lovni sinash uchun Telegram test muhitidan foydalaning
(u holda API manzili `/bot<token>/test/METHOD` bo‘ladi) yoki real to‘lovni /refund <charge_id> bilan qaytaring
(charge_id `payments` jadvalida).

## Cheklovlar
- Faol xonalar xotirada: server qayta ishga tushsa, tugamagan o‘yin yo‘qoladi. Hisob, reyting va to‘lovlar ludo.db da qoladi.
- Bitta server nusxasi uchun. ludo.db ni muntazam zaxiralang.
